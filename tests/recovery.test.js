import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { read, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { scratch } from './support.js'
import { launch } from './team.js'

const interrupted = /HTTP 400: Invalid request or unavailable resource/
const stale = /unknown|consumed|stale|changed|expired|recovery/i

async function project(t) {
  let team
  t.after(() => team?.close())
  const base = await scratch(t)
  async function start(options) {
    await team?.close()
    team = await launch(base, options)
    return team
  }
  // Only the simulated storage interruption reaches into SQLite. All observations use Hub APIs.
  function interrupt(table, enabled) {
    const file = table === 'events' ? 'project-sales/events.sqlite' : 'control.sqlite'
    const db = new DatabaseSync(resolve(base, 'control', file))
    try {
      db.exec(
        enabled
          ? 'CREATE TRIGGER blocked BEFORE INSERT ON ' +
              table +
              " BEGIN SELECT RAISE(ABORT,'interruption'); END"
          : 'DROP TRIGGER blocked',
      )
    } finally {
      db.close()
    }
  }
  return { base, start, interrupt, policy: resolve(base, 'demo/policy.json') }
}

async function pending(api, revision, transfers, operation = 'apply') {
  const history = await api('history')
  assert.ok(history.paused)
  assert.equal(history.revisions.length, revision)
  assert.doesNotMatch(JSON.stringify(history), /"body"|"snapshot"|"inputs"|private-marker/)
  const { id, at } = history.recovery
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(new Date(at).toISOString(), at)
  assert.deepEqual(history.recovery, { id, at, revision, transfers, operation })
  return history.recovery
}

test('a reviewed unsaved workflow survives restart, using verified cached releases and current grants', async (t) => {
  const { start, interrupt, policy } = await project(t)
  const options = { dualControl: true, routes: { 'export.file.exported->inbox.queue.open': 'review' } }
  const initial = await start(options)
  const workspace = await initial.planner('workspace')
  const root = await read('examples/follow-up.json')
  root.title = 'Custom follow-up'
  root.inputs = {
    type: 'object',
    properties: { limit: { type: 'integer' }, note: { type: 'string' } },
    required: ['limit', 'note'],
    additionalProperties: false,
  }
  root.nodes.audience.inputs.limit = { $input: 'limit' }
  const inputs = { limit: 1, note: 'private-marker' }
  await initial.owner('events')
  interrupt('events', true)
  const approved = await initial.planner('plan', { root, inputs, propose: true })
  await assert.rejects(initial.owner('apply', { review: approved.review }), interrupted)
  const recovery = await pending(initial.planner, 0, 0)
  const request = { recovery: recovery.id }
  await assert.rejects(initial.owner('reconcile', {}), /paused/)
  await assert.rejects(
    initial.owner('invoke', { id: 'export', port: 'file', action: 'summary', input: {} }),
    /paused/,
  )
  await assert.rejects(initial.owner('dispatch', {}), /No active workflow/)
  assert.deepEqual(await initial.owner('deliveries'), [])
  interrupt('events', false)

  const config = await read(policy)
  const registry = config.sources.north.location
  config.sources.north.location = 'offline'
  await write(policy, config)
  const restricted = await start({ dualControl: true })
  await assert.rejects(restricted.planner('plan', request), /Workflow route denied/)
  const { owner, planner, agent } = await start(options)
  assert.deepEqual(await pending(planner, 0, 0), recovery)
  await assert.rejects(agent('history'), /403/)
  await assert.rejects(agent('plan', request), /history/i)
  for (const extra of [
    { root },
    { inputs },
    { lock: approved.lock },
    { revision: 1 },
    { upgrade: true },
    { destroy: true },
    { propose: 'yes' },
  ]) {
    await assert.rejects(planner('plan', { ...request, ...extra }), /HTTP 400/)
  }
  const fallback = await planner('workspace')
  assert.equal(fallback.paused, true)
  assert.equal(fallback.recoveryOnly, true)
  assert.deepEqual(fallback.root, workspace.root)
  assert.deepEqual(fallback.inputs, workspace.inputs)
  assert.ok(!JSON.stringify(fallback).includes(inputs.note))
  const grant = config.providers['north/tasks']
  const actions = grant.actions
  grant.actions = []
  await write(policy, config)
  await assert.rejects(planner('plan', request), /denied|permission|authoriz/i)
  grant.actions = actions
  const ref = Object.keys(approved.lock.selections).find((key) => key.startsWith('north/sales-hub@'))
  config.sources.north.revoked = [approved.lock.selections[ref].sha256]
  await write(policy, config)
  await assert.rejects(planner('plan', request), /Revoked release/)
  await assert.rejects(planner('workspace'), /HTTP 400/)
  delete config.sources.north.revoked
  await write(policy, config)

  const own = await owner('plan', { ...request, propose: true })
  await assert.rejects(owner('apply', { review: own.review }), /different operator/)
  await owner('reject', { review: own.review })
  const plan = await planner('plan', { ...request, propose: true })
  const [proposal] = await owner('proposals')
  assert.equal(proposal.review, plan.review)
  for (const item of [plan, proposal]) {
    assert.deepEqual(item.recovery, recovery)
    assert.equal(item.resuming, true)
    assert.deepEqual(item.originalTransfers, [])
    assert.deepEqual(item.root, root)
    assert.deepEqual(item.inputs, inputs)
    assert.deepEqual(item.lock, approved.lock)
  }
  await assert.rejects(planner('apply', { review: plan.review }), /403/)
  await assert.rejects(owner('apply', { review: plan.review, inputs: { limit: 2 } }), /Inputs changed/)
  config.sources.north.location = 'still-offline'
  await write(policy, config)
  await assert.rejects(owner('apply', { review: plan.review }), /policy changed/)
  assert.deepEqual(await pending(owner, 0, 0), recovery)
  const fresh = await planner('plan', { ...request, propose: true })
  const result = await owner('apply', { review: fresh.review })
  assert.equal(result.revision, 1)
  assert.equal(result.outputs.file.rows, 1)
  assert.equal((await owner('history')).recovery, undefined)
  await assert.rejects(owner('apply', { review: plan.review }), stale)
  assert.equal((await owner('events')).items.length, 1)
  const [job] = await owner('deliveries')
  assert.equal(job.status, 'waiting')
  assert.equal(job.input.rows, 1)
  await owner('reconcile', {})
  assert.deepEqual(
    (await owner('deliveries')).map((item) => item.id),
    [job.id],
  )
  config.sources.north.location = registry
  await write(policy, config)
  const active = await planner('workspace')
  assert.deepEqual(active.root, root)
  assert.deepEqual(active.inputs, inputs)
  assert.ok(!active.paused && !active.recoveryOnly)
  assert.ok(!JSON.stringify(await owner('audit')).includes(inputs.note))
})

test('each failed revision rotates recovery IDs and invalidates approvals even after a completed transfer', async (t) => {
  const { base, start, interrupt, policy } = await project(t)
  const { owner, agent } = await start()
  const config = await read(policy)
  const crm = config.providers['atlas/directory']
  crm.migrate = ['atlas/contacts@1.0.0']
  config.providers['atlas/replacement'] = { ...crm }
  await write(policy, config)
  const component = await read('examples/packages/atlas/sqlite-crm-1.1.0.json')
  await publish(
    { ...component, version: '1.2.0', provider: 'atlas/replacement' },
    resolve(base, 'demo/registries/atlas'),
    resolve(base, 'demo/keys/atlas.key'),
  )
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    version: '1.0.0',
    name: 'local/project',
    title: 'Transfer',
    nodes: { directory: { use: 'atlas/sqlite-crm@1.1.0' } },
  }
  const apply = ({ review }) => owner('apply', { review })
  await apply(await owner('plan', { root }))
  root.nodes.directory = { use: 'atlas/sqlite-crm@1.2.0', transfer: 'contacts' }
  const original = await owner('plan', { root })
  assert.equal(original.changes[0].operation, 'transfer')
  interrupt('revisions', true)
  await assert.rejects(apply(original), interrupted)
  const first = await pending(owner, 1, 1)
  const ordinary = await agent('plan', { root })
  assert.deepEqual(ordinary.recovery, { operation: 'apply' })
  assert.equal(ordinary.resuming, true)
  assert.equal(ordinary.originalTransfers, undefined)
  const retry = (id) => owner('plan', { recovery: id })
  const prior = await retry(first.id)
  const duplicate = await retry(first.id)
  const replacement = await owner('plan', { root: { ...root, title: 'Alternative' } })
  assert.equal(replacement.resuming, false)
  assert.equal(prior.changes[0].operation, 'check')
  assert.deepEqual(prior.originalTransfers, original.changes)
  await assert.rejects(apply(prior), interrupted)
  const next = await pending(owner, 1, 1)
  assert.notEqual(first.id, next.id)
  await assert.rejects(retry(first.id), stale)
  await assert.rejects(apply(duplicate), stale)
  await assert.rejects(apply(replacement), stale)
  const latest = await retry(next.id)
  assert.deepEqual(latest.changes, prior.changes)
  assert.deepEqual(latest.originalTransfers, original.changes)
  interrupt('revisions', false)
  assert.equal((await apply(latest)).revision, 2)
  await assert.rejects(retry(next.id), stale)

  interrupt('revisions', true)
  const destroy = async () => ({
    review: (await owner('plan', { destroy: true })).review,
    confirm: 'sales',
  })
  await assert.rejects(owner('apply', await destroy()), interrupted)
  const removal = await pending(owner, 2, 0, 'destroy')
  await assert.rejects(retry(removal.id), /destroy/i)
  interrupt('revisions', false)
  assert.equal((await owner('apply', await destroy())).revision, 3)
  assert.equal((await owner('history')).recovery, undefined)
  assert.deepEqual(await owner('status'), [])
})
