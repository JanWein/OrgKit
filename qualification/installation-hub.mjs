// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { withHub } from '../examples/project-transfer/operator.mjs'
import { approveActivation } from './activation.mjs'

// A separate operator decision activates the reviewed files. No credentials,
// action permissions or routes travel in the behavior checks or blueprint.
export async function operateProject({
  installation,
  runtime,
  home,
  env,
  read,
  save,
  commit,
  cli,
  signal,
}) {
  const { output } = installation
  const policy = await read(output)
  const root = await read(installation.root)
  // An installation alone cannot authorize either write.
  cli(['plan', installation.root, '--policy', output], /Provider action denied/)
  const git = policy.providers['gitops/source']
  const work = policy.providers['forge/work']
  assert.deepEqual(work.packages, ['forge/channel-log', 'forge/tickets'])
  assert.deepEqual(work.actions, [])
  git.secretFiles = { REPOSITORY: join(home, 'checkout.path') }
  git.durableApply = ['forge/git']
  work.readOnly = ['forge/queue#recent', 'forge/channel#recent']
  work.actions = [...work.readOnly, 'forge/queue#open', 'forge/channel#post']
  work.durableApply = work.packages
  const active = join(dirname(output), 'active.json')
  await save(active, policy)
  const { activation, actions } = approveActivation(cli, installation, active)
  function role(tokenEnv, permissions = [], actions = []) {
    return {
      tokenEnv,
      projects: {
        desk: { permissions: ['catalog', 'plan', 'history', 'destroy', ...permissions], actions },
      },
    }
  }
  await save('hub.json', {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'operations',
    projects: {
      desk: {
        root: installation.root,
        policy: active,
        activation,
        trustedLocal: true,
        dualControl: true,
        protectDeliveries: true,
        routes: {
          'imported.head.changed->imported.queue.open': 'review',
          'imported.queue.created->imported.channel.post': 'review',
        },
      },
    },
    identities: {
      planner: role('PLANNER'),
      operator: role('OPERATOR', ['deploy', 'deliveries', 'reconcile', 'status'], Object.keys(actions)),
    },
  })
  const launch = async (check) =>
    withHub({ runtime, recipient: home, env }, 'hub.json', async (session) => {
      const { api, planner } = session
      const call = api('desk')
      const recent = async (port) =>
        (await call('invoke', { id: 'imported', port, action: 'recent', input: {} })).output
      const waiting = async (name) => {
        const jobs = (await call('deliverypage', { status: 'waiting' })).items
        assert.equal(jobs.length, 1)
        assert.equal(jobs[0].name, name)
        assert.equal(jobs[0].input.commit, commit)
        return jobs[0].id
      }
      const approve = async (id) => {
        const decision = { id, decision: 'approve' }
        await call('decide', decision, planner, 403)
        assert.deepEqual(await call('dispatch'), [])
        await call('decide', decision)
        assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
        await call('reconcile')
      }
      await check({ call, recent, waiting, approve, planner, session })
    })
  let pending
  await launch(async ({ call, recent, waiting, approve, planner, session }) => {
    const submitted = await call(
      'plan',
      { root, inputs: { project: 'analytics' }, propose: true },
      planner,
    )
    assert.deepEqual(submitted.activationReview, { actions: [], truncated: false })
    const [proposal] = await call('proposals')
    assert.equal(proposal.review, submitted.review)
    assert.deepEqual(proposal.activationReview, {
      actions: Object.keys(actions)
        .sort()
        .map((key) => ({ key, effect: actions[key], direct: actions[key] === 'read' })),
      truncated: false,
    })
    if (signal) return openStudio(session, { signal, save, home, commit })
    const result = await call('apply', { review: submitted.review })
    assert.equal(result.resources.length, 3)
    assert.deepEqual(result.outputs.head, { project: 'analytics', commit })
    const visible = await call('actions')
    assert.equal(visible.length, 4)
    assert.deepEqual(
      Object.fromEntries(
        visible.map(({ id, port, action, effect }) => [[id, port, action].join('.'), effect]),
      ),
      actions,
    )
    assert.deepEqual(await recent('queue'), [])
    await approve(await waiting('review'))
    const tickets = await recent('queue')
    assert.equal(tickets.length, 1)
    assert.equal(tickets[0].commit, commit)
    assert.deepEqual(await recent('channel'), [])
    pending = await waiting('notify')
  })
  if (signal) return
  // Restart the Hub with fresh disposable tokens. The queued approval stays
  // attached to the same committed revision and reviewed provider inventory.
  await launch(async ({ call, recent, waiting, approve, planner }) => {
    assert.equal(await waiting('notify'), pending)
    // Change the shared provider's permissions without changing its code,
    // destination or either workflow. No consumer may approve or send now.
    const changed = structuredClone(policy)
    changed.providers['forge/work'].readOnly = []
    try {
      await writeFile(active, JSON.stringify(changed))
      const decision = { id: pending, decision: 'approve' }
      assert.match((await call('decide', decision, undefined, 400)).error, /activation/i)
      assert.match((await call('dispatch', {}, undefined, 400)).error, /activation/i)
    } finally {
      await writeFile(active, JSON.stringify(policy))
    }
    assert.equal(await waiting('notify'), pending)
    assert.deepEqual(await recent('channel'), [])
    await approve(pending)
    assert.deepEqual(await call('dispatch'), [])
    assert.equal((await recent('queue')).length, 1)
    const notices = await recent('channel')
    assert.equal(notices.length, 1)
    assert.ok(notices[0].text.includes(commit))
    const { review } = await call('plan', { destroy: true, propose: true }, planner)
    assert.equal((await call('apply', { review, confirm: 'desk' })).removed.length, 3)
  })
  assert.deepEqual((await read(output)).providers['forge/work'].actions, [])
  return {
    resources: 3,
    activationApproved: true,
    operatorAliases: Object.keys(actions).length,
    policyChangeRejected: true,
    approvals: 2,
    plannerDenied: true,
    waitingNoticeRecovered: true,
    tickets: 1,
    notices: 1,
    removed: 3,
  }
}

// Keep the tokens off stdout and the server on loopback. The operator, not
// the launcher, chooses whether to deploy and approve either delivery.
async function openStudio({ url, operator, planner, exited }, { signal, save, home, commit }) {
  const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert(page.ok && (await page.text()).includes('OrgKit'), 'A built Studio is required')
  const file = join(home, 'demo-access.txt')
  await save(
    file,
    [
      url,
      'Operator',
      operator,
      '',
      'Planner',
      planner,
      '',
      commit,
      '',
      'Sign in as Operator and open desk → Workspace operations → Proposals.',
      'Review the planner proposal within five minutes. Deployment is optional.',
      'Deliveries require two separate decisions. Reconcile after creating the ticket.',
      'Press Enter or Ctrl+C in the terminal to discard the temporary project.',
      '',
    ].join('\n'),
  )
  if (signal.aborted) return
  console.log('OrgKit Studio ' + url)
  console.log('Private login file ' + file)
  await Promise.race([once(signal, 'abort'), exited])
}
