import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { compose } from '../core/compose.js'
import { compareCapabilities } from '../core/evolution.js'
import { digest, read, write, sha } from '../core/io.js'
import { keygen, publish, openCatalog } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { conformSnapshot, conform, validateManifest, validatePolicy } from '../core/schema.js'
import { scratch } from './support.js'

const common = { apiVersion: 'orgkit/v1', version: '1.0.0', title: 'Private notes' }
const profile = {
  apiVersion: 'orgkit/snapshot-v1',
  schema: { type: 'string', minLength: 1, maxLength: 80 },
}
const cap = {
  ...common,
  kind: 'Capability',
  name: 'notes/count',
  schema: { type: 'integer', minimum: 0 },
  events: { imported: { type: 'integer' } },
  metadata: { 'orgkit.snapshot': profile },
}
const contract = 'notes/count@1.0.0'
test('the published snapshot example describes transfer IDs and a live count', async () => {
  const spec = await readFile(resolve('docs/spec.md'), 'utf8')
  const section = spec.split('### Resource snapshot profile')[1]
  const example = JSON.parse(section.split('```json')[1].split('```')[0])
  const published = validateManifest({ ...cap, ...example })
  assert.equal(conform(published.schema, 2, 'count'), 2)
  assert.deepEqual(conformSnapshot(published, ['a', 'b']), ['a', 'b'])
  assert.throws(() => conformSnapshot(published, 2), /Migration snapshot/)
})

test('the opt-in transfer schema is bounded, separate and part of compatibility', () => {
  validateManifest(cap)
  const plain = { ...cap, metadata: {} }
  assert.equal(conformSnapshot(plain, 1), 1)
  assert.throws(() => conformSnapshot(cap, 1), /Migration snapshot/)
  assert.equal(conformSnapshot(cap, 'hidden'), 'hidden')
  assert.throws(() => conform(cap.schema, 'hidden', 'public'), /public/)
  const replace = (p) => ({ ...cap, metadata: { 'orgkit.snapshot': p } })
  let schema = { type: 'integer' }
  for (let i = 0; i < 11; i++) schema = { type: 'array', items: schema }
  assert.throws(() => validateManifest(replace({ ...profile, schema })), /depth/)
  for (const p of [
    null,
    {},
    { schema: profile.schema },
    { ...profile, extra: 1 },
    { ...profile, apiVersion: 'orgkit/snapshot-v2' },
    { ...profile, schema: { $ref: 'https://example.org/' } },
  ])
    assert.throws(() => validateManifest(replace(p)), /orgkit.snapshot/)
  for (const [a, b] of [
    [plain, cap],
    [cap, plain],
    [cap, replace({ ...profile, schema: { type: 'string' } })],
  ]) {
    const report = compareCapabilities(a, { ...b, version: '1.1.0' })
    assert.equal(report.impact, 'breaking')
    assert.equal(report.version, 'insufficient')
    assert.deepEqual(
      report.findings.map((f) => f.path),
      ['/metadata/orgkit.snapshot'],
    )
  }
})

// Deliberately simulate a provider that acknowledges an import, emits an event
// and initially returns either an invalid or a different snapshot.
const provider = (
  fallback,
) => `import {existsSync, readFileSync, writeFileSync, appendFileSync} from 'node:fs'
const req=JSON.parse(readFileSync(0,'utf8'))
appendFileSync('operations',req.op+'\\n')
let reply
if(req.op==='apply'){
  if(req.migration)appendFileSync('attempts',req.operationId+'\\n')
  writeFileSync('record',req.migration?.snapshot ?? 'operator-private-marker')
  reply={outputs:{count:1},events:req.migration?[{port:'count',event:'imported',data:1}]:[]}
}else if(req.op==='snapshot'){
  const mode=existsSync('mode')?readFileSync('mode','utf8'):${JSON.stringify(fallback)}
  reply={snapshot:req.package==='notes/source'||mode==='verified'?readFileSync('record','utf8'):mode==='invalid'?1:'wrong'}
}else throw Error('unexpected operation')
console.log(JSON.stringify({ok:true,...reply}))`

