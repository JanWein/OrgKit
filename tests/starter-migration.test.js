import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { reviewAdapter } from '../core/adapter-starter.js'
import { compose } from '../core/compose.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { starter } from '../core/starter.js'
import { scratch } from './support.js'

const node = `import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
const file = 'note.txt'
export function apply(request) {
  if (request.migration || !existsSync(file))
    writeFileSync(file, request.migration?.snapshot ?? 'New note')
  return { outputs: { value: readFileSync(file, 'utf8') } }
}
export async function snapshot() { return { snapshot: readFileSync(file, 'utf8') } }
export function status() { return { healthy: existsSync(file) } }
export function destroy() { rmSync(file, { force: true }); return {} }
export function invoke() { throw Error('No actions') }
`
const python = `from pathlib import Path
file = Path("note.txt")
def read(): return file.read_bytes().decode("utf-8")
def apply(request):
    if "migration" in request:
        file.write_bytes(request["migration"]["snapshot"].encode("utf-8"))
    elif not file.exists():
        file.write_bytes(b"New note")
    return {"outputs": {"value": read()}}
def snapshot(request): return {"snapshot": read()}
def status(request): return {"healthy": file.exists()}
def destroy(request): file.unlink(missing_ok=True)
def invoke(request): raise ValueError("No actions")
`

test('reviewed transfers between Node and Python starters preserve edits and retain both originals', async (t) => {
  const base = await scratch(t)
  const state = resolve(base, 'state')
  const policy = resolve(base, 'policy.json')
  const location = resolve(base, 'registry')
  const { publicKey, privateKey } = await keygen(resolve(base, 'notes'))
  const providers = {}
  const save = () => write(policy, { sources: { notes: { publicKey, location } }, providers })
  await save()
  const contract = 'notes/text@1.0.0'
  const cap = await starter('capability', 'notes/text', resolve(base, 'contract'))
  await publish(await read(cap.manifest), location, privateKey)
  for (const [runner, ext, code] of [
    ['node', 'mjs', node],
    ['python', 'py', python],
  ]) {
    const name = 'notes/' + runner
    const folder = resolve(base, runner)
    const { adapter, manifest } = await starter('adapter', name, folder, policy, contract, runner)
    const inventoryRoot = dirname(adapter)
    await writeFile(resolve(inventoryRoot, 'handlers.' + ext), code)
    const { inventory } = await reviewAdapter(folder, policy)
    await publish(await read(manifest), location, privateKey)
    providers[name] = {
      runner,
      file: adapter,
      inventoryRoot,
      inventory,
      sha256: sha(await readFile(adapter)),
      packages: [name],
      actions: [],
    }
  }
  const plan = async (runner, transfer = false) => {
    await save()
    const catalog = await openCatalog(policy)
    const blueprint = {
      apiVersion: 'orgkit/v1',
      kind: 'Blueprint',
      name: 'notes/project',
      title: 'Notes',
      version: '1.0.0',
      nodes: { note: { use: 'notes/' + runner + '@1.0.0', ...(transfer && { transfer: 'value' }) } },
      provides: { text: contract },
      exports: { text: 'note.value' },
    }
    return { engine: runtime(catalog, state), plan: await compose(catalog, blueprint) }
  }
  const initial = await plan('node')
  const first = await initial.engine.apply(initial.plan)
  assert.equal(first.outputs.text, 'New note')
  const path = (result) => resolve(result.resources[0].directory, 'note.txt')
  const edited = 'Edited in Node\r\nSecond line\n'
  await writeFile(path(first), edited)
  providers['notes/python'].migrate = [contract]
  const denied = await plan('python', true)
  await assert.rejects(denied.engine.plan(denied.plan), /Migration permission/)
  providers['notes/node'].migrate = [contract]

  async function transfer(runner, expected) {
    const { engine, plan: next } = await plan(runner, true)
    const { changes, review } = await engine.plan(next)
    assert.deepEqual(
      changes.map((change) => change.operation),
      ['transfer'],
    )
    await assert.rejects(engine.apply(next), /reviewed approval/)
    const result = await engine.apply(next, { review })
    assert.equal(result.outputs.text, expected)
    assert.equal(await readFile(path(result), 'utf8'), expected)
    const status = await engine.status()
    assert.equal(status.length, 1)
    assert.equal(status[0].healthy, true)
    return result
  }
  const second = await transfer('python', edited)
  await writeFile(path(second), 'Geändert in Python')
  const third = await transfer('node', 'Geändert in Python')
  assert.notEqual(path(first), path(third))
  assert.equal(await readFile(path(first), 'utf8'), edited)
  assert.equal(await readFile(path(second), 'utf8'), 'Geändert in Python')
  const retained = await read(resolve(state, 'retained.json'))
  assert.deepEqual(
    retained.map((r) => r.package),
    ['notes/node', 'notes/python'],
  )
})
