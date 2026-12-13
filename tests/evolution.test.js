import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { read, write, sha } from '../core/io.js'
import { fixture, scratch } from './support.js'
import { launch } from './team.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { openCatalog, publish, keygen, cacheSelections } from '../core/registry.js'
import { verify } from '../core/conformance.js'
import { lookup } from '../studio/model.js'

test('pruning a protected database retires storage and isolates a new instance at the same path', async (t) => {
  const { catalog, engine, root, state } = await fixture(t)
  const plan = await compose(catalog, root)
  const old = (await engine.apply(plan)).resources[0]
  const replacement = await compose(catalog, {
    ...root,
    nodes: { sales: { use: 'atlas/contact-list@1.0.0' } },
    provides: {},
    exports: {},
  })
  assert.equal((await engine.plan(replacement)).changes.find((r) => r.id === old.id).retained, true)
  await engine.apply(replacement, { prune: true })
  assert.equal((await read(resolve(state, 'retained.json'))).length, 1)
  const fresh = (await engine.apply(plan, { prune: true })).resources[0]
  assert.notEqual(fresh.directory, old.directory)
  assert.equal((await engine.apply(plan)).resources[0].directory, fresh.directory)
  await engine.destroy()
  assert.ok((await readFile(resolve(old.directory, 'crm.sqlite'))).length)
})

