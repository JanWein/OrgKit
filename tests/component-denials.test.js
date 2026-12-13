import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { digest, read, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { fixture } from './support.js'

const single = (root, use) => ({
  ...root,
  nodes: { directory: { use } },
  provides: {},
  exports: {},
})
const list = 'atlas/contact-list@1.0.0'
const crm = 'atlas/sqlite-crm@1.1.0'

test('revoking a component alone denies actions and preflights every offline removal before the first destroy', async (t) => {
  const { base, catalog, engine, root, state } = await fixture(t)
  const plan = await compose(catalog, root)
  await engine.apply(plan)
  const file = resolve(state, 'state.json')
  const initial = await read(file)
  const { policy } = catalog
  const offline = runtime({ base, policy }, state)
  policy.sources.atlas.location = 'unavailable'
  policy.sources.atlas.revoked = [catalog.packages.get(crm).sha256]
  const denied = /Revoked component release/
  const results = await offline.status()
  assert.equal(results.filter((item) => item.healthy).length, 3)
  assert.match(results.find((item) => item.id === 'sales/crm').error, denied)
  await assert.rejects(engine.actions(), denied)
  await assert.rejects(engine.invoke('sales', 'contacts', 'search', { query: '' }), denied)
  assert.equal((await engine.invoke('export', 'file', 'summary', {})).rows, 3)
  await assert.rejects(compose(catalog, root), denied)
  await assert.rejects(engine.plan(plan), denied)
  await assert.rejects(engine.apply(plan), denied)
  await assert.rejects(offline.destroy(), denied)
  assert.deepEqual(await read(file), initial)
  assert.deepEqual(await offline.status(), results)
})

test('a stale plan cannot apply an earlier step before a denied step, and snapshot approval is per exact version', async (t) => {
  const { catalog, engine, root } = await fixture(t)
  const plan = await compose(catalog, root)
  const { review } = await engine.plan(plan)
  const step = plan.steps.at(-1)
  const ref = step.package + '@' + step.version
  const hash = catalog.packages.get(ref).sha256
  const source = catalog.policy.sources.relay
  source.revoked = [hash]
  await assert.rejects(engine.apply(plan, { review }), /Revoked component release/)
  assert.deepEqual(await engine.status(), [])
  delete source.revoked
  source.snapshot = Object.fromEntries(
    [...catalog.packages]
      .filter(([name]) => name.startsWith('relay/'))
      .map(([name, record]) => [name, record.sha256]),
  )
  assert.equal((await engine.plan(plan)).review, review)
  source.snapshot[step.package + '@9.9.9'] = hash
  delete source.snapshot[ref]
  await assert.rejects(engine.plan(plan), /Component outside snapshot/)
  source.snapshot[ref] = digest('changed')
  await assert.rejects(engine.plan(plan), /Component outside snapshot/)
  const grant = catalog.policy.providers[step.provider]
  delete source.snapshot
  grant.releases = plan.steps
    .filter((s) => s.provider === step.provider && s !== step)
    .map((s) => catalog.packages.get(s.package + '@' + s.version).sha256)
  await assert.rejects(engine.apply(plan, { review }), /Component release denied/)
  assert.deepEqual(await engine.status(), [])
})

test('revoking the source adapter blocks a migration before any earlier step runs', async (t) => {
  const { base, catalog, policy, root, state } = await fixture(t)
  const registry = resolve(base, 'registries/atlas')
  const key = resolve(base, 'keys/atlas.key')
  const adapter = await publishAdapter(
    'atlas/original',
    '1.0.0',
    resolve(base, 'directory.mjs'),
    registry,
    key,
  )
  const replacement = {
    ...catalog.packages.get(crm).manifest,
    version: '1.2.0',
    provider: 'atlas/replacement',
  }
  await publish(replacement, registry, key)
  const current = await openCatalog(policy)
  const grants = current.policy.providers
  const original = grants['atlas/directory']
  original.migrate = ['atlas/contacts@1.0.0']
  grants[replacement.provider] = { ...original }
  original.origin = {
    namespace: 'atlas',
    release: adapter.sha256,
    signer: current.packages.get('atlas/original@1.0.0').signer,
  }
  const engine = runtime(current, state)
  await engine.apply(await compose(current, single(root, crm)))
  const file = resolve(state, 'state.json')
  const initial = await read(file)
  const next = single(root, 'atlas/sqlite-crm@1.2.0')
  next.nodes.before = { use: next.nodes.directory.use }
  next.nodes.directory.transfer = 'contacts'
  const migration = await compose(current, next)
  const { review, changes } = await engine.plan(migration)
  assert.deepEqual(
    changes.map((step) => step.operation),
    ['create', 'transfer'],
  )

  // The retired adapter is only used for the source snapshot, outside the new graph.
  current.policy.sources.atlas.revoked = [adapter.sha256]
  await assert.rejects(engine.apply(migration, { review }), /Revoked adapter release/)
  assert.deepEqual(await read(file), initial)
  assert.deepEqual(await readdir(resolve(state, 'resources')), [initial.resources[0].key])
  await assert.rejects(engine.plan(migration), /Revoked adapter release/)
})

test('a withdrawn migration source cannot be executed, but protected pruning can archive it untouched', async (t) => {
  const { catalog, engine, root, state } = await fixture(t)
  const first = single(root, crm)
  const prior = (await engine.apply(await compose(catalog, first))).resources[0]
  const db = resolve(prior.directory, 'crm.sqlite')
  const before = await readFile(db)
  const grant = catalog.policy.providers['atlas/directory']
  grant.migrate = ['atlas/contacts@1.0.0']
  grant.releases = [catalog.packages.get(list).sha256]
  const transfer = single(root, list)
  transfer.nodes.directory.transfer = 'contacts'
  const migration = await compose(catalog, transfer)
  await assert.rejects(engine.plan(migration), /Component release denied/)
  await assert.rejects(engine.apply(migration), /Component release denied/)
  await assert.rejects(engine.destroy(), /Component release denied/)
  const replace = await compose(catalog, single(root, list))
  const { review, changes } = await engine.plan(replace)
  assert.equal(changes.find((item) => item.operation === 'remove').retained, true)
  await engine.apply(replace, { prune: true, review })
  const [retained] = await read(resolve(state, 'retained.json'))
  assert.equal(retained.packageDigest, catalog.packages.get(crm).sha256)
  assert.deepEqual(await engine.destroy(), ['directory'])
  assert.deepEqual(await readFile(db), before)
})

test('a reviewed in-place upgrade can recover a denied version without executing the old component', async (t) => {
  const { catalog, engine, root } = await fixture(t)
  const old = 'atlas/sqlite-crm@1.0.0'
  const prior = (await engine.apply(await compose(catalog, single(root, old)))).resources[0]
  const db = new DatabaseSync(resolve(prior.directory, 'crm.sqlite'))
  try {
    db.exec("UPDATE contacts SET name='Retained edit' WHERE id='c01'")
  } finally {
    db.close()
  }
  catalog.policy.sources.atlas.revoked = [catalog.packages.get(old).sha256]
  catalog.policy.providers['atlas/directory'].releases = [catalog.packages.get(crm).sha256]
  assert.match((await engine.status())[0].error, /Revoked component release/)
  const next = await compose(catalog, single(root, crm))
  const { review } = await engine.plan(next)
  assert.equal((await engine.apply(next, { review })).resources[0].directory, prior.directory)
  const rows = await engine.invoke('directory', 'contacts', 'search', { query: 'Retained edit' })
  assert.equal(rows[0].id, 'c01')
  assert.deepEqual(await engine.destroy(), ['directory'])
})

test('legacy resources need a known digest only for a restricted component namespace or grant', async (t) => {
  const { base, catalog, engine, root, state } = await fixture(t)
  await engine.apply(await compose(catalog, single(root, list)))
  const file = resolve(state, 'state.json')
  const stored = await read(file)
  const [record] = stored.resources
  const hash = record.packageDigest
  delete record.packageDigest
  await write(file, stored)
  const { policy } = catalog
  const source = policy.sources.atlas
  source.expires = '2000-01-01T00:00:00Z'
  policy.sources.relay.revoked = [hash]
  const offline = runtime({ base, policy }, state)
  assert.equal((await offline.status())[0].healthy, true)
  source.revoked = [digest('another version')]
  await assert.rejects(offline.destroy(), /Missing or invalid component digest/)
  delete source.revoked
  source.snapshot = { [list]: hash }
  await assert.rejects(offline.destroy(), /Missing or invalid component digest/)
  delete source.snapshot
  const grant = policy.providers[record.provider]
  grant.releases = [hash]
  await assert.rejects(offline.destroy(), /Missing or invalid component digest/)
  delete grant.releases
  assert.deepEqual(await offline.destroy(), ['directory'])
})

test('either legacy digest location supplies the same worker request and conflicting digests stop it locally', async (t) => {
  const { base, catalog, engine, root, state } = await fixture(t)
  await engine.apply(await compose(catalog, single(root, list)))
  const file = resolve(state, 'state.json')
  const stored = await read(file)
  const [record] = stored.resources
  const hash = record.packageDigest
  const endpoint = 'http://127.0.0.1:8080/v1/execute'
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  t.after(() => delete process.env[tokenEnv])
  const { policy } = catalog
  const local = policy.providers[record.provider]
  policy.providers[record.provider] = {
    runner: 'remote',
    tokenEnv,
    endpoint,
    sha256: local.sha256,
    packages: local.packages,
    releases: [hash],
  }
  const seen = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    seen.push(JSON.parse(options.body).packageDigest)
    return new Response(JSON.stringify({ ok: true, healthy: true }))
  })
  const offline = runtime({ base, policy }, state)
  record.remote = { address: digest(endpoint), packageDigest: digest('different') }
  await write(file, stored)
  const plan = await compose(catalog, single(root, list))
  await assert.rejects(engine.apply(plan), /Conflicting component digests/)
  assert.match((await offline.status())[0].error, /Conflicting component digests/)
  await assert.rejects(offline.destroy(), /Conflicting component digests/)
  assert.deepEqual(seen, [])
  delete record.remote.packageDigest
  await write(file, stored)
  assert.equal((await offline.status())[0].healthy, true)
  record.remote.packageDigest = hash
  delete record.packageDigest
  await write(file, stored)
  assert.equal((await offline.status())[0].healthy, true)
  assert.deepEqual(seen, [hash, hash])
})
