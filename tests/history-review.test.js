import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, write } from '../core/io.js'
import { scratch } from './support.js'
import { launch } from './team.js'

async function project(t) {
  let team, server
  t.after(async () => {
    if (server?.listening) await new Promise((done) => server.close(done))
    await team?.close()
  })
  const base = await scratch(t)
  team = await launch(base, { dualControl: true })
  // Give one operator access to proposals without granting access to history.
  await new Promise((done) => team.server.close(done))
  const config = await read(team.file)
  config.identities.agent.projects.sales.permissions.push('deploy')
  await write(team.file, config)
  server = await hub(team.file)
  const as = (actor) => client('http://127.0.0.1:' + server.address().port, 'sales', team.keys[actor])
  const owner = as('owner')
  const planner = as('planner')
  const propose = (data) => planner('plan', { ...data, propose: true })
  const apply = ({ review }) => owner('apply', { review })
  const root = await read('examples/packages/north/sales-hub-1.0.0.json')
  const inputs = { region: 'Europe' }
  await apply(await propose({ root, inputs }))
  return { base, owner, planner, agent: as('agent'), propose, apply, root, inputs }
}

test('restore proposals bind the actor, target, latest revision and policy before enqueueing', async (t) => {
  const { base, owner, planner, agent, propose, apply, root, inputs } = await project(t)
  const first = await planner('plan', { revision: 1 })
  assert.match(first.historyReview, /^[0-9a-f]{64}$/)
  // Identical designs isolate revision identity from the underlying resource changes.
  await apply(await propose({ root, inputs }))
  const prior = { revision: 1, expectedHistoryReview: first.historyReview }
  await assert.rejects(propose(prior), /HTTP 400/)
  const preview = await planner('plan', { revision: 1 })
  assert.equal(preview.revision, 2)
  assert.equal(preview.restoreRevision, 1)
  assert.equal(preview.historyBound, false)
  assert.deepEqual(preview.root, root)
  assert.deepEqual(preview.inputs, inputs)
  assert.notEqual(preview.historyReview, first.historyReview)
  const request = { revision: 1, expectedHistoryReview: preview.historyReview }
  await assert.rejects(owner('plan', { ...request, propose: true }), /HTTP 400/)
  await assert.rejects(propose({ ...request, revision: 2 }), /HTTP 400/)
  await assert.rejects(propose({ ...request, expectedHistoryReview: null }), /HTTP 400/)
  await assert.rejects(propose({ ...request, expectedHistoryReview: 'invalid' }), /HTTP 400/)
  await assert.rejects(planner('plan', request), /HTTP 400/)
  await assert.rejects(propose({ ...request, root }), /HTTP 400/)
  await assert.rejects(propose({ root, expectedHistoryReview: preview.historyReview }), /HTTP 400/)

  const path = resolve(base, 'demo/policy.json')
  const policy = await read(path)
  delete policy.providers['atlas/directory'].retainOnPrune
  await write(path, policy)
  const fresh = await planner('plan', { revision: 1 })
  assert.notEqual(fresh.historyReview, preview.historyReview)
  await assert.rejects(propose(request), /HTTP 400/)
  assert.deepEqual(await owner('proposals'), [])

  const proposed = await propose({ revision: 1, expectedHistoryReview: fresh.historyReview })
  assert.equal(proposed.historyReview, fresh.historyReview)
  assert.equal(proposed.historyBound, true)
  assert.equal(proposed.restoreRevision, 1)
  assert.notEqual(proposed.review, fresh.review)
  const [visible] = await owner('proposals')
  assert.equal(visible.restoreRevision, 1)
  assert.equal(visible.historyReview, fresh.historyReview)
  assert.equal(visible.historyBound, true)
  const [limited] = await agent('proposals')
  assert.equal(limited.review, proposed.review)
  assert.ok(!('restoreRevision' in limited || 'historyReview' in limited || 'historyBound' in limited))
  assert.equal((await apply(proposed)).revision, 3)
})

test('repeating a failed save invalidates the prior recovery preview for the same design', async (t) => {
  const { base, owner, planner, agent, propose, apply, root, inputs } = await project(t)
  const db = new DatabaseSync(resolve(base, 'control/control.sqlite'))
  let current
  try {
    db.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON revisions WHEN NEW.n=2
      BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
    // Both unbound request forms remain supported.
    await assert.rejects(apply(await propose({ revision: 1 })), /HTTP 400/)
    const previous = (await owner('history')).recovery.id
    const preview = await planner('plan', { recovery: previous })
    assert.match(preview.historyReview, /^[0-9a-f]{64}$/)
    assert.equal(preview.historyBound, false)
    assert.deepEqual(preview.root, root)
    assert.deepEqual(preview.inputs, inputs)
    await assert.rejects(apply(await propose({ recovery: previous })), /HTTP 400/)
    current = (await owner('history')).recovery.id
    assert.notEqual(current, previous)
    await assert.rejects(
      propose({ recovery: current, expectedHistoryReview: preview.historyReview }),
      /HTTP 400/,
    )
    assert.deepEqual(await owner('proposals'), [])
  } finally {
    db.exec('DROP TRIGGER IF EXISTS interrupt')
    db.close()
  }
  const { historyReview } = await planner('plan', { recovery: current })
  const proposed = await propose({ recovery: current, expectedHistoryReview: historyReview })
  assert.equal(proposed.historyReview, historyReview)
  assert.equal(proposed.historyBound, true)
  const [visible] = await owner('proposals')
  assert.equal(visible.recovery.id, current)
  assert.equal(visible.historyReview, historyReview)
  assert.equal(visible.historyBound, true)
  const [limited] = await agent('proposals')
  assert.deepEqual(limited.recovery, { operation: 'apply' })
  assert.ok(!('historyReview' in limited || 'historyBound' in limited))
  assert.equal((await apply(proposed)).revision, 2)
  assert.ok(!(await owner('history')).paused)
})
