// SPDX-License-Identifier: MIT
// Optional, controlled execution after design-only publication. The author is already offline.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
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
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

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
async function updatePolicy({ recipient, receive, approved }, active, separate) {
  const prior = await read(active)
  const file = join(recipient, 'update/policy.json')
  const next = await read(file)
  assert.deepEqual(next.providers, {})
  for (const ns of ['forge', 'lab']) assert.deepEqual(next.sources[ns], prior.sources[ns])
  assert.equal(next.sources.studio.fingerprint, prior.sources.studio.fingerprint)
  assert.deepEqual(Object.keys(next.sources.studio.snapshot), ['studio/portfolio@1.1.0'])
  const catalog = receive('catalog', '--policy', file)
  // Check each request against the operator's own verified catalog. A runtime
  // lock records version and digest, while the review also binds the signer.
  for (const [request, pin] of Object.entries(approved.dependencies.selections)) {
    const name = request.split('@')[0]
    const release = catalog.find((r) => r.manifest.name === name && r.manifest.version === pin.version)
    assert.equal(release.signer, pin.signer)
    assert.equal(release.sha256, pin.sha256)
  }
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
    assert.equal(sha(await readFile(grant.file)), grant.sha256)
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
    projects: {
      company: { root, policy, routes, trustedLocal: true, dualControl: true, protectDeliveries: true },
    },
    identities: {
      planner: account('PLANNER', planner),
      operator: account('OPERATOR', operator, actions),
    },
  }
}

async function current({ call, planner }) {
  const { root, lock, revision } = await call('workspace', {}, planner)
  return { root, lock, revision }
}

// Only the operator can inspect deliveries. Even a confirmed destroy cannot
// retire the queue while the first Web ticket still needs a team notice.
async function guardDestroy(task, previous) {
  const { call, planner } = task
  const waiting = previous.jobs.filter((job) => job.status === 'waiting')
  assert.equal(waiting.length, 1)
  const [job] = waiting
  assert.equal(job.name, 'source/web/notify')
  assert.equal(job.obsolete, false)
  const plan = await call('plan', { destroy: true, propose: true }, planner)
  assert.equal(plan.protectDeliveries, true)
  assert(!Object.hasOwn(plan, 'deliveryImpact'))
  const { review } = plan
  const proposal = (await call('proposals')).find((p) => p.review === review)
  assert(proposal.destroy && proposal.protectDeliveries)
  assert.equal(proposal.deliveryImpact?.length, 1)
  const [impact] = proposal.deliveryImpact
  assert.equal(impact.name, job.name)
  assert.equal(impact.target, job.target)
  assert.equal(impact.destination, job.destination)
  assert.equal(impact.change, 'removed')
  assert.equal(impact.counts.waiting, 1)
  assert.equal(impact.attempted, 0)
  const blocked = await call('apply', { review, confirm: 'company' }, undefined, 400)
  assert.match(blocked.error, /Resolve or reject outstanding deliveries/)
  assert.deepEqual(await current(task), previous.deployment)
  assert.deepEqual(await task.jobs(), previous.jobs)
  assert.deepEqual(await task.records('web'), previous.web)
  await call('reject', { review })
  assert.deepEqual(await call('proposals'), [])
  return job
}

async function rejectOldPin(task, root, previous) {
  const changed = structuredClone(root)
  const active = previous.deployment.root
  const old = active.metadata['orgkit.dependencies'].selections[active.nodes.source.use]
  changed.metadata['orgkit.dependencies'].selections[changed.nodes.source.use].sha256 = old.sha256
  const result = await task.call(
    'plan',
    { root: changed, upgrade: true, propose: true },
    task.planner,
    400,
  )
  assert.match(result.error, /Blueprint dependency differs/)
  assert.deepEqual(await task.call('proposals'), [])
  assert.deepEqual(await current(task), previous.deployment)
  assert.deepEqual(await task.jobs(), previous.jobs)
}

// A recipient can compare the approved file and the two responses offline.
// Drop proposal tokens, credentials and unrelated response fields.
async function compareHandoff(context, plan, proposal) {
  const { runtime, recipient, env, approved } = context
  const tool = join(runtime, 'examples/interop/handoff.py')
  const count = Object.keys(approved.dependencies.selections).length
  async function check(name, { blueprintSha256, root, inputs, lock }, valid) {
    const file = join(recipient, name)
    await save(file, { blueprintSha256, root, inputs, lock })
    const result = spawnSync(
      'python',
      ['-B', '-E', '-s', tool, join(recipient, 'handoff.json'), approved.sha256, file],
      { cwd: recipient, windowsHide: true, env, timeout: 30000, encoding: 'utf8' },
    )
    if (result.error) throw result.error
    assert.equal(result.status, valid ? 0 : 1)
    if (valid) {
      const report = JSON.parse(result.stdout)
      assert.equal(report.matched, true)
      assert.equal(report.executed, false)
      assert.equal(report.selections, count)
    } else assert.equal(result.stdout, '')
  }
  await check('plan-comparison.json', plan, true)
  await check('proposal-comparison.json', proposal, true)
  const altered = structuredClone(proposal)
  const [first] = Object.values(altered.lock.selections)
  first.sha256 = (first.sha256[0] === '0' ? '1' : '0') + first.sha256.slice(1)
  await check('altered-comparison.json', altered, false)
}

