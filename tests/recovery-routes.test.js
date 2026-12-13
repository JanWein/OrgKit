import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { digest, read, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { checkTransferRoutes } from '../core/workflows.js'
import { scratch } from './support.js'
import { launch } from './team.js'

async function trial(t) {
  let team, server
  const stop = async () => {
    if (server?.listening) await new Promise((done) => server.close(done))
  }
  t.after(async () => {
    await stop()
    await team?.close()
  })
  const base = await scratch(t)
  team = await launch(base, {
    dualControl: true,
    routes: { 'export.file.exported->inbox.queue.open': 'review' },
  })
  server = team.server
  const as = (actor) => (route, body) =>
    client('http://127.0.0.1:' + server.address().port, 'sales', team.keys[actor])(route, body)
  const owner = as('owner')
  const propose = (data) => as('planner')('plan', { ...data, propose: true })
  const apply = ({ review }) => owner('apply', { review })
  const state = resolve(base, 'control/project-sales')
  const resources = async () => (await read(resolve(state, 'state.json'))).resources
  async function drift() {
    const file = (await resources()).find((r) => r.id === 'export')
    await writeFile(resolve(state, 'resources', file.key, 'contacts.csv'), 'drift')
  }
  async function interrupt(proposal, phase = 'revision') {
    // Fail either inside route activation or after all provider writes and event commits.
    const [path, trigger] =
      phase === 'activation'
        ? [resolve(state, 'events.sqlite'), 'BEFORE DELETE ON workflow_routes']
        : [resolve(base, 'control/control.sqlite'), 'BEFORE INSERT ON revisions WHEN NEW.n=2']
    const db = new DatabaseSync(path)
    try {
      db.exec(`CREATE TRIGGER interrupt ${trigger} BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
      try {
        await assert.rejects(apply(proposal), /HTTP 400/)
      } finally {
        db.exec('DROP TRIGGER interrupt')
      }
    } finally {
      db.close()
    }
    const { paused, revisions, recovery } = await owner('history')
    assert.ok(paused)
    assert.equal(revisions.length, 1)
    return recovery
  }
  async function restart() {
    await stop()
    server = await hub(team.file)
  }
  return { base, owner, propose, apply, drift, resources, interrupt, restart }
}

test('new transfer jobs keep their route through restart and a second failed revision save', async (t) => {
  const { base, owner, propose, apply, drift, resources, interrupt, restart } = await trial(t)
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
  const { followup } = root.workflows
  delete root.workflows
  await apply(await propose({ root }))
  assert.deepEqual(await owner('deliveries'), [])
  await drift()
  root.nodes.sales = { use: 'atlas/sqlite-crm@1.2.0', transfer: 'contacts' }
  root.workflows = { imported: followup }
  const first = await interrupt(await propose({ root }))
  const copied = await resources()
  assert.ok(copied.every((r) => r.phase === 'ready'))
  assert.equal(copied.find((r) => r.id === 'sales').provider, 'atlas/replacement')
  const [job] = await owner('deliveries')
  assert.equal(job.name, 'imported')
  assert.equal(job.status, 'waiting')
  const removeRoute = () => propose({ root: { ...root, workflows: {} } })
  const blocked = /Resolve or reject outstanding deliveries on changing workflow routes before recovery/
  await assert.rejects(removeRoute(), blocked)
  assert.equal(job.obsolete, false)
  assert.equal(first.transfers, 1)
  assert.equal(first.revision, 1)
  assert.equal(first.operation, 'apply')
  await restart()
  assert.deepEqual((await owner('history')).recovery, first)
  assert.equal((await owner('deliverypage', {})).items[0].obsolete, false)
  await assert.rejects(owner('decide', { id: job.id, decision: 'approve' }), /No active/)
  await assert.rejects(removeRoute(), blocked)

  // The target has already replaced the source. A fresh preview sees only checks.
  const stale = await propose({ recovery: first.id })
  assert.ok(stale.changes.every((c) => c.operation === 'check'))
  assert.equal(stale.originalTransfers.length, 1)
  assert.equal(stale.originalTransfers[0].id, 'sales')
  const second = await interrupt(await propose({ recovery: first.id }))
  assert.deepEqual(await resources(), copied)
  assert.notEqual(second.id, first.id)
  assert.equal(second.transfers, 1)
  await assert.rejects(apply(stale), /Recovery changed/)
  await assert.rejects(propose({ recovery: first.id }), /Unknown or stale recovery/)
  await assert.rejects(removeRoute(), blocked)
  const result = await apply(await propose({ recovery: second.id }))
  assert.equal(result.revision, 2)
  assert.ok(!(await owner('history')).recovery)
  assert.deepEqual(
    (await owner('deliveries')).map((j) => j.id),
    [job.id],
  )
  await owner('decide', { id: job.id, decision: 'approve' })
  assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
})

test('a proposal reviewed before an interruption cannot retire work under identical resource state', async (t) => {
  const { owner, propose, apply, drift, resources, interrupt } = await trial(t)
  const root = await read('examples/follow-up.json')
  await apply(await propose({ root }))
  const [old] = await owner('deliveries')
  await owner('decide', { id: old.id, decision: 'reject' })
  const stale = await propose({ root })
  const before = await resources()
  await drift()
  root.workflows = { renamed: root.workflows.followup }
  const recovery = await interrupt(await propose({ root }))
  assert.deepEqual(await resources(), before)
  const [job] = await owner('deliveries')
  assert.equal(job.name, 'renamed')
  assert.equal(recovery.transfers, 0)
  await assert.rejects(apply(stale), /Recovery changed/)
  const removeRoute = () => propose({ root: { ...root, workflows: {} } })
  await assert.rejects(removeRoute(), /Resolve or reject outstanding deliveries .* before recovery/)
  assert.deepEqual((await owner('history')).recovery, recovery)
  // Explicit rejection while paused permits an intentional change of design.
  await owner('decide', { id: job.id, decision: 'reject' })
  const replacement = await removeRoute()
  assert.equal(replacement.resuming, false)
  assert.equal((await apply(replacement)).revision, 2)
  assert.ok((await owner('deliveries')).every((j) => j.status === 'rejected'))
})

test('a failed activation keeps the original route when the interrupted plan has no rules', async (t) => {
  const { owner, propose, apply, interrupt } = await trial(t)
  const root = await read('examples/follow-up.json')
  await apply(await propose({ root }))
  const [job] = await owner('deliveries')
  delete root.workflows
  const proposal = await propose({ root })
  const recovery = await interrupt(proposal, 'activation')
  assert.equal((await owner('deliveries'))[0].obsolete, false)
  const resume = () => propose({ recovery: recovery.id })
  await assert.rejects(resume(), /Resolve or reject outstanding deliveries .* before recovery/)
  await owner('decide', { id: job.id, decision: 'reject' })
  assert.equal((await apply(await resume())).revision, 2)
})

async function legacyPause(t, { unbound = false } = {}) {
  const { base, owner, propose, apply, drift, interrupt, restart } = await trial(t)
  const root = await read('examples/follow-up.json')
  const { workflows } = root
  delete root.workflows
  await apply(await propose({ root }))
  await drift()
  root.workflows = workflows
  const next = await propose({ root })
  await interrupt(next)
  // An older Hub left the project paused with no copy of its intended revision.
  const db = new DatabaseSync(resolve(base, 'control/control.sqlite'))
  try {
    db.exec("DELETE FROM interrupted WHERE project='sales'")
  } finally {
    db.close()
  }
  if (unbound) {
    const events = new DatabaseSync(resolve(base, 'control/project-sales/events.sqlite'))
    try {
      events.exec('DROP TABLE workflow_routes')
      events.prepare('UPDATE jobs SET signature=?').run(digest(next.workflows[0]))
    } finally {
      events.close()
    }
  }
  await restart()
  const history = await owner('history')
  assert.ok(history.paused)
  assert.equal(history.recovery, undefined)
  const [job] = await owner('deliveries')
  assert.equal(job.status, 'waiting')
  return { owner, propose, apply, root, job }
}

test('a legacy pause protects a new route absent from the last revision and permits the same binding', async (t) => {
  const { owner, propose, apply, root, job } = await legacyPause(t)
  const changed = structuredClone(root)
  changed.nodes.audience.inputs.limit = 1
  await assert.rejects(propose({ root: changed }), /outstanding deliveries .* before recovery/)
  await assert.rejects(propose({ root: { ...root, workflows: {} } }), /outstanding deliveries/)
  assert.equal((await apply(await propose({ root }))).revision, 2)
  const [restored] = await owner('deliveries')
  assert.equal(restored.id, job.id)
  assert.equal(restored.obsolete, false)
})

test('a legacy pause without any route records requires an explicit decision on unbound jobs', async (t) => {
  const { owner, propose, apply, root, job } = await legacyPause(t, { unbound: true })
  await assert.rejects(propose({ root }), /outstanding deliveries .* before recovery/)
  await owner('decide', { id: job.id, decision: 'reject' })
  assert.equal((await apply(await propose({ root }))).revision, 2)
})

test('checking an empty legacy project creates no deployment or queue', async (t) => {
  const base = await scratch(t)
  const dir = resolve(base, 'no-deployment')
  checkTransferRoutes(dir, [], new Map(), null)
  checkTransferRoutes(base, [], new Map(), null)
  assert.ok(!existsSync(dir))
  assert.ok(!existsSync(resolve(base, 'events.sqlite')))
})
