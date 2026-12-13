import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { read, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { starter } from '../core/starter.js'
import { unpackBlueprint } from '../core/transfer.js'
import { scratch } from './support.js'

const name = 'partner/tickets'
const tickets = 'forge/tickets@1.0.0'

async function sample(base) {
  const file = (path) => resolve('examples/project-transfer/sample', path)
  const digest = (await readFile(file('SHA256.txt'), 'utf8')).trim()
  const args = [file('trust.json'), file('review.json'), resolve(base, 'catalog'), digest]
  const { review } = await unpackBlueprint(...args)
  return (await unpackBlueprint(...args, review)).output
}

test('a replacement adapter inherits the signed component interface without any grants', async (t) => {
  const base = await scratch(t)
  const policy = await sample(base)
  const original = await readFile(policy)
  const catalog = await openCatalog(policy)
  assert.deepEqual(catalog.policy.providers, {})
  for (const ref of [tickets, 'forge/git@1.0.0']) {
    const { manifest: source, signer, sha256 } = catalog.packages.get(ref)
    const folder = resolve(base, source.name.split('/')[1])
    const draft = await starter('adapter', name, folder, policy, ref, 'node')
    assert.equal(draft.folder, folder)
    assert.equal(draft.from, ref)
    assert.equal(draft.manifest, resolve(folder, 'component.json'))
    assert.equal(draft.adapter, resolve(folder, 'adapter/adapter.mjs'))
    assert.equal(draft.contracts, resolve(folder, 'contracts.json'))
    const contracts = await read(draft.contracts)
    assert.deepEqual(contracts.source, { ref, signer, sha256 })
    for (const side of ['requires', 'provides']) {
      for (const [port, target] of Object.entries(source[side] || {})) {
        const contract = catalog.packages.get(target)
        assert.deepEqual(contracts[side][port], {
          request: target,
          ref: target,
          signer: contract.signer,
          sha256: contract.sha256,
        })
        assert.deepEqual(contracts.definitions[target], contract.manifest)
      }
    }
    const component = await read(draft.manifest)
    assert.equal(component.kind, 'Component')
    assert.equal(component.name, name)
    assert.equal(component.provider, name)
    for (const field of ['inputs', 'requires', 'provides']) {
      assert.deepEqual(component[field], source[field])
    }
    assert.notEqual(component.title, source.title)
    for (const field of ['description', 'icon', 'metadata']) assert.equal(component[field], undefined)
  }
  assert.deepEqual(await read(resolve(base, 'tickets/adapter/routes.json')), {
    name,
    actions: { queue: ['open', 'recent'] },
    events: { queue: ['created'] },
  })
  assert.deepEqual(await readFile(policy), original)
})

test('invalid sources leave no draft and an existing draft is never replaced', async (t) => {
  const base = await scratch(t)
  const policy = await sample(base)
  const folder = resolve(base, 'draft')
  const make = (ref, language = 'node') => starter('adapter', name, folder, policy, ref, language)
  await assert.rejects(make('lab/review@1.0.0'), /Capability or Component/)
  await assert.rejects(make('forge/tickets@^1.0.0'), /exact/)
  await assert.rejects(make('forge/missing@1.0.0'), /approved catalog/)
  await assert.rejects(make(tickets, 'shell'), /node or python/)
  const config = await read(policy)
  const { snapshot } = config.sources.forge
  for (const ref of [tickets, 'forge/revision@1.0.0', 'forge/queue@1.0.0']) {
    config.sources.forge.revoked = [snapshot[ref]]
    await write(policy, config)
    await assert.rejects(make(tickets), ref === tickets ? /approved catalog/ : /No compatible release/)
  }
  await assert.rejects(readdir(folder), { code: 'ENOENT' })
  const draft = await make('forge/git@1.0.0')
  await writeFile(draft.adapter, 'local edits')
  await assert.rejects(make('forge/git@1.0.0'), { code: 'EEXIST' })
  assert.equal(await readFile(draft.adapter, 'utf8'), 'local edits')
})

const node = `export async function apply(r) {
  return { outputs: { value: 'ready' }, events: [{ port: 'value', event: r.inputs.event, data: 'ready' }] }
}
export function status() { return { healthy: true } }
export function destroy() { return {} }
export async function invoke(r) { return r.input }
`
const python = `def apply(r):
    return {"outputs": {"value": "ready"}, "events": [{"port": "value", "event": r["inputs"]["event"], "data": "ready"}]}
def status(r): return {"healthy": True}
def destroy(r): return {}
def invoke(r): return r["input"]
`

for (const [language, executable, ext, sdk, handlers, snapshot] of [
  [
    'node',
    process.execPath,
    'mjs',
    'provider.mjs',
    node,
    'export function snapshot(r) { return r.inputs }',
  ],
  ['python', 'python', 'py', 'orgkit_provider.py', python, 'def snapshot(r): return r["inputs"]'],
]) {
  test(
    language + ' starter keeps publisher text out of code and dispatches only declared routes',
    async (t) => {
      const base = await scratch(t)
      const policy = resolve(base, 'policy.json')
      const location = resolve(base, 'store')
      const { privateKey, publicKey } = await keygen(resolve(base, 'contracts'))
      const text = { type: 'string' }
      const description = 'Publisher text with "quotes", ${variable}, backticks ` and\nnewlines'
      await publish(
        {
          apiVersion: 'orgkit/v1',
          kind: 'Capability',
          name: 'contracts/note',
          version: '1.0.0',
          title: 'External note contract',
          description,
          schema: text,
          actions: { 'echo-note': { description, input: text, output: text } },
          events: { 'note-ready': text },
        },
        location,
        privateKey,
      )
      await write(policy, { sources: { contracts: { publicKey, location } }, providers: {} })
      const ref = 'contracts/note@1.0.0'
      const folder = resolve(base, 'draft')
      const draft = await starter('adapter', name, folder, policy, ref, language)
      assert.deepEqual((await read(draft.manifest)).provides, { value: ref })
      assert.equal(draft.adapter, resolve(folder, 'adapter/adapter.' + ext))
      const dir = dirname(draft.adapter)
      const file = (path) => resolve(dir, path)
      const copies = [
        'LICENSE',
        'sdk/' + sdk,
        'sdk/starter/adapter.' + ext,
        'sdk/starter/handlers.' + ext,
      ]
      const files = ['routes.json', ...copies.map((path) => basename(path))].sort()
      assert.deepEqual((await readdir(dir)).sort(), files)
      for (const path of copies) {
        assert.deepEqual(await readFile(file(basename(path))), await readFile(path))
      }
      assert.deepEqual(await read(file('routes.json')), {
        name,
        actions: { value: ['echo-note'] },
        events: { value: ['note-ready'] },
      })
      const run = (op, fields = {}) => {
        const request = { apiVersion: 'orgkit/provider-v1', package: name, op, ...fields }
        const reply = execFileSync(executable, [draft.adapter], {
          cwd: base,
          env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PYTHONNOUSERSITE: '1' },
          input: JSON.stringify(request),
          encoding: 'utf8',
          windowsHide: true,
          timeout: 15000,
        })
        return JSON.parse(reply)
      }
      const action = { port: 'value', action: 'echo-note', input: 'draft' }
      const inputs = { event: 'note-ready' }
      const migration = { port: 'value', contract: ref, inputs: { snapshot: 'ready' } }
      assert.deepEqual(run('status'), { ok: true, healthy: false })
      assert.deepEqual(run('apply', { inputs }), { ok: false, error: 'Apply not implemented' })
      assert.deepEqual(run('destroy'), { ok: false, error: 'Destroy not implemented' })
      assert.deepEqual(run('invoke', action), { ok: false, error: 'Action not implemented' })
      assert.deepEqual(run('snapshot', migration), { ok: false, error: 'Snapshot not implemented' })

      await writeFile(file('handlers.' + ext), handlers)
      assert.equal(run('snapshot', migration).ok, false)
      assert.deepEqual(run('status'), { ok: true, healthy: true })
      assert.deepEqual(run('apply', { inputs }), {
        ok: true,
        outputs: { value: 'ready' },
        events: [{ port: 'value', event: 'note-ready', data: 'ready' }],
      })
      assert.deepEqual(run('invoke', action), { ok: true, output: 'draft' })
      assert.equal(run('invoke', { ...action, action: 'other' }).ok, false)
      assert.equal(run('invoke', { ...action, package: 'other/tickets' }).ok, false)
      assert.equal(run('apply', { inputs: { event: 'other' } }).ok, false)
      assert.deepEqual(run('destroy'), { ok: true })

      await writeFile(file('handlers.' + ext), handlers + snapshot)
      assert.deepEqual(run('snapshot', migration), { ok: true, snapshot: 'ready' })
      assert.deepEqual(run('snapshot', { ...migration, package: 'other/tickets' }), {
        ok: false,
        error: 'Unexpected component package',
      })
      assert.equal(run('snapshot', { ...migration, inputs: {} }).ok, false)
      assert.deepEqual(run('snapshot', { ...migration, inputs: { snapshot: 'ready', events: [] } }), {
        ok: false,
        error: 'Unexpected events',
      })
      assert.deepEqual((await readdir(dir)).sort(), files)
    },
  )
}
