import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fixture, scratch } from './support.js'
import { launch } from './team.js'
import { recommend } from '../core/recommend.js'
import { compose } from '../core/compose.js'
import { read, write } from '../core/io.js'
import { validatePolicy } from '../core/schema.js'
import { publish, openCatalog } from '../core/registry.js'

const requirements = await read(resolve('examples/requirements.json'))
const basic = {
  apiVersion: 'orgkit/requirements-v1',
  title: 'Small team',
  needs: { customers: 'atlas/contacts@^1.0.0' },
}
test('requirements produce ranked, executable, locked alternatives through the public CLI', async (t) => {
  const { catalog, base, policy, engine } = await fixture(t)
  const { solutions, valid, truncated } = await recommend(catalog, requirements)
  assert.ok(valid > 1 && !truncated)
  const winner = solutions[0]
  assert.deepEqual(winner.preferred, requirements.prefer)
  assert.equal(winner.resources.length, 3)
  assert.equal(Object.keys(winner.root.nodes).length, 2)
  assert.equal(winner.root.nodes.n2.bindings.source, 'n1.contacts')
  assert.ok(solutions.some((s) => s.resources[0].version === '1.0.0'))
  assert.deepEqual(await engine.status(), [])
  const cli = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          [resolve('bin/orgkit.js'), ...args, '--policy', policy],
          { cwd: base, windowsHide: true },
        )
      ).stdout,
    )
  const reply = await cli('recommend', resolve('examples/requirements.json'), '--save', 'selection')
  assert.deepEqual(reply.solutions, solutions)
  assert.deepEqual(await read(resolve(base, 'selection/selection.lock.json')), winner.lock)
  const result = await cli(
    'apply',
    'selection/blueprint.json',
    '--locked',
    'selection/selection.lock.json',
  )
  assert.equal(result.outputs.drafts.length, 5)
  assert.equal(result.outputs.table.rows, 5)
  await assert.rejects(
    cli('recommend', resolve('examples/requirements.json'), '--save', 'selection'),
    /EEXIST/,
  )
  assert.equal((await cli('destroy', '--yes')).length, 3)
  await write(resolve(base, 'unavailable.json'), { ...requirements, maxResources: 1 })
  await assert.rejects(
    cli('recommend', 'unavailable.json', '--save', 'missing'),
    (e) => e.code === 2 && JSON.parse(e.stdout).valid === 0,
  )
})
test('named outputs distinguish implementations of one contract and still require permission', async (t) => {
  const { catalog, engine } = await fixture(t)
  const db = { package: 'atlas/sqlite-crm', port: 'contacts' }
  const list = { package: 'atlas/contact-list', port: 'contacts' }
  const query = {
    ...basic,
    needs: { archive: 'atlas/contacts@^1.0.0', directory: 'atlas/contacts@1.0.0' },
    outputSources: { archive: list, directory: db },
  }
  const report = await recommend(catalog, query)
  assert.ok(report.valid >= 2)
  assert.equal(report.truncated, false)
  for (const { root, lock } of report.solutions) {
    assert.deepEqual(root.exports, { archive: 'n1.contacts', directory: 'n2.contacts' })
    assert.equal(root.nodes.n1.use, 'atlas/contact-list@1.0.0')
    assert.ok(root.nodes.n2.use.startsWith('atlas/sqlite-crm@'))
    await compose(catalog, root, {}, lock)
  }
  const denied = await recommend(catalog, { ...query, exclude: [db.package] })
  assert.equal(denied.valid, 0)
  assert.match(denied.diagnostics.join(' '), /atlas\/sqlite-crm#contacts/)
  assert.equal((await recommend(catalog, { ...query, maxResources: 1 })).valid, 0)
  assert.equal(
    (await recommend(catalog, { ...query, outputSources: { archive: { ...db, port: 'missing' } } }))
      .valid,
    0,
  )
  assert.equal(
    (await recommend(catalog, { ...query, needs: { ...query.needs, archive: 'relay/table@1.0.0' } }))
      .valid,
    0,
  )
  await assert.rejects(
    recommend(catalog, { ...query, outputSources: { unknown: db } }),
    /Unknown output/,
  )
  const reuse = await recommend(catalog, { ...query, outputSources: { archive: list, directory: list } })
  assert.deepEqual(reuse.solutions[0].root.exports, { archive: 'n1.contacts', directory: 'n1.contacts' })
  assert.deepEqual(await engine.status(), [])
  const result = await engine.apply(
    await compose(catalog, report.solutions[0].root, {}, report.solutions[0].lock),
  )
  assert.equal(result.resources.length, 2)
  assert.deepEqual(Object.keys(result.outputs).sort(), ['archive', 'directory'])
})
test('targeted lookup skips unrelated offers in a large in-memory catalog', async (t) => {
  const { catalog } = await fixture(t)
  const item = catalog.packages.get('atlas/contact-list@1.0.0')
  // Synthetic offers only measure search. They have no approval and must never be selected.
  for (let i = 0; i < 3000; i++) {
    const name = 'addons/item-' + i
    catalog.packages.set(name + '@1.0.0', { ...item, manifest: { ...item.manifest, name } })
  }
  const result = await recommend(catalog, {
    ...basic,
    outputSources: { customers: { package: 'atlas/contact-list', port: 'contacts' } },
  })
  assert.equal(result.truncated, false)
  assert.equal(result.checked, 1)
  assert.equal(result.solutions[0].root.nodes.n1.use, 'atlas/contact-list@1.0.0')
})
test('hard constraints reach nested providers, forbid workflows and reject weak or stale evidence', async (t) => {
  const { catalog } = await fixture(t)
  const deny = async (constraints) => {
    const report = await recommend(catalog, { ...basic, ...constraints })
    assert.equal(report.valid, 0)
    assert.equal(report.solutions.length, 0)
    assert.ok(report.diagnostics.length)
    return report.diagnostics
  }
  await deny({ allowedExecution: ['wasm'] })
  await deny({ allowedPublishers: ['north'] })
  await deny({ exclude: ['atlas/contact-list', 'atlas/sqlite-crm'] })
  const request = { ...basic, prefer: ['north/sales-hub'] }
  const choice = (await recommend(catalog, request)).solutions[0]
  assert.equal(choice.root.nodes.n1.use, 'north/sales-hub@1.0.0')
  const [leaf] = choice.resources
  assert.equal(leaf.package, 'atlas/sqlite-crm')
  const requiredTraits = ['self-hosted', 'open-source']
  const claim = catalog.packages.get('atlas/sqlite-crm@' + leaf.version).manifest
  claim.metadata = { traits: requiredTraits }
  assert.match((await deny({ requiredTraits })).join(' '), /operator evidence/)
  catalog.policy.traits = { [leaf.release]: { pin: '0'.repeat(64), labels: requiredTraits } }
  await deny({ requiredTraits })
  catalog.policy.traits[leaf.release].pin = leaf.pin
  validatePolicy(catalog.policy)
  const allowed = await recommend(catalog, { ...request, requiredTraits })
  assert.ok(allowed.valid > 0)
  assert.ok(
    allowed.solutions.every((s) =>
      s.resources.every((e) => e.release === leaf.release && e.pin === leaf.pin),
    ),
  )
  const grant = catalog.policy.providers['atlas/directory']
  grant.releases = []
  await deny({ requiredTraits })
  delete grant.releases
  const preferences = await recommend(catalog, {
    ...basic,
    exclude: ['atlas/sqlite-crm'],
    prefer: ['atlas/sqlite-crm'],
  })
  assert.deepEqual(preferences.solutions[0].unmetPreferences, ['atlas/sqlite-crm'])
  assert.equal(preferences.solutions[0].resources[0].package, 'atlas/contact-list')
  await deny({ needs: { empty: 'absent/new@1.0.0' } })
  await deny({ ...requirements, maxResources: 2 })
  await assert.rejects(recommend(catalog, { ...basic, grant: true }))
  await assert.rejects(recommend(catalog, { ...basic, needs: {} }), /one to ten/)
  await assert.rejects(recommend(catalog, { ...basic, needs: { x: 'atlas/contacts@latest' } }))
})
test('solver backtracks around invalid defaults and denied transitive dependencies without running providers', async (t) => {
  const { base, policy, catalog, engine } = await fixture(t)
  const source = catalog.packages.get('atlas/contact-list@1.0.0').manifest
  const changed = structuredClone(source)
  changed.version = '1.1.0'
  delete changed.inputs.properties.records.default
  const store = resolve(base, catalog.policy.sources.atlas.location)
  const key = resolve(base, 'keys/atlas.key')
  await publish(changed, store, key)
  const updated = await openCatalog(policy)
  const query = { ...basic, exclude: ['north/sales-hub', 'atlas/sqlite-crm', 'relay/segment'] }
  const fallback = await recommend(updated, query)
  assert.equal(fallback.solutions[0].resources[0].version, '1.0.0')
  const input = { records: source.inputs.properties.records.default }
  const chosen = await recommend(updated, { ...query, inputs: { 'atlas/contact-list': input } })
  assert.equal(chosen.solutions[0].resources[0].version, '1.1.0')
  assert.deepEqual(chosen.solutions[0].root.nodes.n1.inputs, input)
  for (const s of chosen.solutions) await compose(updated, s.root, {}, s.lock)
  const nested = await recommend(updated, { ...requirements, exclude: ['relay/export'] })
  assert.equal(nested.valid, 0)
  assert.deepEqual(await engine.status(), [])
})
test('Hub records advice without queuing an approval, changing deployed state or bypassing review', async (t) => {
  const team = await launch(await scratch(t), { dualControl: true })
  try {
    const reply = await team.agent('recommend', requirements)
    const selection = reply.solutions[0]
    assert.ok(selection.root.nodes)
    assert.equal(selection.review, undefined)
    assert.deepEqual(await team.owner('proposals'), [])
    assert.deepEqual(await team.owner('status'), [])
    assert.equal((await team.owner('history')).revisions.length, 0)
    await assert.rejects(team.agent('apply', { review: selection.lock.root }), /permission/)
    const plan = await team.agent('plan', { root: selection.root, lock: selection.lock, propose: true })
    assert.ok(plan.expires)
    assert.equal((await team.owner('proposals'))[0].actor, 'agent')
    assert.ok(
      (await team.owner('audit')).items.some(
        (e) => e.operation === 'recommend' && e.actor === 'agent' && e.outcome === 'succeeded',
      ),
    )
  } finally {
    await team.close()
  }
})

test('a recommended workflow needs both explicit opt-in and project-specific route authority', async (t) => {
  const dir = await scratch(t)
  const team = await launch(dir, { dualControl: true })
  try {
    const root = await read(resolve('examples/follow-up.json'))
    root.name = 'north/follow-up'
    await publish(root, resolve(dir, 'demo/registries/north'), resolve(dir, 'demo/keys/north.key'))
    const policy = resolve(dir, 'demo/policy.json')
    const catalog = await openCatalog(policy)
    const request = { ...basic, needs: { file: root.provides.file }, prefer: [root.name] }
    const contains = (r) => r.solutions.some((s) => s.preferred.includes(root.name))
    assert.equal(contains(await recommend(catalog, request)), false)
    request.allowWorkflows = true
    assert.ok(contains(await recommend(catalog, request)))
    assert.equal(contains(await team.owner('recommend', request)), false)
    request.outputSources = { file: { package: root.name, port: 'file' } }
    assert.ok((await recommend(catalog, request)).valid)
    assert.equal((await team.owner('recommend', request)).valid, 0)
  } finally {
    await team.close()
  }
})
