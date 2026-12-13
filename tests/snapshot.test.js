import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { compose } from '../core/compose.js'
import { compareCapabilities } from '../core/evolution.js'
import { read, write, sha } from '../core/io.js'
import { keygen, publish, openCatalog } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { conformSnapshot, conform, validateManifest } from '../core/schema.js'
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
const adapter = `import {existsSync, readFileSync, writeFileSync, appendFileSync} from 'node:fs'
const req=JSON.parse(readFileSync(0,'utf8'))
let reply
if(req.op==='apply'){
  if(req.migration)appendFileSync('attempts',req.operationId+'\\n')
  writeFileSync('record',req.migration?.snapshot ?? 'operator-private-marker')
  reply={outputs:{count:1},events:req.migration?[{port:'count',event:'imported',data:1}]:[]}
}else if(req.op==='snapshot'){
  const mode=existsSync('mode')?readFileSync('mode','utf8'):'invalid'
  reply={snapshot:req.package==='notes/source'||mode==='verified'?readFileSync('record','utf8'):mode==='invalid'?1:'wrong'}
}else throw Error('unexpected operation')
console.log(JSON.stringify({ok:true,...reply}))`

test('a failed readback withholds events, retains the live source and binds recovery to the same snapshot', async (t) => {
  const base = await scratch(t)
  const state = resolve(base, 'deploy')
  const policy = resolve(base, 'policy.json')
  const location = resolve(base, 'registry')
  const { publicKey, privateKey } = await keygen(resolve(base, 'notes'))
  await publish(cap, location, privateKey)
  const providers = {}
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
  const apply = async () => engine.apply(next, { review: (await engine.plan(next)).review })
  const [change] = (await engine.plan(next)).changes
  assert.deepEqual([change.port, change.contract, change.separateSnapshot], ['count', contract, true])
  await assert.rejects(apply(), /Migration snapshot/)
  const file = resolve(state, 'state.json')
  const {
    resources: [old, pending],
  } = await read(file)
  assert.equal(old.phase, 'ready')
  assert.equal(pending.phase, 'pending')
  assert.match(pending.transferDigest, /^[a-f0-9]{64}$/)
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
