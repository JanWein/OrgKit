// SPDX-License-Identifier: MIT
// Run through history.mjs --teams. Both local projects share the checkout,
// contracts and original tracker release. Only Billing may change trackers.
import assert from 'node:assert/strict'

function transfer(root, route, id) {
  const next = structuredClone(root)
  const tracker = next.nodes[id]
  assert.equal(tracker.use, route.from)
  tracker.use = route.to
  tracker.transfer = route.port
  return next
}

export async function runTeams({
  root: initial,
  route,
  showStudio,
  prepare,
  start,
  change,
  checkpoint,
  approve,
  notice,
  invoke,
  planner,
  owner,
  project,
  call,
}) {
  await prepare(initial)
  const commit = await change('teams')
  const billing = { project: 'Billing', commit }
  const stock = { project: 'Stock', commit }
  const a = { ...billing, number: 1 }
  const b = { ...stock, number: 1 }
  const waiting = async () => (await call('deliverypage', { status: 'waiting' })).items
  const recent = (id, port) => invoke(id, port, 'recent')
  async function checkTickets(announced) {
    assert.deepEqual(await recent('tracker-a', 'queue'), [a])
    assert.deepEqual(await recent('tracker-b', 'queue'), [b])
    const { items } = await call('events')
    assert.equal(items.length, announced ? 4 : 3)
    const events = (subject) => items.filter((e) => e.subject === subject).map((e) => e.data)
    assert.deepEqual(events('repo-a.head'), [billing])
    assert.deepEqual(events('repo-b.head'), [stock])
    assert.deepEqual(events('tracker-a.queue'), announced ? [notice(a)] : [])
    assert.deepEqual(events('tracker-b.queue'), [notice(b)])
  }
  async function deploy(root, revision) {
    const plan = await call('plan', { root, propose: true }, planner)
    assert(plan.dualControl && plan.protectDeliveries)
    const [proposal] = await call('proposals')
    assert.equal(proposal.review, plan.review)
    assert.deepEqual(proposal.changes, plan.changes)
    assert.equal(proposal.deliveryImpact, undefined)
    assert.equal(plan.changes.length, 6)
    if (revision === 1) assert(plan.changes.every((c) => c.operation === 'create'))
    else {
      const moves = plan.changes.filter((c) => c.operation === 'transfer')
      assert.equal(moves.length, 1)
      assert.equal(moves[0].id, 'tracker-a')
      assert.deepEqual(moves[0].migrationRoute, route)
      assert(moves[0].retained && moves[0].separateSnapshot)
      assert(plan.changes.every((c) => !c.id.endsWith('-b') || c.operation === 'check'))
    }
    const approval = { review: plan.review }
    await call('apply', approval, planner, 403)
    const result = await call('apply', approval)
    assert.equal(result.revision, revision)
    assert.deepEqual(result.changes, plan.changes)
    assert.doesNotMatch(JSON.stringify(result), /"(?:observed|delivery|emitted|snapshot)":/)
    return result.outputs
  }
  async function refuseStock(root) {
    const before = await call('history')
    const jobs = await call('deliveries')
    const next = transfer(root, route, 'tracker-b')
    const refusal = await call('plan', { root: next, propose: true }, planner, 400)
    assert.match(refusal.error, /Migration route not approved for tracker-b/)
    assert.deepEqual(await call('proposals'), [])
    assert.deepEqual(await call('history'), before)
    assert.deepEqual(await call('deliveries'), jobs)
  }

  await start()
  const workspace = await call('workspace', {}, planner)
  assert.deepEqual(workspace.root, initial)
  assert(workspace.canDesign && !workspace.canInvoke)
  for (const ref of ['from', 'to']) {
    const record = workspace.packages.find(({ manifest: m }) => m.name + '@' + m.version === route[ref])
    assert.equal(record.sha256, route[ref + 'Sha256'])
    assert.match(record.signer, /^[a-f0-9]{64}$/)
    assert.equal(record.manifest.provides.history, route.contract)
  }
  const created = await deploy(initial, 1)
  assert.deepEqual(created['head-a'], billing)
  assert.deepEqual(created['head-b'], stock)
  await approve('review-b', 'tracker-b.queue.open', stock, 2)
  await call('reconcile')
  const stockNotice = (await waiting()).find((j) => j.name === 'notify-b')
  assert.deepEqual(stockNotice.input, notice(b))
  assert.equal(stockNotice.target, 'team-b.channel.post')
  assert(!stockNotice.obsolete && stockNotice.attempts === 0)

  // The Stock event has reached the Hub. Billing's event is still in SQLite.
  const before = await checkpoint('before')
  await approve('review-a', 'tracker-a.queue.open', billing, 2)
  const after = await checkpoint('after')
  const changed = [...after].filter(
    ([key, hash]) => key.endsWith('/project.sqlite') && before.get(key) !== hash,
  )
  assert.equal(changed.length, 1)
  const [[source, digest]] = changed
  assert.deepEqual(await waiting(), [stockNotice])
  await checkTickets(false)
  await refuseStock(initial)
  if (showStudio) return showStudio()

  const next = transfer(initial, route, 'tracker-a')
  const copied = await deploy(next, 2)
  assert.deepEqual(copied['history-a'], { pending: 1 })
  assert.deepEqual(copied['history-b'], { pending: 0 })
  assert.deepEqual(await waiting(), [stockNotice])
  const moved = await checkpoint('moved')
  assert.equal(moved.get(source), digest)
  assert.equal([...moved.keys()].filter((key) => key.endsWith('/tickets.sqlite')).length, 1)
  assert.deepEqual(await waiting(), [stockNotice])
  await checkTickets(false)
  assert.deepEqual(await recent('team-a', 'channel'), [])
  assert.deepEqual(await recent('team-b', 'channel'), [])

  await call('reconcile')
  await checkTickets(true)
  const postedB = await approve('notify-b', 'team-b.channel.post', notice(b), 2)
  assert.equal(postedB, stockNotice.id)
  assert.deepEqual(await recent('team-a', 'channel'), [])
  const postedA = await approve('notify-a', 'team-a.channel.post', notice(a))
  await call('reconcile')
  assert.deepEqual(await call('dispatch'), [])
  await checkTickets(true)
  for (const [id, ticket, delivery] of [
    ['team-a', a, postedA],
    ['team-b', b, postedB],
  ])
    assert.deepEqual(await recent(id, 'channel'), [
      { text: notice(ticket).text, reference: 'local-' + delivery },
    ])
  const jobs = await call('deliveries')
  assert.equal(jobs.length, 4)
  assert(jobs.every((j) => j.status === 'done' && j.attempts === 1 && j.approver === 'operator'))
  // A finished Stock delivery must still not confer transfer permission.
  await refuseStock(next)
  assert.equal((await call('status')).filter((r) => r.healthy).length, 6)
  const { review } = await call('plan', { destroy: true, propose: true }, planner)
  assert.equal((await call('apply', { review, confirm: project })).removed.length, 6)
  assert.deepEqual(await call('status'), [])
  return {
    passed: true,
    teams: 2,
    transfers: 1,
    stockTransferDenied: true,
    stockNoticePreserved: true,
    pendingEventRecovered: true,
    restarted: true,
    tickets: 2,
    notices: 2,
    approvals: jobs.length,
    duplicatesAfterReconcile: 0,
  }
}
