import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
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
if ('migrationPin' in r || 'migrationRoute' in r) appendFileSync('calls', 'route leaked\\n')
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
  const addComponent = (packageName) =>
    publish(
      {
        ...common,
        kind: 'Component',
        name: packageName,
        provider: name,
        provides: { queue: contract },
      },
      location,
      privateKey,
    )
  const component = await addComponent(name)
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
  const workspace = file('remote')
  const directory = (entry) => resolve(workspace, digest(['team', instance, name, entry.name, id]))
  const dir = directory(component)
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
  return {
    send,
    denied,
    calls,
    state,
    grant,
    source,
    save,
    capability,
    component,
    dir,
    addComponent,
    workspace,
    directory,
  }
}

test('scoped preflight and execution require intact worker instance bindings', async (t) => {
  const { component, target, workspace, directory, request, refuse, calls } = await scoped(t)
  const binding = (entry) =>
    resolve(workspace, '.orgkit-component-' + basename(directory(entry)) + '.json')
  const absent = { instance: randomUUID() }
  await refuse(component, preflight, absent)
  await refuse(component, snapshot, absent)
  await request(target, preflight)
  await request(target, transfer())
  for (const endpoint of [component, target]) {
    const file = binding(endpoint)
    const saved = await read(file)
    for (const change of [
      { packageDigest: 'a'.repeat(64) },
      { version: '2.0.0' },
      { connection: 'other' },
    ]) {
      const altered = { ...saved, ...change }
      await write(file, altered)
      await refuse(endpoint, preflight)
      await refuse(endpoint, snapshot)
      if (endpoint === target) await refuse(endpoint, transfer())
      assert.deepEqual(await read(file), altered)
    }
    await write(file, saved)
    await request(endpoint, preflight)
  }
  assert.equal(await calls(), 'apply\n')
  assert.equal(await readFile(resolve(directory(target), 'calls'), 'utf8'), 'apply\n')
})

const preflight = { op: 'check-migration', ...route }
const transfer = () => ({ ...migrate(records), operationId: randomUUID() })

async function scoped(t) {
  const fixture = await setup(t)
  const { addComponent, component, capability, directory, grant, save, send, workspace } = fixture
  const target = await addComponent('desk/archive')
  const other = await addComponent('desk/other')
  const migrationRoute = {
    resource: 'desk',
    ...route,
    contractSha256: capability.sha256,
    from: component.name + '@' + component.version,
    fromSha256: component.sha256,
    to: target.name + '@' + target.version,
    toSha256: target.sha256,
  }
  grant.packages.push(target.name, other.name)
  grant.durableApply = [...grant.packages]
  grant.migrationRoutes = [migrationRoute]
  await save()
  await write(fixture.state, records)
  const request = (entry, fields, overrides = {}, status = 200) => {
    const message = { packageDigest: entry.sha256, migrationRoute, ...overrides }
    const migrationPin = message.migrationRoute && digest(message.migrationRoute)
    return send(
      { package: entry.name, version: entry.version, migrationPin, ...fields },
      message,
      status,
    )
  }
  const refuse = async (entry, fields, overrides) => {
    const result = await request(entry, fields, overrides, 400)
    assert.ok(result.error)
    assert.equal(result.snapshot, undefined)
    assert.equal(result.snapshotDigest, undefined)
  }
  // A preflight must not even create a directory for the as-yet unbound
  // destination. Track writes to existing resource files and bindings too.
  const disk = async () => {
    const names = (await readdir(workspace, { recursive: true })).sort()
    return Promise.all(
      names.map(async (path) => {
        const { size, mtimeNs } = await stat(resolve(workspace, path), { bigint: true })
        return [path, size, mtimeNs]
      }),
    )
  }
  return {
    ...fixture,
    target,
    other,
    migrationRoute,
    request,
    refuse,
    disk,
    targetDir: directory(target),
  }
}

test('migration preflight checks both signed endpoints without provider calls or worker storage changes', async (t) => {
  const { component, target, other, request, refuse, migrationRoute, calls, disk } = await scoped(t)
  const before = await disk()
  const expected = { ok: true, checked: 'migration', route: digest(migrationRoute) }
  for (const endpoint of [component, target]) {
    assert.deepEqual(await request(endpoint, preflight), expected)
    await refuse(endpoint, { ...preflight, port: 'other' })
    await refuse(endpoint, { ...preflight, contract: 'desk/queue@2.0.0' })
    await refuse(endpoint, { ...preflight, id: 'another' })
    await refuse(endpoint, { ...preflight, snapshot: privateValue })
    await refuse(endpoint, preflight, { packageDigest: other.sha256 })
    await refuse(endpoint, preflight, { contracts: { [contract]: other.sha256 } })
    await refuse(endpoint, preflight, { contracts: undefined })
  }
  await refuse(other, preflight)
  assert.equal(await calls(), 'apply\n')
  assert.deepEqual(await disk(), before)
})

