import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { request } from '../core/http.js'
import { digest, optional, read, sha, write } from '../core/io.js'
import { executionPin, keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

const name = 'desk/reader'
const ref = 'desk/revision@1.0.0'
const readAction = 'desk/revision#current'
const writeAction = 'desk/revision#advance'
const first = () => ({
  op: 'apply',
  priorOperationId: null,
  operationId: randomUUID(),
  previousVersion: null,
  inputs: { project: 'Billing' },
  dependencies: {},
})
const next = (prior) => ({ ...first(), priorOperationId: prior.operationId, previousVersion: '1.0.0' })

// Intentionally accepts everything, including writes. Rejection must occur
// at the worker before dispatch, even if a controller updates its own policy.
const adapter = `import { appendFileSync, existsSync, readFileSync } from 'node:fs'
const req = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync('calls', req.op + '\\n')
if (req.op === 'apply') {
  const outputs = { head: [req.operationId, String(req.priorOperationId)] }
  console.log(JSON.stringify({ ok: !existsSync('fail'), outputs }))
} else console.log(JSON.stringify({ok:true, healthy:true, output:'release'}))
`

async function setup(t) {
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  let server
  const close = async () => {
    if (server?.listening) await new Promise((done) => server.close(done))
  }
  // Close the SQLite lease before scratch removes the workspace on Windows.
  t.after(async () => {
    delete process.env[tokenEnv]
    await close()
  })
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const location = file('registry')
  const { publicKey, privateKey } = await keygen(file('desk'))
  const source = { location, publicKey }
  const common = { apiVersion: 'orgkit/v1', title: 'Source', version: '1.0.0' }
  const empty = { type: 'object', properties: {}, additionalProperties: false }
  const schema = { type: 'array', items: { type: 'string' } }
  const action = { description: 'Report the revision', input: empty, output: { type: 'string' } }
  const capability = await publish(
    {
      ...common,
      kind: 'Capability',
      name: 'desk/revision',
      schema,
      actions: { current: { ...action, effect: 'read' }, advance: { ...action, effect: 'write' } },
    },
    location,
    privateKey,
  )
  const component = await publish(
    {
      ...common,
      kind: 'Component',
      name,
      provider: name,
      provides: { head: ref },
      inputs: { ...empty, properties: { project: { type: 'string' } }, required: ['project'] },
    },
    location,
    privateKey,
  )
  await writeFile(file('adapter.mjs'), adapter)
  const grant = {
    runner: 'node',
    file: 'adapter.mjs',
    sha256: sha(adapter),
    packages: [name],
    durableApply: [name],
    checkpointSources: [name],
    actions: [readAction],
    readOnly: [readAction],
  }
  const save = () =>
    write(file('policy.json'), { sources: { desk: source }, providers: { [name]: grant } })
  await save()
  await write(file('worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    storage: 'worker',
    clients: { team: { tokenEnv, policy: 'policy.json' } },
  })
  process.env[tokenEnv] = token
  async function restart() {
    await close()
    server = await worker(file('worker.json'))
  }
  await restart()
  const instance = randomUUID()
  const id = 'it/repo'
  const key = digest(['team', instance, name, name, id])
  const binding = file('worker/.orgkit-component-' + key + '.json')
  const dir = file('worker/' + key)
  const calls = () =>
    readFile(resolve(dir, 'calls'), 'utf8').catch((e) => {
      if (e.code !== 'ENOENT') throw e
      return ''
    })
  const endpoint = () => 'http://127.0.0.1:' + server.address().port + '/v1/execute'
  function send(fields, overrides) {
    return request(endpoint(), token, {
      instance,
      provider: name,
      sha256: grant.sha256,
      workerPin: executionPin(grant),
      packageDigest: component.sha256,
      contracts: { [ref]: capability.sha256 },
      bindings: {},
      request: {
        apiVersion: 'orgkit/provider-v1',
        id,
        package: name,
        version: component.version,
        ...fields,
      },
      ...overrides,
    })
  }
  async function refuse(fields, overrides, expected = /Service HTTP 400/) {
    const before = await calls()
    const metadata = await optional(binding)
    await assert.rejects(send(fields, overrides), expected)
    assert.equal(await calls(), before)
    assert.deepEqual(await optional(binding), metadata)
  }
  const remote = () => {
    const { file, ...shared } = grant
    return {
      ...shared,
      runner: 'remote',
      endpoint: endpoint(),
      tokenEnv,
      workerPin: executionPin(grant),
    }
  }
  return { file, remote, send, refuse, calls, grant, source, save, restart, binding, dir, capability }
}

test('remote controller replays a held observation and reconciles from the last successful ID', async (t) => {
  const { file, remote, source } = await setup(t)
  const policy = file('hub-policy.json')
  await write(policy, { sources: { desk: source }, providers: { [name]: remote() } })
  const catalog = await openCatalog(policy)
  const plan = await compose(catalog, {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'desk/sources',
    version: '1.0.0',
    title: 'Reader',
    nodes: { repo: { use: name + '@1.0.0', inputs: { project: 'Billing' } } },
    provides: { head: ref },
    exports: { head: 'repo.head' },
  })
  const engine = runtime(catalog, file('hub'), [])
  const deploy = async () => {
    const { review } = await engine.plan(plan)
    return (await engine.apply(plan, { review })).outputs.head
  }
  const first = await deploy()
  assert.equal(first[1], 'null')
  assert.deepEqual(await deploy(), first)
  const second = (await engine.apply(plan, { reconcile: true })).outputs.head
  assert.notEqual(second[0], first[0])
  assert.equal(second[1], first[0])
  assert.deepEqual(await deploy(), second)
})

test('checkpoint reader requires a matching grant, execution pin and exact source shape', async (t) => {
  const { send, refuse, grant, save, binding, calls } = await setup(t)
  const a = first()
  for (const change of [
    { priorOperationId: undefined },
    { operationId: undefined },
    { operationId: null },
    { operationId: 'a'.repeat(36) },
    { priorOperationId: 'A'.repeat(36) },
    { priorOperationId: a.operationId },
    { priorOperationId: randomUUID() },
    { dependencies: [] },
    { dependencies: { foo: 1 } },
    { migration: {} },
  ])
    await refuse({ ...a, ...change })
  for (const overrides of [
    { workerPin: undefined },
    { workerPin: grant.sha256 },
    { workerPin: digest('different') },
    { contracts: {} },
    { contracts: { [ref]: digest('other') } },
    { bindings: [] },
    { bindings: { source: ref } },
  ])
    await refuse(a, overrides)
  for (const op of ['status', 'check-destroy', 'destroy', 'invoke', 'snapshot', 'check-migration'])
    await refuse({ op, priorOperationId: null })
  assert.equal(await optional(binding), undefined)
  assert.equal(await calls(), '')
  delete grant.checkpointSources
  await save()
  await refuse(a)
  const ordinary = { ...a, priorOperationId: undefined }
  assert.equal((await send(ordinary)).ok, true)
  grant.checkpointSources = [name]
  await save()
  await refuse(a, {}, /checkpoint binding/)
})

test('worker checkpoints survive restart and reject changed, skipped or orphaned retries', async (t) => {
  const { send, refuse, restart, binding, dir } = await setup(t)
  const a = first(),
    b = next(a),
    c = next(b)
  const expected = (req) => ({
    ok: true,
    outputs: { head: [req.operationId, String(req.priorOperationId)] },
  })
  assert.deepEqual(await send(a), expected(a))
  assert(!JSON.stringify(await read(binding)).includes('Billing'))
  await restart()
  assert.deepEqual(await send(a), expected(a))
  await refuse({ ...a, inputs: { project: 'Stock' } }, {}, /checkpoint retry/)
  await refuse({ ...a, previousVersion: '1.0.0' }, {}, /checkpoint retry/)
  await refuse(first(), {}, /checkpoint predecessor/)
  await refuse(c, {}, /checkpoint predecessor/)
  await writeFile(resolve(dir, 'fail'), 'once')
  await assert.rejects(send(b), /Provider failed/)
  await restart()
  await refuse(c, {}, /checkpoint predecessor/)
  await refuse(next(a), {}, /checkpoint predecessor/)
  await rename(resolve(dir, 'fail'), resolve(dir, 'finished'))
  assert.deepEqual(await send(b), expected(b))
  await refuse(a)
  assert.deepEqual(await send(c), expected(c))
  await rename(binding, binding + '.saved')
  await refuse(next(c), {}, /checkpoint predecessor/)
})

test('checkpoint source denies writes, revoked contracts and grant removal but permits offline teardown', async (t) => {
  const { send, refuse, grant, source, save, capability } = await setup(t)
  const a = first()
  const invoke = { op: 'invoke', port: 'head', action: 'current', input: {} }
  const status = { op: 'status' }
  await send(a)
  assert.equal((await send(invoke)).output, 'release')
  grant.secretFiles = { REPOSITORY: 'another.path' }
  await save()
  await refuse(a, {}, /checkpoint binding/)
  delete grant.secretFiles
  grant.readOnly = []
  await save()
  await refuse(invoke, {}, /read-only/)
  await refuse(next(a), {}, /read-only/)
  grant.readOnly = [readAction, writeAction]
  grant.actions.push(writeAction)
  await save()
  await refuse({ ...invoke, action: 'advance' }, {}, /read-only/)
  grant.actions = [readAction]
  grant.readOnly = [readAction]
  delete grant.checkpointSources
  await save()
  await refuse({ ...next(a), priorOperationId: undefined }, {}, /checkpoint binding/)
  await refuse(status, {}, /checkpoint binding/)
  grant.checkpointSources = [name]
  source.revoked = [capability.sha256]
  await save()
  await refuse(a, {}, /revoked/i)
  delete source.revoked
  source.location = 'offline'
  await save()
  await refuse(status, { workerPin: undefined })
  assert((await send(status)).healthy)
  assert.equal((await send({ op: 'check-destroy' })).checked, 'destroy')
  assert((await send({ op: 'destroy' })).ok)
})
