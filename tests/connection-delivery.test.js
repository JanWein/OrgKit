import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { routeBindings } from '../core/delivery.js'
import { read, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { scratch } from './support.js'
import { launch } from './team.js'

test('delivery approvals follow the selected connection behind a transitive workflow dependency', async (t) => {
  let team
  t.after(() => team?.close())
  const base = await scratch(t)
  team = await launch(base, { routes: { 'export.file.exported->inbox.queue.open': 'review' } })
  const { owner } = team
  const policyFile = resolve(base, 'demo/policy.json')
  const policy = await read(policyFile)
  const source = 'sales/crm'
  const selected = resolve(base, 'selected.secret')
  const other = resolve(base, 'other.secret')
  await writeFile(selected, 'first-value')
  await writeFile(other, 'rotated-value')
  const connection = (file) => ({ package: 'atlas/sqlite-crm', secretFiles: { TOKEN: file } })
  const connections = { [source]: connection(selected) }
  policy.providers['atlas/directory'].connections = connections
  await write(policyFile, policy)

  // sales/crm -> audience -> export.file.exported -> inbox.queue.open
  // Distinct decisions on the same event let us inspect waiting and approved jobs.
  const root = await read('examples/follow-up.json')
  const rule = { ...root.workflows.followup, attempts: 1 }
  root.workflows = { independent: rule, approved: rule, waiting: rule }
  const deploy = ({ review }) => owner('apply', { review })
  const approve = (id) => owner('decide', { id, decision: 'approve' })
  const initial = await owner('plan', { root })
  const pin = initial.lock.connections[source]
  assert.match(pin, /^[a-f0-9]{64}$/)
  assert.equal(initial.steps.find((s) => s.id === source).connection, pin)
  assert.doesNotMatch(JSON.stringify(initial), /selected\.secret|first-value/)
  await deploy(initial)
  const jobs = await owner('deliveries')
  const id = (name) => jobs.find((job) => job.name === name).id
  await approve(id('independent'))

  // The same alias can rotate. An independent instance can use the same provider.
  await writeFile(selected, 'rotated-value')
  connections['archive/crm'] = connection(other)
  await write(policyFile, policy)
  const unchanged = await owner('plan', { root, lock: initial.lock })
  assert.deepEqual(unchanged.lock, initial.lock)
  await owner('reconcile', {})
  root.nodes.archive = { use: root.nodes.sales.use }
  const expanded = await owner('plan', { root })
  assert.equal(expanded.lock.connections[source], pin)
  assert.match(expanded.lock.connections['archive/crm'], /^[a-f0-9]{64}$/)
  assert.notEqual(expanded.lock.connections['archive/crm'], pin)
  await deploy(expanded)
  assert.ok((await owner('deliveries')).every((job) => !job.obsolete))
  assert.deepEqual(await owner('dispatch', {}), [{ id: id('independent'), status: 'done' }])
  await approve(id('approved'))

  // Both files contain the same value. Only the selected file reference changes.
  const before = routeBindings(expanded, await openCatalog(policyFile))
  connections[source] = connection(other)
  await write(policyFile, policy)
  const catalog = await openCatalog(policyFile)
  const changed = await compose(catalog, root)
  assert.match(changed.lock.connections[source], /^[a-f0-9]{64}$/)
  assert.notEqual(changed.lock.connections[source], pin)
  assert.equal(changed.lock.connections['archive/crm'], expanded.lock.connections['archive/crm'])
  assert.deepEqual(changed.workflows, expanded.workflows)
  const after = routeBindings(changed, catalog)
  assert.deepEqual([...after.keys()], [...before.keys()])
  for (const name of Object.keys(root.workflows)) assert.notEqual(after.get(name), before.get(name))

  await assert.rejects(owner('plan', { root }), /connection/i)
  await assert.rejects(owner('reconcile', {}), /lock|connection/i)
  await assert.rejects(approve(id('waiting')), /lock|connection/i)
  assert.deepEqual(await owner('dispatch', {}), [{ id: id('approved'), status: 'failed' }])
  const waiting = (await owner('deliveries')).find((job) => job.id === id('waiting'))
  assert.equal(waiting.status, 'waiting')
  assert.equal(waiting.approver, '')

  const state = resolve(base, 'control/project-sales')
  const inbox = (await read(resolve(state, 'state.json'))).resources.find((r) => r.id === 'inbox')
  const db = new DatabaseSync(resolve(state, 'resources', inbox.key, 'tasks.sqlite'), { readOnly: true })
  try {
    assert.deepEqual(
      db
        .prepare('SELECT id FROM tasks')
        .all()
        .map((r) => r.id),
      [id('independent')],
    )
  } finally {
    db.close()
  }
})
