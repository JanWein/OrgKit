// SPDX-License-Identifier: MIT
// Optional, controlled execution after design-only publication. The author is already offline.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  installReviewed,
  read,
  save,
  testedCommit,
  withHub,
} from '../../examples/project-transfer/operator.mjs'

const groups = ['web', 'mobile', 'support']
const path = (group) => 'source/' + group

// This fixture can reuse the four prior grants only for the same signed components and code.
// Keep the original policy and both grant-free snapshots intact.
async function updatePolicy({ recipient, receive }, active) {
  const prior = await read(active)
  const file = join(recipient, 'update/policy.json')
  const next = await read(file)
  assert.deepEqual(next.providers, {})
  for (const ns of ['forge', 'lab']) assert.deepEqual(next.sources[ns], prior.sources[ns])
  assert.equal(next.sources.studio.fingerprint, prior.sources.studio.fingerprint)
  assert.deepEqual(Object.keys(next.sources.studio.snapshot), ['studio/portfolio@1.1.0'])
  const catalog = receive('catalog', '--policy', file)
  assert.equal(Object.keys(prior.providers).length, 4)
  for (const [name, grant] of Object.entries(prior.providers)) {
    const component = catalog.find(({ manifest }) => manifest.name === name)
    const adapter = catalog.find(({ sha256 }) => sha256 === grant.origin.release)
    assert.equal(component.manifest.kind, 'Component')
    assert.deepEqual(grant.releases, [component.sha256])
    assert.equal(adapter.manifest.kind, 'Adapter')
    assert.equal(grant.origin.signer, adapter.signer)
    assert.equal(grant.sha256, adapter.manifest.sha256)
    assert.equal(
      createHash('sha256')
        .update(await readFile(grant.file))
        .digest('hex'),
      grant.sha256,
    )
    next.providers[name] = grant
  }
  const output = join(recipient, 'update/approved.json')
  await save(output, next)
  return output
}

function config(policy, root, teams) {
  const routes = {},
    actions = []
  for (const group of teams) {
    const id = path(group)
    const ticket = id + '/desk.queue.open',
      notice = id + '/desk.channel.post'
    routes[id + '/check.result.passed->' + ticket] = 'review'
    routes[id + '/desk.queue.created->' + notice] = 'review'
    actions.push(ticket, notice, id + '.queue.recent', id + '.channel.recent', id + '.result.current')
  }
  const account = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { company: { permissions, actions } },
  })
  return {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: { company: { root, policy, routes, trustedLocal: true, dualControl: true } },
    identities: {
      planner: account('PLANNER', ['catalog', 'plan', 'destroy']),
      operator: account('OPERATOR', ['deploy', 'deliveries', 'reconcile', 'status', 'destroy'], actions),
    },
  }
}

async function deploy({ call, planner }, root, upgrade) {
  const plan = await call('plan', { root, upgrade, propose: true }, planner)
  assert(plan.dualControl)
  assert.equal(plan.revision, upgrade ? 1 : 0)
  assert.equal(plan.changes.length, upgrade ? 12 : 8)
  for (const change of plan.changes) {
    const previous = upgrade && !change.id.startsWith('source/support/')
    assert.equal(change.operation, previous ? 'check' : 'create')
  }
  const { review } = plan
  await call('apply', { review }, planner, 403)
  const proposals = await call('proposals')
  assert.equal(proposals.length, 1)
  assert.equal(proposals[0].actor, 'planner')
  assert.deepEqual(proposals[0].root, root)
  const result = await call('apply', { review })
  assert.equal(result.revision, upgrade ? 2 : 1)
  assert.equal(result.resources.length, plan.changes.length)
  assert(result.resources.every((r) => r.status === 'ready'))
}

