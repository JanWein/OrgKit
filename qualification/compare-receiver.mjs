// SPDX-License-Identifier: MIT
// Two teams share the Git and chat releases. Each has a separate ticket
// implementation and all six resources keep their own local state.
import assert from 'node:assert/strict'
import { prepareReceiver } from './project-receiver.mjs'

const providers = {
  'forge/git': [['imported/repo-a', 'imported/repo-b'], 'head', 'revision', 'current'],
  'issues/tickets': [['imported/desk/tracker'], 'queue', 'queue', 'recent', 'open'],
  'partner/tickets': [['imported/tracker'], 'queue', 'queue', 'recent', 'open'],
  'chat/channel-log': [['imported/desk/team', 'imported/team'], 'channel', 'channel', 'recent', 'post'],
}
const adapters = {
  'forge/git': 'localgit/reader@1.0.0',
  'issues/tickets': 'localqueue/issues@1.0.0',
  'partner/tickets': 'partner/reader@1.0.0',
  'chat/channel-log': 'localchat/messages@1.0.0',
}

function team(key, project, commit, queue, channel) {
  const head = { project, commit }
  const ticket = { ...head, number: 1 }
  const text = project + ' · Review ticket #1 opened for commit ' + commit + '.'
  const review = {
    name: 'imported/review-' + key,
    on: 'imported/repo-' + key + '.head.changed',
    target: queue + '.queue.open',
    input: head,
  }
  const notify = {
    name: 'imported/notify-' + key,
    on: queue + '.queue.created',
    target: channel + '.channel.post',
    input: { ...ticket, text },
  }
  async function check(recent, opened, posted) {
    assert.deepEqual(await recent('queue', queue), opened ? [ticket] : [])
    const notices = posted ? [{ text, reference: 'local-' + posted.id }] : []
    assert.deepEqual(await recent('channel', channel), notices)
  }
  return { key, head, review, notify, check }
}

function checkSelection(plan, proofs, teams, rules) {
  for (const proof of proofs) {
    const peer = proof.provider === 'partner/tickets'
    assert.equal(proof.cases, 2)
    assert.equal(proof.suiteSource.target, proof.component + '#' + proof.port)
    assert.equal(proof.suiteSource.harness, peer ? 'peer/queue@1.0.0' : 'checks/project@1.0.0')
    assert.equal(proof.suiteSource.port, peer ? 'inbox' : proof.port)
  }
  const queues = proofs.filter((p) => p.port === 'queue')
  assert.equal(queues.length, 2)
  assert.equal(queues[0].suite, queues[1].suite)
  assert.notEqual(queues[0].review, queues[1].review)
  assert.notEqual(queues[0].suiteSource.signer, queues[1].suiteSource.signer)
  const outputs = {}
  const step = (id) => plan.steps.find((s) => s.id === id)
  for (const { key, head } of teams) {
    const prefix = key === 'a' ? 'imported/desk/' : 'imported/'
    const repo = 'imported/repo-' + key
    const tracker = prefix + 'tracker'
    const channel = prefix + 'team'
    const leaf = (id, port) => ({ id, port, contract: step(id).provides[port] })
    outputs['head-' + key] = leaf(repo, 'head')
    outputs['queue-' + key] = leaf(tracker, 'queue')
    outputs['channel-' + key] = leaf(channel, 'channel')
    assert.deepEqual(step(repo).inputs, { project: head.project })
    assert.deepEqual(step(tracker).bindings, { head: outputs['head-' + key] })
    assert.deepEqual(step(channel).bindings, { queue: outputs['queue-' + key] })
  }
  assert.deepEqual(plan.outputs, outputs)
  for (const rule of rules) {
    const flow = plan.workflows.find((w) => w.name === rule.name)
    assert.equal(flow.on, rule.on)
    assert.equal(flow.invoke, rule.target)
  }
}

async function waiting(call, ...rules) {
  const jobs = (await call('deliveries')).filter((j) => j.status === 'waiting')
  assert.equal(jobs.length, rules.length)
  assert.deepEqual(await call('dispatch'), [])
  return rules.map(({ name, target, input }) => {
    const job = jobs.find((j) => j.name === name)
    assert.equal(job.target, target)
    assert.equal(job.obsolete, false)
    assert.equal(job.attempts, 0)
    assert.deepEqual(job.input, input)
    return job
  })
}

export async function operatePair({ runtime, recipient, checks, checkoutFile, commit, python }) {
  let phase = 'verified installation and activation'
  try {
    const a = team('a', 'Billing', commit, 'imported/desk', 'imported/desk')
    const b = team('b', 'Stock', commit, 'imported/tracker', 'imported/team')
    const rules = [a.review, a.notify, b.review, b.notify]
    const routes = Object.fromEntries(rules.map((r) => [r.on + '->' + r.target, 'review']))
    const actions = rules.flatMap(({ target }) => [target, target.replace(/\.(open|post)$/, '.recent')])
    const { launch, deploy, plan, checkedAdapterFiles, proofs } = await prepareReceiver(
      { runtime, recipient, checks, checkoutFile, commit },
      { providers, adapters, python, routes, actions },
    )
    checkSelection(plan, proofs, [a, b], rules)
    phase = 'project deployment and separate ticket approvals'
    const { reviews, pending } = await launch(async ({ call, planner, recent, approve }) => {
      const { outputs } = await deploy(call, planner)
      assert.deepEqual(outputs['head-a'], a.head)
      assert.deepEqual(outputs['head-b'], b.head)
      await a.check(recent, false)
      await b.check(recent, false)
      const reviews = await waiting(call, a.review, b.review)
      await approve(reviews[0])
      await a.check(recent, true)
      await b.check(recent, false)
      const [, remaining] = await waiting(call, a.notify, b.review)
      assert.equal(remaining.id, reviews[1].id)
      await approve(remaining)
      await a.check(recent, true)
      await b.check(recent, true)
      return { reviews, pending: await waiting(call, a.notify, b.notify) }
    })
    phase = 'restart and separate team approvals'
    await launch(async ({ call, recent, approve }) => {
      assert.deepEqual(await waiting(call, a.notify, b.notify), pending)
      // Reverse approval order to check that each notice stays with its team.
      await approve(pending[1])
      await b.check(recent, true, pending[1])
      await a.check(recent, true)
      assert.deepEqual(await waiting(call, a.notify), [pending[0]])
      await approve(pending[0])
      await call('reconcile')
      assert.deepEqual(await call('dispatch'), [])
      const jobs = await call('deliveries')
      const ids = [...reviews, ...pending].map((j) => j.id)
      assert.equal(new Set(ids).size, 4)
      assert.deepEqual(jobs.map((j) => j.id).sort(), ids.sort())
      assert(jobs.every((j) => j.status === 'done' && j.attempts === 1 && j.approver === 'operator'))
      await a.check(recent, true, pending[0])
      await b.check(recent, true, pending[1])
    })
    return {
      checks: 4,
      checkedAdapterFiles,
      activationChecked: true,
      plannerDenied: true,
      restarted: true,
      approvals: 4,
      tickets: 2,
      notices: 2,
      duplicatesAfterReconcile: 0,
    }
  } catch (error) {
    const line = error.stack?.match(/(project|compare)-receiver\.mjs:(\d+):/)
    throw Error(
      'Comparison receiver failed at ' + phase + (line ? ' (' + line[1] + ' line ' + line[2] + ')' : ''),
    )
  }
}