test('reviewed move, provider transfer and reverse transfer retain user edits and a public action', async (t) => {
  const { catalog, engine, root, base, policy, state } = await fixture(t)
  const initial = await engine.apply(await compose(catalog, root))
  const db = new DatabaseSync(resolve(initial.resources[0].directory, 'crm.sqlite'))
  try {
    db.exec("UPDATE contacts SET name='Edited name',stage='Lead' WHERE id='c01'")
  } finally {
    db.close()
  }
  const search = async (e) =>
    assert.equal((await e.invoke('sales', 'contacts', 'search', { query: 'edited' }))[0].id, 'c01')
  const signed = async (m) =>
    publish(m, resolve(base, 'registries/north'), resolve(base, 'keys/north.key'))
  const original = catalog.packages.get('north/sales-hub@1.0.0').manifest
  const changed = {
    ...original,
    version: '1.0.1',
    moves: { directory: 'crm' },
    nodes: { directory: original.nodes.crm },
    exports: { contacts: 'directory.contacts' },
  }
  await signed(changed)
  const deploy = async (operation) => {
    const c = await openCatalog(policy)
    const r = runtime(c, state)
    const plan = await compose(c, root)
    const { review, changes } = await r.plan(plan)
    assert.equal(changes[0].operation, operation)
    assert(!changes.some((ch) => ch.operation === 'remove'))
    if (operation !== 'check') await assert.rejects(r.apply(plan), /reviewed/)
    assert.equal((await r.apply(plan, { review })).outputs.file.rows, 2)
    await search(runtime(await openCatalog(policy), state))
  }
  await deploy('move')
  await deploy('check')
  await signed({ ...original, version: '1.0.2', moves: { crm: 'directory' } })
  await deploy('move')
  const portable = {
    ...catalog.packages.get('atlas/sqlite-crm@1.1.0').manifest,
    name: 'north/portable',
    provider: 'north/local',
  }
  await signed(portable)
  await signed({
    ...original,
    version: '1.0.3',
    nodes: { crm: { use: 'north/portable@1.1.0', transfer: 'contacts' } },
  })
  const p = await read(policy)
  const file = resolve('examples/external/portable.mjs')
  const migrate = ['atlas/contacts@1.0.0']
  p.providers['north/local'] = {
    runner: 'node',
    file,
    sha256: sha(await readFile(file)),
    packages: [portable.name],
    actions: ['atlas/contacts#search'],
    migrate,
  }
  await write(policy, p)
  const c = await openCatalog(policy)
  await assert.rejects(runtime(c, state).plan(await compose(c, root)), /Migration permission/)
  p.providers['atlas/directory'].migrate = migrate
  await write(policy, p)
  await deploy('transfer')
  await deploy('check')
  await signed({
    ...original,
    version: '1.0.4',
    nodes: { crm: { ...original.nodes.crm, transfer: 'contacts' } },
  })
  await deploy('transfer')
  assert.equal((await read(resolve(state, 'retained.json'))).length, 2)
})
test('locked resolution skips unused registries, revalidates cached signatures, rotation, expiry and revocation', async (t) => {
  const { base, policy, catalog, root } = await fixture(t)
  const solo = {
    ...root,
    nodes: { sales: { use: 'atlas/contact-list@1.0.0' } },
    provides: {},
    exports: {},
  }
  const { lock } = await compose(catalog, solo)
  const p = await read(policy)
  p.sources.relay.location = 'unavailable'
  await write(policy, p)
  const cache = resolve(base, 'verified')
  const partial = await openCatalog(policy, lock, cache)
  assert.equal(partial.packages.size, 2)
  await cacheSelections(partial, lock, cache)
  p.sources.atlas.location = 'offline'
  p.sources.atlas.previousKeys = [p.sources.atlas.publicKey]
  p.sources.atlas.publicKey = (await keygen(resolve(base, 'rotate'))).publicKey
  await write(policy, p)
  await compose(await openCatalog(policy, lock, cache), solo, {}, lock)
  p.sources.atlas.revoked = [Object.values(lock.selections)[0].sha256]
  await write(policy, p)
  await assert.rejects(openCatalog(policy, lock, cache), /Revoked/)
  delete p.sources.atlas.revoked
  p.sources.atlas.previousKeys = []
  await write(policy, p)
  await assert.rejects(openCatalog(policy, lock, cache), /Untrusted/)
  p.sources.atlas.expires = '2000-01-01T00:00:00Z'
  await write(policy, p)
  await assert.rejects(openCatalog(policy, lock, cache), /Expired/)
})
test('new compatible releases require explicit upgrades in Hub and Studio', async (t) => {
  const base = await scratch(t)
  const { owner, close } = await launch(base)
  try {
    const { root } = await owner('workspace')
    await owner('apply', { review: (await owner('plan', { root })).review })
    const segment = await read('examples/packages/relay/segment-1.0.0.json')
    await publish(
      { ...segment, version: '1.1.0' },
      resolve(base, 'demo/registries/relay'),
      resolve(base, 'demo/keys/relay.key'),
    )
    const workspace = await owner('workspace')
    const catalog = Object.assign(workspace.packages.map((p) => p.manifest).reverse(), {
      pins: workspace.lock.selections,
    })
    assert.equal(lookup(catalog, root.nodes.audience.use).version, '1.0.0')
    root.title = 'Unrelated edit'
    const latest = await owner('plan', { root, upgrade: true })
    assert.equal(latest.upgrades[0].to, '1.1.0')
    const kept = await owner('plan', { root })
    assert.equal(kept.steps[1].version, '1.0.0')
    await owner('apply', { review: kept.review })
    assert.equal((await owner('status'))[1].version, '1.0.0')
  } finally {
    await close()
  }
})
test('behavioral contract rejects a schema-valid empty search and missing assertions', async (t) => {
  const { base, policy, root } = await fixture(t)
  const p = await read(policy)
  const probe = {
    ...root,
    nodes: { sales: { use: 'atlas/contact-list@1.0.0' } },
    provides: {},
    exports: {},
  }
  const expected = (await read('examples/packages/atlas/contact-list-1.0.0.json')).inputs.properties
    .records.default
  const action = { id: 'sales', port: 'contacts', action: 'search', input: { query: 'Robin' } }
  const run = (dir, check) =>
    verify({ root: probe, policy, cases: [check], directory: resolve(base, dir) })
  await assert.rejects(run('missing', action), /expected result/)
  await run('working', { ...action, expected, repeat: true })
  const source = await readFile(resolve(base, 'directory.mjs'), 'utf8')
  const broken = source.replace('return { output: contacts.filter', 'return { output: [].filter')
  await writeFile(resolve(base, 'directory.mjs'), broken)
  p.providers['atlas/directory'].sha256 = sha(broken)
  await write(policy, p)
  await assert.rejects(run('broken', { ...action, expected }), /Unexpected result/)
})