function work(session, commit) {
  const { planner } = session
  const call = session.api('company')
  const action = async (group, port, action = 'recent') =>
    (await call('invoke', { id: path(group), port, action, input: {} })).output
  const jobs = async () => (await call('deliverypage')).items
  const records = async (group) => ({
    tickets: await action(group, 'queue'),
    notices: await action(group, 'channel'),
  })
  const empty = { tickets: [], notices: [] }
  async function check(group) {
    const result = await action(group, 'result', 'current')
    assert.equal(result.commit, commit)
    assert.equal(result.state, 'success')
    assert.deepEqual(await records(group), empty)
  }
  async function decide(group, rule, decision) {
    const name = path(group) + '/' + rule
    const waiting = (await jobs()).filter((job) => job.name === name && job.status === 'waiting')
    assert.equal(waiting.length, 1)
    const [{ id, input, target }] = waiting
    assert.equal(input.commit, commit)
    assert.deepEqual(await call('dispatch'), [])
    await call('decide', { id, decision }, planner, 403)
    // An operator allowed to process deliveries still cannot write directly.
    const [node, port, action] = target.split('.')
    const bypass = { id: node, port, action, input, confirm: target }
    const denied = await call('invoke', bypass, undefined, 400)
    assert.match(denied.error, /Write permission/)
    await call('decide', { id, decision })
    const expected = decision === 'reject' ? [] : [{ id, status: 'done' }]
    assert.deepEqual(await call('dispatch'), expected)
    return id
  }
  async function deliver(group) {
    await decide(group, 'review', 'approve')
    const tickets = [{ project: 'werkstatt', commit, number: 1 }]
    assert.deepEqual(await records(group), { tickets, notices: [] })
    await call('reconcile')
    const id = await decide(group, 'notify', 'approve')
    const result = await records(group)
    assert.deepEqual(result.tickets, tickets)
    assert.equal(result.notices.length, 1)
    assert.equal(result.notices[0].reference, 'local-' + id)
    assert(result.notices[0].text.includes(commit))
    return result
  }
  return { call, planner, jobs, records, check, decide, deliver, empty }
}

async function status(call, count) {
  const resources = await call('status')
  assert.equal(resources.length, count)
  return resources
    .filter((r) => !r.healthy)
    .map((r) => r.id)
    .sort()
}

export async function operate(context) {
  const file = (name) => join(context.recipient, name)
  const first = await installReviewed(context, file('initial/policy.json'))
  const commit = await testedCommit(context)
  await save(file('initial.json'), config(first, 'before.json', groups.slice(0, 2)))
  const previous = await withHub(context, 'initial.json', async (session) => {
    const task = work(session, commit)
    await deploy(task, await read(file('before.json')), false)
    assert.deepEqual(await status(task.call, 8), [])
    await task.check('web')
    await task.check('mobile')
    await task.decide('mobile', 'review', 'reject')
    const web = await task.deliver('web')
    assert.deepEqual(await task.records('mobile'), task.empty)
    const jobs = await task.jobs()
    assert.equal(jobs.length, 3)
    assert.equal(jobs.find((j) => j.name === 'source/mobile/review').status, 'rejected')
    return { web, jobs }
  })

  // Restart against the same storage. New credentials and policy, no sender or prior Hub process.
  const next = await updatePolicy(context, first)
  await save(file('upgrade.json'), config(next, 'after.json', groups))
  return withHub(context, 'upgrade.json', async (session) => {
    const task = work(session, commit)
    const { call, planner } = task
    await deploy(task, await read(file('after.json')), true)
    await task.check('support')
    const support = await task.deliver('support')
    assert.notEqual(support.notices[0].reference, previous.web.notices[0].reference)

    // Remove only the local Git connection descriptor. Health must identify exactly those readers.
    await rename(file('repo.path'), file('offline.path'))
    let failed
    try {
      failed = await status(call, 12)
      assert.deepEqual(failed, groups.map((group) => path(group) + '/repo').sort())
    } finally {
      await rename(file('offline.path'), file('repo.path'))
    }
    await call('reconcile')
    assert.deepEqual(await status(call, 12), [])
    assert.deepEqual(await call('dispatch'), [])
    assert.deepEqual(await task.records('mobile'), task.empty)
    assert.deepEqual(await task.records('web'), previous.web)
    assert.deepEqual(await task.records('support'), support)
    const jobs = await task.jobs()
    assert.equal(jobs.length, 5)
    assert.equal(jobs.filter((j) => j.status === 'done').length, 4)
    for (const old of previous.jobs)
      assert.deepEqual(
        jobs.find((j) => j.id === old.id),
        old,
      )
    const plan = await call('plan', { destroy: true, propose: true }, planner)
    const { removed } = await call('apply', { review: plan.review, confirm: 'company' })
    assert.equal(removed.length, 12)
    return {
      deployments: [8, 12],
      grants: 4,
      approvals: 4,
      rejected: ['mobile'],
      webRetained: true,
      tickets: 2,
      notices: 2,
      deliveries: jobs.length,
      failedGitReaders: failed.length,
      healthyAfterRecovery: 12,
      removed: removed.length,
    }
  })
}
