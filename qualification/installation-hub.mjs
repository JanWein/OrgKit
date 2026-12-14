// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { withHub } from '../examples/project-transfer/operator.mjs'

// A separate operator decision activates the reviewed files. No credentials,
// action permissions or routes travel in the behavior checks or blueprint.
export async function operateProject({ runtime, home, env, read, save, output, commit, cli }) {
  const policy = await read(output)
  const root = await read('project.json')
  // An installation alone cannot authorize either write.
  cli(['plan', 'project.json', '--policy', output], /Provider action denied/)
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
        root: 'project.json',
        policy: active,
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
      operator: role(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status'],
        [
          'imported.queue.open',
          'imported.queue.recent',
          'imported.channel.post',
          'imported.channel.recent',
        ],
      ),
    },
  })
  const launch = async (check) =>
    withHub({ runtime, recipient: home, env }, 'hub.json', async ({ api, planner }) => {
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
      await check({ call, recent, waiting, approve, planner })
    })
  let pending
  await launch(async ({ call, recent, waiting, approve, planner }) => {
    const { review } = await call(
      'plan',
      { root, inputs: { project: 'analytics' }, propose: true },
      planner,
    )
    const result = await call('apply', { review })
    assert.equal(result.resources.length, 3)
    assert.deepEqual(result.outputs.head, { project: 'analytics', commit })
    assert.deepEqual(await recent('queue'), [])
    await approve(await waiting('review'))
    const tickets = await recent('queue')
    assert.equal(tickets.length, 1)
    assert.equal(tickets[0].commit, commit)
    assert.deepEqual(await recent('channel'), [])
    pending = await waiting('notify')
  })
  // Restart the Hub with fresh disposable tokens. The queued approval stays
  // attached to the same committed revision and reviewed provider inventory.
  await launch(async ({ call, recent, waiting, approve, planner }) => {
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
    approvals: 2,
    plannerDenied: true,
    waitingNoticeRecovered: true,
    tickets: 1,
    notices: 1,
    removed: 3,
  }
}
