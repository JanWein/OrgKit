import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import wabt from 'wabt'
import { read, write, sha } from '../core/io.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { openCatalog, publish, executionPin } from '../core/registry.js'
import { worker } from '../core/worker.js'
import { fixture } from './support.js'

test('remote workers enforce independent pins, bindings, actions, deployment storage and teardown', async (t) => {
  let server
  t.after(async () => {
    if (server?.listening) await new Promise((ok) => server.close(ok))
  })
  const { base, policy, state, root } = await fixture(t)
  const config = resolve(base, 'worker.json')
  process.env.ORGKIT_TEST_WORKER = randomBytes(32).toString('hex')
  t.after(() => delete process.env.ORGKIT_TEST_WORKER)
  await write(config, {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { acme: { policy, tokenEnv: 'ORGKIT_TEST_WORKER' } },
  })
  server = await worker(config)
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/execute'
  assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401)
  const p = await read(policy)
  const grant = p.providers['relay/workflows']
  delete grant.file
  Object.assign(grant, { runner: 'remote', endpoint, tokenEnv: 'ORGKIT_TEST_WORKER' })
  const client = resolve(base, 'client.json')
  await write(client, p)
  const catalog = await openCatalog(client)
  const first = runtime(catalog, state),
    second = runtime(catalog, resolve(base, 'second'))
  const plan = await compose(catalog, root)
  const deployed = await first.apply(plan)
  const remote = catalog.policy.providers['relay/workflows']
  remote.destination = 'https://example.org/new/'
  await assert.rejects(first.invoke('export', 'file', 'summary', {}), /destination mismatch/)
  delete remote.destination
  remote.workerPin = 'a'.repeat(64)
  await assert.rejects(first.invoke('export', 'file', 'summary', {}), /execution pin mismatch/)
  remote.workerPin = executionPin((await read(policy)).providers['relay/workflows'])
  assert.equal((await first.invoke('export', 'file', 'summary', {})).rows, 3)
  delete remote.workerPin
  assert.equal(deployed.outputs.file.rows, 3)
  assert.equal(deployed.resources.filter((r) => r.location === 'remote').length, 3)
  assert.equal((await readdir(resolve(state, 'resources'))).length, 1)
  assert.equal(
    (await readdir(resolve(base, 'remote'), { withFileTypes: true })).filter((item) =>
      item.isDirectory(),
    ).length,
    3,
  )
  await assert.rejects(worker(config), /Storage in use/)
  root.nodes.audience.inputs.stage = 'Lead'
  await second.apply(await compose(catalog, root))
  assert.equal((await second.invoke('export', 'file', 'summary', {})).rows, 2)
  assert.equal((await first.invoke('export', 'file', 'summary', {})).rows, 3)
  assert((await first.status()).every((r) => r.healthy))
  const remotePolicy = await read(policy)
  remotePolicy.providers['relay/workflows'].actions = []
  await write(policy, remotePolicy)
  await assert.rejects(first.invoke('export', 'file', 'summary', {}), /action denied/)
  assert.equal((await first.destroy()).length, 4)
  assert((await second.status()).every((r) => r.healthy))
  const actual = catalog.policy.providers['relay/workflows']
  actual.sha256 = 'f'.repeat(64)
  await assert.rejects(first.apply(await compose(catalog, root)), /provider mismatch/)
  actual.endpoint = endpoint + '/moved'
  await assert.rejects(second.status(), /location changed/)
})

test('sandboxed Wasm adapter executes with bounded JSON memory, rejects unapproved imports', async (t) => {
  const { base, policy, state } = await fixture(t)
  const tools = await wabt()
  const file = resolve(base, 'guest.wasm')
  // Body writes a single-digit code into the response based on the input JSON length.
  const response = '{"ok":true,"outputs":{"size":0},"healthy":true,"state":"saved"}'
  function compile(extra = '') {
    const wat = `(module (import "orgkit" "memory" (memory 64 256)) ${extra}
      (data (i32.const 0) "${response.replaceAll('"', '\\22')}")
      (func (export "alloc") (param i32) (result i32) i32.const 1024)
      (func (export "handle") (param i32 i32) (result i64)
        i32.const ${response.indexOf('0')} local.get 1 i32.const 10 i32.rem_u i32.const 48 i32.add i32.store8
        i64.const ${response.length}))`
    return Buffer.from(tools.parseWat('guest.wat', wat).toBinary({}).buffer)
  }
  const guest = compile()
  await writeFile(file, guest)
  const p = await read(policy)
  p.providers['atlas/guest'] = { runner: 'wasm', file, sha256: sha(guest), packages: ['atlas/measure'] }
  await write(policy, p)
  const shared = { apiVersion: 'orgkit/v1', title: 'Measure', version: '1.0.0' }
  const provides = { size: 'atlas/count@1.0.0' }
  for (const item of [
    { kind: 'Capability', name: 'atlas/count', schema: { type: 'integer' } },
    { kind: 'Component', name: 'atlas/measure', provider: 'atlas/guest', provides },
  ]) {
    await publish(
      { ...shared, ...item },
      resolve(base, 'registries/atlas'),
      resolve(base, 'keys/atlas.key'),
    )
  }
  const root = {
    ...shared,
    kind: 'Blueprint',
    name: 'team/analysis',
    nodes: { measure: { use: 'atlas/measure@1.0.0' } },
    provides,
    exports: { size: 'measure.size' },
  }
  const catalog = await openCatalog(policy)
  const engine = runtime(catalog, state)
  const r = await engine.apply(await compose(catalog, root))
  assert(Number.isInteger(r.outputs.size))
  const snapshot = resolve(r.resources[0].directory, 'wasm-state.json')
  assert.equal(await read(snapshot), 'saved')
  assert.equal((await engine.status())[0].healthy, true)
  await engine.destroy()
  await assert.rejects(readFile(snapshot), { code: 'ENOENT' })
  const invalid = compile('(import "host" "file" (func))')
  await writeFile(file, invalid)
  catalog.policy.providers['atlas/guest'].sha256 = sha(invalid)
  await assert.rejects(engine.apply(await compose(catalog, root)), /imports must be limited/)
})