async function snapshotFixture(t, fallback = 'invalid') {
  const base = await scratch(t)
  const state = resolve(base, 'deploy')
  const policy = resolve(base, 'policy.json')
  const location = resolve(base, 'registry')
  const { publicKey, privateKey } = await keygen(resolve(base, 'notes'))
  await publish(cap, location, privateKey)
  const providers = {}
  const adapter = provider(fallback)
  await writeFile(resolve(base, 'adapter.mjs'), adapter)
  for (const name of ['notes/source', 'notes/target']) {
    await publish(
      { ...common, kind: 'Component', name, provider: name, provides: { count: contract } },
      location,
      privateKey,
    )
    providers[name] = {
      runner: 'node',
      file: 'adapter.mjs',
      sha256: sha(adapter),
      packages: [name],
      durableApply: [name],
      migrate: [contract],
    }
  }
  await write(policy, { sources: { notes: { location, publicKey } }, providers })
  const catalog = await openCatalog(policy)
  const engine = runtime(catalog, state)
  const plan = (target) =>
    compose(catalog, {
      ...common,
      kind: 'Blueprint',
      name: 'notes/team',
      nodes: {
        book: target ? { use: 'notes/target@1.0.0', transfer: 'count' } : { use: 'notes/source@1.0.0' },
      },
      provides: { count: contract },
      exports: { count: 'book.count' },
    })
  const first = await engine.apply(await plan(false))
  const original = resolve(first.resources[0].directory, 'record')
  const next = await plan(true)
  return { catalog, state, first, engine, original, next }
}

test('a failed readback withholds events, retains the live source and binds recovery to the same snapshot', async (t) => {
  const { catalog, state, engine, original, next } = await snapshotFixture(t)
  const apply = async () => engine.apply(next, { review: (await engine.plan(next)).review })
  const [change] = (await engine.plan(next)).changes
  assert.deepEqual([change.port, change.contract, change.separateSnapshot], ['count', contract, true])
  assert.ok(!Object.hasOwn(change, 'migrationRoute'))
  await assert.rejects(apply(), /Migration snapshot/)
  const file = resolve(state, 'state.json')
  const {
    resources: [old, pending],
  } = await read(file)
  assert.equal(old.phase, 'ready')
  assert.equal(pending.phase, 'pending')
  assert.match(pending.transferDigest, /^[a-f0-9]{64}$/)
  assert.ok(!Object.hasOwn(pending, 'migrationPin'))
  await assert.rejects(
    scopedController(catalog, state).plan(next),
    /Migration route changed during recovery/,
  )
  assert.doesNotMatch(await readFile(file, 'utf8'), /operator-private-marker/)
  const target = resolve(state, 'resources', pending.key)
  await writeFile(resolve(target, 'mode'), 'mismatch')
  await assert.rejects(apply(), /Migration verification failed/)
  await assert.rejects(read(resolve(state, 'retained.json')), { code: 'ENOENT' })
  assert.deepEqual((await engine.events()).items, [])
  await writeFile(resolve(target, 'mode'), 'verified')
  await writeFile(original, 'newer source')
  await assert.rejects(apply(), /Migration source changed/)
  await writeFile(original, 'operator-private-marker')
  const result = await apply()
  assert.deepEqual(result.outputs, { count: 1 })
  assert.doesNotMatch(JSON.stringify(result), /operator-private-marker/)
  assert.deepEqual(
    (await readFile(resolve(target, 'attempts'), 'utf8')).trim().split('\n'),
    Array(3).fill(pending.operationId),
  )
  assert.equal((await read(resolve(state, 'retained.json')))[0].key, old.key)
  assert.equal((await engine.events()).items.length, 1)
  assert.equal((await read(file)).resources[0].transferDigest, undefined)
  assert.equal(await readFile(original, 'utf8'), 'operator-private-marker')
})

