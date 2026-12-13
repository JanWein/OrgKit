import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, publish } from '../core/registry.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

const name = 'desk/tickets'
const contract = 'desk/queue@1.0.0'
const route = { port: 'queue', contract }
const apply = { op: 'apply', inputs: {}, dependencies: {} }
const snapshot = { op: 'snapshot', ...route }
const migrate = (data) => ({ ...apply, migration: { ...route, snapshot: data } })
const records = { tickets: ['IT-17', 'IT-25'] }
const privateValue = 'LOCAL-ONLY-TEST-VALUE'

// Deliberately permissive. Only the worker can reject a bad request before
// execution or prevent an invalid provider reply from crossing the HTTP boundary.
const adapter = `import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const r = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync('calls', r.op + '\\n')
if (r.op === 'apply') {
  const data = r.migration ? r.migration.snapshot : { tickets: [] }
  writeFileSync('state.json', JSON.stringify(data))
  console.log(JSON.stringify({ ok: true, outputs: { queue: data.tickets?.length || 0 } }))
} else if (r.op === 'snapshot') {
  const snapshot = JSON.parse(readFileSync('state.json', 'utf8'))
  console.log(JSON.stringify({ ok: true, snapshot, summary: '${privateValue}', debug: '${privateValue}' }))
} else if (r.op === 'status') {
  console.log(JSON.stringify({ ok: true, healthy: !existsSync('paused'), summary: 'Queue status' }))
}
`

async function setup(t) {
  let server
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  process.env[tokenEnv] = token
  t.after(async () => {
    delete process.env[tokenEnv]
    if (server) await new Promise((done) => server.close(done))
  })
  const base = await scratch(t)
  const file = (path) => resolve(base, path)
  const location = file('registry')
  const { publicKey, privateKey } = await keygen(file('desk'))
  const common = { apiVersion: 'orgkit/v1', version: '1.0.0', title: 'Tickets' }
  const schema = {
    type: 'object',
    properties: { tickets: { type: 'array', items: { type: 'string' }, maxItems: 10 } },
    required: ['tickets'],
    additionalProperties: false,
  }
  const capability = await publish(
    {
      ...common,
      kind: 'Capability',
      name: 'desk/queue',
      schema: { type: 'integer', minimum: 0 },
      metadata: { 'orgkit.snapshot': { apiVersion: 'orgkit/snapshot-v1', schema } },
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
      provides: { queue: contract },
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
    migrate: [contract],
  }
  const source = { publicKey, location }
  const save = () =>
    write(file('policy.json'), { sources: { desk: source }, providers: { [name]: grant } })
  await save()
  await write(file('worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { team: { tokenEnv, policy: 'policy.json' } },
  })
  server = await worker(file('worker.json'))
  const instance = randomUUID()
  const id = 'desk'
  const dir = file('remote/' + digest(['team', instance, name, name, id]))
  const state = resolve(dir, 'state.json')
  const calls = () => readFile(resolve(dir, 'calls'), 'utf8')
  async function send(fields, overrides = {}, status = 200) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/v1/execute', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        instance,
        provider: name,
        sha256: grant.sha256,
        packageDigest: component.sha256,
        contracts: { [contract]: capability.sha256 },
        request: {
          apiVersion: 'orgkit/provider-v1',
          id,
          package: name,
          version: component.version,
          ...fields,
        },
        ...overrides,
      }),
    })
    const text = await response.text()
    assert(!text.includes(privateValue), 'The worker exposed rejected data')
    assert.equal(response.status, status, fields.op + ' HTTP status')
    return JSON.parse(text)
  }
  async function denied(fields, overrides) {
    const before = await calls()
    const { error } = await send(fields, overrides, 400)
    assert.ok(error)
    assert.equal(await calls(), before, 'Rejected request reached the provider')
    return error
  }
  assert.deepEqual(await send(apply), { ok: true, outputs: { queue: 0 } })
  return { send, denied, calls, state, grant, source, save, capability, component, dir }
}

test('worker accepts a private migration format distinct from the ordinary queue count', async (t) => {
  const { send, denied, state } = await setup(t)
  assert.deepEqual(await send(migrate(records)), { ok: true, outputs: { queue: 2 } })
  assert.deepEqual(await send(snapshot), { ok: true, snapshot: records })
  for (const bad of [2, { tickets: [7] }, { ...records, extra: privateValue }])
    await denied(migrate(bad))
  for (const migration of [null, route, { ...route, snapshot: records, extra: privateValue }])
    await denied({ ...apply, migration })
  await denied({ ...migrate(records), inputs: { extra: privateValue } })
  assert.deepEqual(await read(state), records)
})

test('worker checks provider snapshots before sending any of their data over HTTP', async (t) => {
  const { send, calls, state } = await setup(t)
  for (const bad of [{ ...records, extra: privateValue }, 0]) {
    await write(state, bad)
    const before = await calls()
    const result = await send(snapshot, {}, 400)
    assert.ok(result.error)
    assert.equal(result.snapshot, undefined)
    assert.equal(await calls(), before + 'snapshot\n')
  }
  await write(state, records)
  assert.deepEqual(await send(snapshot), { ok: true, snapshot: records })
})

test('worker rechecks the signed port, digest and migration grants independently of status', async (t) => {
  const { send, denied, dir, grant, source, save, capability, component } = await setup(t)
  await denied(snapshot, { contracts: undefined })
  for (const fields of [snapshot, migrate(records)]) {
    await denied(fields, { contracts: {} })
    await denied(fields, { contracts: { [contract]: component.sha256 } })
  }
  for (const invalid of [{ port: 'other' }, { port: ['queue'] }, { contract: 'desk/queue@1.1.0' }]) {
    await denied({ ...snapshot, ...invalid })
    await denied({ ...apply, migration: { ...route, ...invalid, snapshot: records } })
  }
  const status = (healthy) => ({ ok: true, healthy, summary: 'Queue status' })
  assert.deepEqual(await send({ op: 'status' }), status(true))
  await writeFile(resolve(dir, 'paused'), '')
  grant.migrate = []
  await save()
  await denied(snapshot)
  await denied(migrate(records))
  assert.deepEqual(await send({ op: 'status' }), status(false))
  grant.migrate = [contract]
  source.revoked = [capability.sha256]
  await save()
  for (const fields of [snapshot, migrate(records)]) assert.match(await denied(fields), /revoked/i)
  delete source.revoked
  await save()
  assert.deepEqual(await send(snapshot), { ok: true, snapshot: { tickets: [] } })
  const index = resolve(source.location, 'index.json')
  const data = await read(index)
  data.packages.find((p) => p.sha256 === capability.sha256).signature = component.signature
  await write(index, data)
  for (const fields of [snapshot, migrate(records)]) assert.match(await denied(fields), /signature/i)
})
