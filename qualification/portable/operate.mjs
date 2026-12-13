// SPDX-License-Identifier: MIT
// Optional, controlled execution after design-only publication. The author is already offline.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename } from 'node:fs/promises'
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

// Bound to leaf identities within one company, independently of blueprint aliases.
function connections(recipient, teams) {
  const git = 'forge/git',
    check = 'lab/local-check'
  const result = { [git]: {}, [check]: {} }
  for (const team of teams) {
    const REPOSITORY = join(recipient, team, 'repo')
    const REPORT = join(recipient, team, 'report.json')
    result[git][path(team) + '/repo'] = { package: git, paths: { REPOSITORY } }
    result[check][path(team) + '/check'] = { package: check, paths: { REPORT } }
  }
  return result
}

// This fixture can reuse the four prior grants only for the same signed components and code.
// Keep the original policy and both grant-free snapshots intact.
async function updatePolicy({ recipient, receive }, active, separate) {
  const prior = await read(active)
  const file = join(recipient, 'update/policy.json')
  const next = await read(file)
  assert.deepEqual(next.providers, {})
  for (const ns of ['forge', 'lab']) assert.deepEqual(next.sources[ns], prior.sources[ns])
  assert.equal(next.sources.studio.fingerprint, prior.sources.studio.fingerprint)
  assert.deepEqual(Object.keys(next.sources.studio.snapshot), ['studio/portfolio@1.1.0'])
  const catalog = receive('catalog', '--policy', file)
  const before = separate && connections(recipient, groups.slice(0, 2))
  const after = separate && connections(recipient, groups)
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
    if (separate) {
      assert.equal(grant.secretFiles, undefined)
      assert.deepEqual(grant.connections, before[name])
      if (after[name]) grant.connections = after[name]
    }
    next.providers[name] = grant
  }
  const output = join(recipient, 'update/approved.json')
  await save(output, next)
  return output
}

function config(policy, root, teams, interactive = false) {
  const routes = {},
    actions = []
  for (const group of teams) {
    const id = path(group)
    const ticket = id + '/desk.queue.open',
      notice = id + '/desk.channel.post'
    routes[id + '/check.result.passed->' + ticket] = 'review'
    routes[id + '/desk.queue.created->' + notice] = 'review'
    actions.push(ticket, notice, id + '.queue.recent', id + '.channel.recent', id + '.result.current')
    if (interactive) actions.push(id + '.head.current')
  }
  const account = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { company: { permissions, actions } },
  })
  const planner = ['catalog', 'plan', ...(interactive ? ['history'] : ['destroy'])]
  const operator = [
    'deploy',
    'deliveries',
    'reconcile',
    'status',
    ...(interactive ? ['catalog', 'history', 'events', 'audit'] : ['destroy']),
  ]
  return {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: { company: { root, policy, routes, trustedLocal: true, dualControl: true } },
    identities: {
      planner: account('PLANNER', planner),
      operator: account('OPERATOR', operator, actions),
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

function work(session, commits) {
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
  async function check(group, commit = commits[group], state = 'success') {
    const result = await action(group, 'result', 'current')
    assert.equal(result.commit, commit)
    assert.equal(result.state, state)
    assert.deepEqual(await records(group), empty)
  }
  async function decide(group, rule, decision) {
    const name = path(group) + '/' + rule
    const waiting = (await jobs()).filter((job) => job.name === name && job.status === 'waiting')
    assert.equal(waiting.length, 1)
    const [{ id, input, target }] = waiting
    assert.equal(input.commit, commits[group])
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
    const commit = commits[group]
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

export async function operate(context, { separate = false, openStudio } = {}) {
  const file = (name) => join(context.recipient, name)
  const initial = groups.slice(0, 2)
  const bindings = separate && connections(context.recipient, initial)
  const first = await installReviewed(context, file('initial/policy.json'), bindings)
  const commits = {}
  const team = (name) => ({ ...context, recipient: file(name) })
  async function create(group) {
    await mkdir(file(group), { mode: 0o700 })
    commits[group] = await testedCommit(team(group), { owner: group, directPaths: true })
    assert.equal(new Set(Object.values(commits)).size, Object.keys(commits).length)
  }
  if (separate) {
    for (const group of initial) await create(group)
  } else {
    const shared = await testedCommit(context)
    for (const group of groups) commits[group] = shared
  }
  await save(file('initial.json'), config(first, 'before.json', initial))
  const previous = await withHub(context, 'initial.json', async (session) => {
    const task = work(session, commits)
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
  if (separate) await create('support')
  const next = await updatePolicy(context, first, separate)
  await save(file('upgrade.json'), config(next, 'after.json', groups, Boolean(openStudio)))
  return withHub(context, 'upgrade.json', async (session) => {
    const task = work(session, commits)
    const { call, planner } = task
    await deploy(task, await read(file('after.json')), true)
    await task.check('support')
    if (openStudio) return openStudio(session, { ...commits })
    const support = await task.deliver('support')
    assert.notEqual(support.notices[0].reference, previous.web.notices[0].reference)

    // Hide HEAD in the disposable Mobile repository, or the shared connection in the legacy case.
    const connection = file(separate ? 'mobile/repo/.git/HEAD' : 'repo.path')
    const offline = connection + '.offline'
    await rename(connection, offline)
    let failed
    try {
      failed = await status(call, 12)
      const affected = separate ? ['mobile'] : groups
      assert.deepEqual(failed, affected.map((group) => path(group) + '/repo').sort())
    } finally {
      await rename(offline, connection)
    }
    let mobile = task.empty
    if (separate) {
      // The old report belongs to the rejected revision. Its success cannot authorize new work.
      const previous = commits.mobile
      commits.mobile = await testedCommit(team('mobile'), {
        owner: 'mobile',
        directPaths: true,
        previous,
        async beforeReport(commit) {
          assert(!Object.values(commits).includes(commit))
          await call('reconcile')
          await task.check('mobile', commit, 'unverified')
          assert.equal((await task.jobs()).length, 5)
        },
      })
      await call('reconcile')
      await task.check('mobile')
      mobile = await task.deliver('mobile')
      assert(!mobile.notices[0].text.includes(previous))
      assert.equal(new Set([previous, ...Object.values(commits)]).size, 4)
    }
    await call('reconcile')
    assert.deepEqual(await status(call, 12), [])
    assert.deepEqual(await call('dispatch'), [])
    assert.deepEqual(await task.records('mobile'), mobile)
    assert.deepEqual(await task.records('web'), previous.web)
    assert.deepEqual(await task.records('support'), support)
    const jobs = await task.jobs()
    const approvals = jobs.filter((j) => j.status === 'done').length
    assert.equal(approvals, separate ? 6 : 4)
    assert.equal(jobs.length, approvals + 1)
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
      ...(separate && { repositories: 3, commits: 4, staleReportBlocked: true, followup: 'mobile' }),
      approvals,
      rejected: ['mobile'],
      webRetained: true,
      tickets: 2 + mobile.tickets.length,
      notices: 2 + mobile.notices.length,
      deliveries: jobs.length,
      failedGitReaders: failed.length,
      healthyAfterRecovery: 12,
      removed: removed.length,
    }
  })
}
