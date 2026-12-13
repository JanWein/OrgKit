import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile, rm, appendFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { fixture } from './support.js'
import { compose } from '../core/compose.js'
import { examples } from '../core/setup.js'
import { read, sha } from '../core/io.js'
import { publish, openCatalog } from '../core/registry.js'
import { validateManifest } from '../core/schema.js'

test('SQLite → segment → drafts and CSV, health, controlled actions, drift repair and teardown', async (t) => {
  const { root, catalog, engine } = await fixture(t)
  const plan = await compose(catalog, root)
  const preview = await engine.plan(plan)
  assert.deepEqual(
    preview.steps.map((s) => s.id),
    ['sales/crm', 'audience', 'export', 'welcome'],
  )
  assert(preview.changes.every((c) => c.operation === 'create'))
  const first = await engine.apply(plan, { review: preview.review })
  assert.equal(first.outputs.drafts.length, 3)
  assert.match(first.outputs.drafts[0].body, /Emilia Chen/)
  const csv = resolve(first.resources[2].directory, 'contacts.csv')
  assert.equal((await readFile(csv, 'utf8')).trim().split('\r\n').length, 4)
  assert((await engine.status()).every((r) => r.healthy))
  await assert.rejects(engine.apply(plan, { review: preview.review }), /Review the plan again/)
  assert((await engine.plan(plan)).changes.every((c) => c.operation === 'check'))
  assert.deepEqual((await engine.apply(plan)).outputs, first.outputs)
  await rm(csv)
  assert.equal((await engine.status()).find((r) => r.id === 'export').healthy, false)
  root.nodes.audience.inputs.stage = 'Lead'
  const updated = await compose(catalog, root)
  assert.deepEqual(
    (await engine.plan(updated)).changes.map((c) => c.operation),
    ['check', 'update', 'update', 'update'],
  )
  assert.equal((await engine.apply(updated)).outputs.file.rows, 2)
  assert.match(await readFile(csv, 'utf8'), /Sam Rivera/)
  assert.deepEqual(await engine.invoke('export', 'file', 'summary', {}), {
    file: 'contacts.csv',
    rows: 2,
  })
  assert.equal(
    (await engine.invoke('sales/crm', 'contacts', 'search', { query: 'EMILIA' }))[0].id,
    'c01',
  )
  assert.deepEqual(
    (await engine.actions()).map((a) => a.id + '.' + a.action),
    ['sales/crm.search', 'sales.search', 'audience.search', 'export.summary'],
  )
  await assert.rejects(engine.invoke('sales/crm', 'contacts', 'search', {}), /Action input/)
  catalog.policy.providers['atlas/directory'].actions = []
  assert(!(await engine.actions()).some((a) => a.id === 'sales/crm'))
  await assert.rejects(engine.invoke('sales/crm', 'contacts', 'search', { query: 'x' }), /denied/)
  assert.deepEqual(await engine.destroy(), ['welcome', 'export', 'audience', 'sales/crm'])
  assert.deepEqual(await engine.destroy(), [])
  await assert.rejects(readFile(csv), { code: 'ENOENT' })
})

test('interchangeable contact implementations, nested imports and exports, explicit pruning', async (t) => {
  const { catalog, engine } = await fixture(t)
  const root = await read(resolve(examples, 'enterprise.json'))
  const plan = await compose(catalog, root)
  const result = await engine.apply(plan)
  assert.equal(result.outputs.file.rows, 3)
  assert.equal(plan.outputs.drafts.id, 'outreach/welcome')
  assert.equal(plan.steps[1].bindings.source.id, 'sales/crm')
  root.nodes.sales = { use: 'atlas/contact-list@^1.0.0' }
  const other = await compose(catalog, root)
  await assert.rejects(engine.apply(other), /--prune/)
  const grant = catalog.policy.providers['atlas/directory']
  grant.packages = ['atlas/contact-list']
  await assert.rejects(engine.apply(other, { prune: true }), /Provider denied/)
  assert.deepEqual(
    (await engine.status()).map((r) => r.id),
    plan.steps.map((s) => s.id),
  )
  grant.packages.push('atlas/sqlite-crm')
  assert.equal((await engine.apply(other, { prune: true })).outputs.drafts[0].to, 'robin@example.org')
  assert.deepEqual(
    (await engine.status()).map((r) => r.id),
    ['sales', 'outreach/export', 'outreach/welcome'],
  )
})

test('root parameters and the published specification example work without custom code', async (t) => {
  const { catalog, engine } = await fixture(t)
  const spec = await readFile(resolve('docs/spec.md'), 'utf8')
  const section = spec.split('## Component and blueprint')[1]
  const root = JSON.parse(section.split('```json')[1].split('```')[0])
  const plan = await compose(catalog, root)
  assert.equal(plan.steps[0].inputs.region, 'Europe')
  const changed = await compose(catalog, root, { region: 'Americas' })
  assert.deepEqual(
    (await engine.apply(changed)).outputs.customers.map((c) => c.id),
    ['c03'],
  )
  await assert.rejects(compose(catalog, root, { region: 'Americas' }, plan.lock), /differ from lock/)
  await assert.rejects(compose(catalog, root, { region: 'Oceania' }), /inputs/)
})