const source = 'notes/source'
const target = 'notes/target'
const from = source + '@1.0.0'
const to = target + '@1.0.0'
const route = (hash) => ({
  resource: 'book',
  port: 'count',
  contract,
  contractSha256: hash(contract),
  from,
  fromSha256: hash(from),
  to,
  toSha256: hash(to),
})

function scopedController(catalog, state) {
  const policy = structuredClone(catalog.policy)
  const row = route((ref) => catalog.packages.get(ref).sha256)
  for (const grant of Object.values(policy.providers)) grant.migrationRoutes = [row]
  return runtime({ ...catalog, policy: validatePolicy(policy) }, state)
}

test('a pending scoped transfer cannot be resumed under legacy consent or re-export its snapshot', async (t) => {
  const { catalog, state, first, engine: legacy, next } = await snapshotFixture(t)
  const scoped = scopedController(catalog, state)
  const initial = await scoped.plan(next)
  const pin = digest(initial.changes[0].migrationRoute)
  let starts = 0
  const beforeApply = () => starts++
  await assert.rejects(scoped.apply(next, { review: initial.review, beforeApply }), /Migration snapshot/)
  const file = resolve(state, 'state.json')
  const journal = await readFile(file)
  const pending = JSON.parse(journal).resources.find((r) => r.phase === 'pending')
  assert.equal(pending.migrationPin, pin)
  const targetDir = resolve(state, 'resources', pending.key)
  await writeFile(resolve(targetDir, 'mode'), 'verified')

  // Both lists are now absent. Refuse even a new review, before pausing the Hub or reading the source.
  const restored = scopedController(catalog, state)
  const { review } = await restored.plan(next)
  const changed = /Migration route changed during recovery/
  await assert.rejects(legacy.plan(next), changed)
  await assert.rejects(legacy.apply(next, { review, beforeApply }), changed)
  assert.equal(starts, 1)
  assert.deepEqual(await readFile(file), journal)
  for (const dir of [first.resources[0].directory, targetDir])
    assert.equal(await readFile(resolve(dir, 'operations'), 'utf8'), 'apply\nsnapshot\n')
  assert.deepEqual((await legacy.events()).items, [])

  const result = await restored.apply(next, { review, beforeApply })
  assert.equal(starts, 2)
  assert.deepEqual(result.outputs, { count: 1 })
  assert.equal(
    await readFile(resolve(targetDir, 'attempts'), 'utf8'),
    (pending.operationId + '\n').repeat(2),
  )
  assert.equal((await restored.events()).items.length, 1)
  const { resources } = await read(file)
  assert.equal(resources.length, 1)
  assert.equal(resources[0].phase, 'ready')
  assert.ok(!Object.hasOwn(resources[0], 'migrationPin'))
})

test('migration grants require an exact contract and a durable package on the same endpoint', () => {
  const hash = 'a'.repeat(64)
  const row = route(() => hash)
  const grant = {
    runner: 'node',
    file: 'adapter.mjs',
    sha256: hash,
    packages: [source],
    durableApply: [source],
    migrate: [contract],
    migrationRoutes: [row],
  }
  const sources = { notes: { location: 'registry', publicKey: 'notes.pub' } }
  const check = (change) => validatePolicy({ sources, providers: { [source]: { ...grant, ...change } } })
  assert.doesNotThrow(() => check({}))
  assert.doesNotThrow(() => check({ migrationRoutes: [{ ...row, to: 'notes/source@1.1.0' }] }))
  for (const change of [
    { packages: ['notes/other'] },
    { durableApply: [target] },
    { migrate: ['notes/count@1.1.0'] },
    { migrationRoutes: [{ ...row, to: from }] },
    { migrationRoutes: [{ ...row, from: 'notes/source@^1.0.0' }] },
    { migrationRoutes: [{ ...row, to: target }] },
    { migrationRoutes: [{ ...row, contract: 'notes/count@~1.0.0' }] },
    { migrationRoutes: [{ ...row, fromSha256: 'bad' }] },
    { migrationRoutes: [{ ...row, extra: true }] },
    { migrationRoutes: [row, row] },
  ])
    assert.throws(() => check(change))
})