async function deploy(task, root, upgrade, comparison) {
  const { call, planner } = task
  const expected = sha(JSON.stringify(root, null, 2) + '\n')
  const plan = await call('plan', { root, upgrade, propose: true }, planner)
  assert.equal(plan.blueprintSha256, expected)
  const entries = Object.entries(root.metadata['orgkit.dependencies'].selections)
  const selections = Object.fromEntries(
    entries.map(([ref, { version, sha256 }]) => [ref, { version, sha256 }]),
  )
  assert.deepEqual(plan.lock.selections, selections)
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
  assert.equal(proposals[0].review, review)
  assert.equal(proposals[0].blueprintSha256, expected)
  assert.deepEqual(proposals[0].lock, plan.lock)
  if (upgrade) assert.equal(proposals[0].deliveryImpact?.length ?? 0, 0)
  if (comparison) await compareHandoff(comparison, plan, proposals[0])
  const result = await call('apply', { review, root })
  assert.equal(result.revision, upgrade ? 2 : 1)
  assert.equal(result.resources.length, plan.changes.length)
  assert(result.resources.every((r) => r.status === 'ready'))
  const deployment = await current(task)
  assert.deepEqual(deployment, { root, lock: plan.lock, revision: result.revision })
  return deployment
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
  async function ticket(group) {
    await decide(group, 'review', 'approve')
    const opened = await records(group)
    assert.deepEqual(opened, {
      tickets: [{ project: 'werkstatt', commit: commits[group], number: 1 }],
      notices: [],
    })
    await call('reconcile')
    return opened
  }
  async function notify(group, opened) {
    const id = await decide(group, 'notify', 'approve')
    const result = await records(group)
    assert.deepEqual(result.tickets, opened.tickets)
    assert.equal(result.notices.length, 1)
    assert.equal(result.notices[0].reference, 'local-' + id)
    assert(result.notices[0].text.includes(commits[group]))
    return result
  }
  const deliver = async (group) => notify(group, await ticket(group))
  return { call, planner, jobs, records, check, decide, ticket, notify, deliver, empty }
}

async function status(call, count) {
  const resources = await call('status')
  assert.equal(resources.length, count)
  return resources
    .filter((r) => !r.healthy)
    .map((r) => r.id)
    .sort()
}

export async function operate(context, { separate = false, openStudio, comparePython = false } = {}) {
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
    const deployment = await deploy(task, await read(file('before.json')), false)
    await task.check('web')
    await task.check('mobile')
    await task.decide('mobile', 'review', 'reject')
    const web = openStudio ? await task.deliver('web') : await task.ticket('web')
    assert.deepEqual(await task.records('mobile'), task.empty)
    const jobs = await task.jobs()
    assert.equal(jobs.length, 3)
    assert.equal(jobs.find((j) => j.name === 'source/mobile/review').status, 'rejected')
    const snapshot = { web, jobs, deployment }
    if (!openStudio) snapshot.waiting = await guardDestroy(task, snapshot)
    assert.deepEqual(await status(task.call, 8), [])
    return snapshot
  })

  // Restart against the same storage. New credentials and policy, no sender or prior Hub process.
  const bytes = await readFile(file('handoff.json'))
  assert.equal(sha(bytes), context.approved.sha256)
  const root = JSON.parse(bytes)
  assert.deepEqual(root.metadata['orgkit.dependencies'], context.approved.dependencies)
  if (separate) await create('support')
  const next = await updatePolicy(context, first, separate)
  await save(file('upgrade.json'), config(next, 'handoff.json', groups, Boolean(openStudio)))
  return withHub(context, 'upgrade.json', async (session) => {
    const task = work(session, commits)
    const { call, planner } = task
    await rejectOldPin(task, root, previous)
    const active = await deploy(task, root, true, comparePython ? context : undefined)
    const handoff = {
      pinnedRequests: Object.keys(active.lock.selections).length,
      badPinBlocked: true,
      activeLockMatched: true,
      ...(comparePython
        ? { python: { planMatched: true, proposalMatched: true, alteredLockRejected: true } }
        : {}),
    }
    await task.check('support')
    if (openStudio) return { ...(await openStudio(session, { ...commits })), handoff }
    // Support adds routes but leaves Web's exact waiting request intact.
    const { waiting } = previous
    assert.deepEqual(
      (await task.jobs()).find((j) => j.id === waiting.id),
      waiting,
    )
    assert.deepEqual(await task.records('web'), previous.web)
    const web = await task.notify('web', previous.web)
    assert.equal(web.notices[0].reference, 'local-' + waiting.id)
    const support = await task.deliver('support')
    assert.notEqual(support.notices[0].reference, web.notices[0].reference)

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
    assert.deepEqual(await task.records('web'), web)
    assert.deepEqual(await task.records('support'), support)
    const jobs = await task.jobs()
    const approvals = jobs.filter((j) => j.status === 'done').length
    assert.equal(approvals, separate ? 6 : 4)
    assert.equal(jobs.length, approvals + 1)
    for (const old of previous.jobs) {
      const current = jobs.find((j) => j.id === old.id)
      if (old.id === waiting.id) assert.equal(current.status, 'done')
      else assert.deepEqual(current, old)
    }
    const plan = await call('plan', { destroy: true, propose: true }, planner)
    const { removed } = await call('apply', { review: plan.review, confirm: 'company' })
    assert.equal(removed.length, 12)
    return {
      deployments: [8, 12],
      handoff,
      deliveryProtection: { destroyBlocked: true, retained: waiting.name },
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