test('wrong provider action results and inconsistent resource identities fail closed', async (t) => {
  const { catalog, engine, root, state } = await fixture(t)
  const installed = await engine.apply(await compose(catalog, root))
  const dataFile = resolve(installed.resources[2].directory, 'result.json')
  await writeFile(dataFile, JSON.stringify({ outputs: { file: { file: 'contacts.csv', rows: 'bad' } } }))
  await assert.rejects(engine.invoke('export', 'file', 'summary', {}), /Action output/)
  const journal = resolve(state, 'state.json')
  const snapshot = await read(journal)
  snapshot.resources[0].key = 'unrelated'
  await writeFile(journal, JSON.stringify(snapshot))
  await assert.rejects(engine.destroy(), /resource identity/)
})

test('upgrade performs a real SQLite migration and preserves existing contact edits', async (t) => {
  const { catalog, engine } = await fixture(t)
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'test/migration',
    kind: 'Blueprint',
    title: 'Migration',
    version: '1.0.0',
    nodes: { sales: { use: 'atlas/sqlite-crm@1.0.0' } },
  }
  const installed = await engine.apply(await compose(catalog, root))
  const file = resolve(installed.resources[0].directory, 'crm.sqlite')
  const db = new DatabaseSync(file)
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 1)
    db.exec("UPDATE contacts SET name='Stored Name' WHERE id='c01'")
  } finally {
    db.close()
  }
  root.nodes.sales.use = 'atlas/sqlite-crm@^1.0.0'
  await engine.apply(await compose(catalog, root))
  const after = new DatabaseSync(file)
  try {
    assert.equal(after.prepare('PRAGMA user_version').get().user_version, 2)
    assert.equal(after.prepare("SELECT name FROM contacts WHERE id='c01'").get().name, 'Stored Name')
  } finally {
    after.close()
  }
})

test('failure leaves recoverable pending state, validates outputs and blocks simultaneous operations', async (t) => {
  const { catalog, engine, root, state } = await fixture(t)
  const file = resolve(catalog.base, 'directory.mjs')
  const contents = await readFile(file)
  const broken = 'console.log(JSON.stringify({ok:true,outputs:{contacts:"wrong"}}))'
  await writeFile(file, broken)
  const provider = catalog.policy.providers['atlas/directory']
  provider.sha256 = sha(broken)
  await assert.rejects(engine.apply(await compose(catalog, root)), /contacts.*array/)
  assert.equal((await read(resolve(state, 'state.json'))).resources[0].phase, 'pending')
  await writeFile(file, contents)
  provider.sha256 = sha(contents)
  const plan = await compose(catalog, root)
  const runs = await Promise.allSettled([engine.apply(plan), engine.apply(plan)])
  assert.equal(runs.filter((r) => r.status === 'fulfilled').length, 1)
  assert.match(runs.find((r) => r.status === 'rejected').reason.message, /Busy/)
  assert((await engine.status()).every((r) => r.healthy))
})

test('bad configuration, connections, version ranges, cycles and exports stop at planning', async (t) => {
  const { catalog, root } = await fixture(t)
  for (const [change, reason] of [
    [(r) => (r.nodes.audience.inputs.limit = 0), /inputs/],
    [(r) => (r.nodes.audience.inputs.typo = 1), /additional/],
    [(r) => delete r.nodes.audience.bindings.source, /missing binding/],
    [(r) => (r.nodes.audience.bindings.source = 'missing.contacts'), /unknown node/],
    [(r) => (r.nodes.audience.bindings.source = 'sales.missing'), /unknown port/],
    [(r) => (r.nodes.audience.bindings.source = 'welcome.drafts'), /dependency cycle/],
    [(r) => (r.nodes.welcome.bindings.source = 'export.file'), /requires atlas\/contacts/],
    [(r) => (r.nodes.sales.use = 'north/sales-hub@^2.0.0'), /No compatible release/],
    [(r) => (r.nodes.sales.use = 'atlas/contacts@1.0.0'), /cannot be instantiated/],
    [(r) => (r.nodes.sales.inputs = { region: { $input: 'missing' } }), /parent input/],
    [(r) => (r.exports.drafts = 'export.file'), /exports drafts/],
    [(r) => delete r.exports.drafts, /exports must match/],
    [(r) => (r.version = 'latest'), /version/],
    [(r) => (r.nodes.sales.unexpected = true), /additional/],
  ]) {
    const changed = structuredClone(root)
    change(changed)
    await assert.rejects(compose(catalog, changed), reason)
  }
  const cap = structuredClone(catalog.packages.get('atlas/contacts@1.0.0').manifest)
  cap.schema.items.properties.email.pattern = '.*'
  assert.throws(() => validateManifest(cap), /additional properties/)
})

test('package recursion fails even when each individual graph is acyclic', async (t) => {
  const { policy, base, root } = await fixture(t)
  const recursive = {
    ...root,
    name: 'north/recursive',
    nodes: { nested: { use: 'north/recursive@1.0.0' } },
    provides: {},
    exports: {},
  }
  await publish(recursive, resolve(base, 'registries/north'), resolve(base, 'keys/north.key'))
  await assert.rejects(compose(await openCatalog(policy), recursive), /Recursive package cycle/)
})

test('ungranted package and changed executable are rejected before execution', async (t) => {
  const { catalog, root, base, engine } = await fixture(t)
  const plan = await compose(catalog, root)
  catalog.policy.providers['relay/workflows'].packages = ['relay/segment']
  await assert.rejects(compose(catalog, root), /denied/)
  await appendFile(resolve(base, 'directory.mjs'), '\n// modified')
  await assert.rejects(compose(catalog, root), /digest mismatch/)
  await assert.rejects(engine.apply(plan), /digest mismatch/)
})
