import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { read, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { scratch } from './support.js'
import { launch } from './team.js'

const blocked = /Resolve or reject outstanding deliveries on changing workflow routes before transfer/
const replacement = { use: 'atlas/sqlite-crm@1.2.0', transfer: 'contacts' }

async function trial(t) {
  let team
  t.after(() => team?.close())
  const base = await scratch(t)
  team = await launch(base, {
    dualControl: true,
    routes: { 'export.file.exported->inbox.queue.open': 'review' },
  })
  const { owner, planner } = team
  const project = resolve(base, 'control/project-sales')
  const policyFile = resolve(base, 'demo/policy.json')
  const policy = await read(policyFile)
  const source = policy.providers['atlas/directory']
  source.migrate = ['atlas/contacts@1.0.0']
  policy.providers['atlas/replacement'] = { ...source }
  await write(policyFile, policy)
  const crm = await read('examples/packages/atlas/sqlite-crm-1.1.0.json')
  await publish(
    { ...crm, version: '1.2.0', provider: 'atlas/replacement' },
    resolve(base, 'demo/registries/atlas'),
    resolve(base, 'demo/keys/atlas.key'),
  )

  const root = await read('examples/follow-up.json')
  root.nodes.sales = { use: 'atlas/sqlite-crm@1.1.0' }
  root.nodes.archive = { use: 'atlas/sqlite-crm@1.1.0' }
  const propose = (root) => planner('plan', { root, propose: true })
  const apply = ({ review }) => owner('apply', { review })
  await apply(await propose(root))
  const next = structuredClone(root)
  next.nodes.sales = replacement
  return { owner, project, propose, apply, root, next }
}

test('a transfer checks every unfinished delivery even if its rule is removed or renamed', async (t) => {
  const { owner, project, propose, next } = await trial(t)
  const [job] = await owner('deliveries')
  assert.equal(job.status, 'waiting')
  await assert.rejects(propose(next), blocked)
  await assert.rejects(propose({ ...next, workflows: {} }), blocked)
  await assert.rejects(propose({ ...next, workflows: { renamed: next.workflows.followup } }), blocked)
  await owner('decide', { id: job.id, decision: 'approve' })
  await assert.rejects(propose(next), blocked)
  const db = new DatabaseSync(resolve(project, 'events.sqlite'))
  try {
    // Simulate each persisted state seen after an interrupted or deferred dispatch.
    for (const status of ['running', 'checking', 'failed']) {
      db.prepare('UPDATE jobs SET status=? WHERE id=?').run(status, job.id)
      await assert.rejects(propose(next), blocked)
    }
  } finally {
    db.close()
  }
  assert.deepEqual(await owner('proposals'), [])
  assert.equal((await owner('deliveries'))[0].obsolete, false)
  await owner('decide', { id: job.id, decision: 'retry' })
  assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
  assert.ok((await propose(next)).changes.some((c) => c.operation === 'transfer'))
})

test('a delivery queued after the proposal blocks apply without pausing or retiring its route', async (t) => {
  const { owner, project, propose, apply, next } = await trial(t)
  const [original] = await owner('deliveries')
  await owner('decide', { id: original.id, decision: 'reject' })
  const proposal = await propose(next)
  const state = resolve(project, 'state.json')
  const before = await read(state)
  const file = before.resources.find((r) => r.id === 'export')
  await writeFile(resolve(project, 'resources', file.key, 'contacts.csv'), 'drift')
  await owner('reconcile', {})
  assert.deepEqual(await read(state), before)
  const [created] = await owner('deliveries')
  assert.notEqual(created.id, original.id)
  await assert.rejects(apply(proposal), blocked)
  const { revisions, paused } = await owner('history')
  assert.equal(revisions.length, 1)
  assert.ok(!paused)
  assert.deepEqual(await read(state), before)
  assert.equal((await owner('deliveries'))[0].obsolete, false)
  await owner('decide', { id: created.id, decision: 'reject' })
  assert.equal((await apply(proposal)).revision, 2)
})

test('unrelated transfers preserve approvals and obsolete deliveries do not block later transfers', async (t) => {
  const { owner, propose, apply, root } = await trial(t)
  const [prior] = await owner('deliveries')
  // A normal deployment can still retire the old route and emit a fresh request.
  root.nodes.audience.inputs.limit = 1
  await apply(await propose(root))
  const [current, obsolete] = await owner('deliveries')
  assert.equal(obsolete.id, prior.id)
  assert.equal(obsolete.obsolete, true)
  await owner('decide', { id: current.id, decision: 'approve' })
  root.nodes.archive = replacement
  await apply(await propose(root))
  assert.deepEqual(await owner('dispatch', {}), [{ id: current.id, status: 'done' }])
  root.nodes.sales = replacement
  assert.equal((await apply(await propose(root))).revision, 4)
  await assert.rejects(owner('decide', { id: prior.id, decision: 'approve' }), /obsolete/)
})