test('only the source exports a scoped snapshot and only the durable target can import and confirm its digest', async (t) => {
  const { component, target, other, request, refuse, calls, state, targetDir, disk } = await scoped(t)
  const before = await disk()
  await refuse(component, transfer())
  await refuse(other, transfer())
  await refuse(other, snapshot)
  await refuse(target, migrate(records))
  await refuse(target, { ...apply, operationId: randomUUID() })
  await refuse(target, { ...transfer(), operationId: 'invalid' })
  await refuse(target, { ...transfer(), migration: { ...route, snapshot: { tickets: [7] } } })
  assert.deepEqual(await disk(), before)
  const exported = await request(component, snapshot)
  assert.deepEqual(exported, { ok: true, snapshot: records })
  assert.deepEqual(await request(target, { ...migrate(exported.snapshot), operationId: randomUUID() }), {
    ok: true,
    outputs: { queue: 2 },
  })
  const imported = resolve(targetDir, 'state.json')
  assert.deepEqual(await read(imported), records)
  assert.deepEqual(await read(state), records)
  assert.deepEqual(await request(target, snapshot), { ok: true, snapshotDigest: digest(records) })
  assert.equal(await calls(), 'apply\nsnapshot\n')
  assert.equal(await readFile(resolve(targetDir, 'calls'), 'utf8'), 'apply\nsnapshot\n')
  await write(imported, { ...records, extra: privateValue })
  await refuse(target, snapshot)
  assert.equal(await readFile(resolve(targetDir, 'calls'), 'utf8'), 'apply\nsnapshot\nsnapshot\n')
})

test('a scoped request cannot omit, alter or silently downgrade either side of the migration approval', async (t) => {
  const { component, target, other, grant, migrationRoute, refuse, save, disk } = await scoped(t)
  const before = await disk()
  const reject = async (override) => {
    await refuse(component, preflight, override)
    await refuse(component, snapshot, override)
    await refuse(target, transfer(), override)
  }
  for (const change of [
    { resource: 'another' },
    { port: 'other' },
    { contract: 'desk/queue@1.0.1' },
    { contractSha256: other.sha256 },
    { from: 'desk/other@1.0.0' },
    { fromSha256: other.sha256 },
    { to: 'desk/other@1.0.0' },
    { toSha256: other.sha256 },
    { note: privateValue },
  ])
    await reject({ migrationRoute: { ...migrationRoute, ...change } })
  await reject({ migrationRoute: null })
  await reject({ migrationRoute: undefined })
  for (const migrationPin of [undefined, other.sha256]) {
    await refuse(component, { ...preflight, migrationPin })
    await refuse(component, { ...snapshot, migrationPin })
    await refuse(target, { ...transfer(), migrationPin })
  }
  const reverse = {
    ...migrationRoute,
    from: migrationRoute.to,
    fromSha256: migrationRoute.toSha256,
    to: migrationRoute.from,
    toSha256: migrationRoute.fromSha256,
  }
  grant.migrationRoutes = [reverse]
  await save()
  await refuse(target, transfer())
  await refuse(target, transfer(), { migrationRoute: reverse })
  delete grant.migrationRoutes
  await save()
  await reject()
  await refuse(target, preflight, { migrationRoute: undefined })
  await refuse(
    component,
    { ...snapshot, migrationPin: digest(migrationRoute) },
    { migrationRoute: undefined },
  )
  assert.deepEqual(await disk(), before)
})

test('matching migration approvals cannot override local package pins, rights or revocation', async (t) => {
  const { component, target, other, capability, source, grant, migrationRoute, refuse, save, disk } =
    await scoped(t)
  const before = await disk()
  for (const endpoint of [component, target]) {
    const operation = endpoint === component ? snapshot : transfer()
    const localPin = endpoint === component ? 'fromSha256' : 'toSha256'
    const localRef = endpoint === component ? 'from' : 'to'
    for (const changed of [
      { resource: 'another' },
      { port: 'other' },
      { contractSha256: other.sha256 },
      { [localPin]: other.sha256 },
      { [localRef]: endpoint.name + '@1.0.1' },
    ]) {
      const altered = { ...migrationRoute, ...changed }
      grant.migrationRoutes = [altered]
      await save()
      for (const fields of [preflight, operation])
        await refuse(endpoint, fields, { migrationRoute: altered })
    }
    grant.migrationRoutes = [migrationRoute]
    const durable = grant.durableApply
    grant.durableApply = durable.filter((pkg) => pkg !== endpoint.name)
    await save()
    for (const fields of [preflight, operation]) await refuse(endpoint, fields)
    grant.durableApply = durable
    grant.migrate = []
    await save()
    for (const fields of [preflight, operation]) await refuse(endpoint, fields)
    grant.migrate = [contract]
    for (const release of [capability, endpoint]) {
      source.revoked = [release.sha256]
      await save()
      for (const fields of [preflight, operation]) await refuse(endpoint, fields)
    }
    delete source.revoked
  }
  assert.deepEqual(await disk(), before)
})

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