test('both endpoints must still approve the reviewed migration before any snapshot or import', async (t) => {
  const { catalog, state, first, engine, original, next } = await snapshotFixture(t, 'verified')
  const row = route((ref) => catalog.packages.get(ref).sha256)
  const other = { ...row, resource: 'other' }
  const anotherPort = { ...row, port: 'other' }
  const file = resolve(state, 'state.json')
  const before = await readFile(file)
  const files = (await readdir(state, { recursive: true })).sort()
  const operations = (result) => readFile(resolve(result.resources[0].directory, 'operations'), 'utf8')
  const legacy = await engine.plan(next)

  // Keep the original composition and deployment state. Only the operator's grants change.
  function controller(outgoing, incoming, nonDurable) {
    const policy = structuredClone(catalog.policy)
    if (outgoing !== undefined) policy.providers[source].migrationRoutes = outgoing
    if (incoming !== undefined) policy.providers[target].migrationRoutes = incoming
    // Keep an alternate contract row structurally valid, so the controller checks the actual route.
    for (const grant of Object.values(policy.providers)) {
      const contracts = grant.migrationRoutes?.map((row) => row.contract) ?? []
      grant.migrate = [...new Set([contract, ...contracts])]
    }
    if (nonDurable) {
      const grant = policy.providers[nonDurable]
      grant.packages = [source, target]
      grant.durableApply = [nonDurable === source ? target : source]
    }
    return runtime({ ...catalog, policy: validatePolicy(policy) }, state)
  }
  const approved = controller([other, row], [row])
  const { changes, review } = await approved.plan(next)
  assert.equal(changes[0].operation, 'transfer')
  assert.deepEqual(changes[0].migrationRoute, row)
  assert.notEqual(review, legacy.review)
  // Removing both lists permits a fresh legacy review, never a downgrade of an existing one.
  await assert.rejects(engine.apply(next, { review }), /Deployment changed/)
  await assert.rejects(approved.apply(next, { review: legacy.review }), /Deployment changed/)
  const denied = async (...args) => {
    const restricted = controller(...args)
    const reason = { message: 'Migration route not approved for book' }
    await assert.rejects(restricted.plan(next), reason)
    await assert.rejects(restricted.apply(next, { review }), reason)
  }
  for (const missing of [undefined, []]) {
    await denied(missing, [row])
    await denied([row], missing)
  }
  await denied(undefined, [])
  await denied([], undefined)
  await denied([], [])
  // A grant covering both packages may approve only the opposite package for durable apply.
  await denied([row], [row], source)
  await denied([row], [row], target)
  // A grant cannot combine fields from different rows, even with exact pins.
  await denied([other, anotherPort], [row])
  await denied([row], [other, anotherPort])
  const wrong = '0'.repeat(64)
  for (const change of [
    { resource: 'parent/book' },
    { port: 'other' },
    { contract: 'notes/count@1.0.1' },
    { contractSha256: wrong },
    { fromSha256: wrong },
    { toSha256: wrong },
    { from: 'notes/source@1.0.1' },
    { to: 'notes/target@1.0.1' },
    { from: to, fromSha256: row.toSha256, to: from, toSha256: row.fromSha256 },
  ]) {
    const changed = { ...row, ...change }
    await denied([changed], [changed])
  }
  assert.equal(await operations(first), 'apply\n')
  assert.equal(await readFile(original, 'utf8'), 'operator-private-marker')
  assert.deepEqual(await readFile(file), before)
  assert.deepEqual((await readdir(state, { recursive: true })).sort(), files)
  assert.deepEqual((await engine.events()).items, [])

  const result = await approved.apply(next, { review })
  assert.equal(await operations(first), 'apply\nsnapshot\n')
  assert.equal(await operations(result), 'apply\nsnapshot\n')
  assert.deepEqual(result.outputs, { count: 1 })
  assert.equal((await read(resolve(state, 'retained.json')))[0].package, source)
  assert.equal((await engine.events()).items.length, 1)
})
