// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkReceipts, checkStagedReceipts } from '../examples/portfolio-audit/receipts.mjs'

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const team = { id: 'billing', project: 'Billing' }
function approve(job) {
  const principal = hash(['portfolio', 'operator', job.target, 'static', 'ORGKIT_OPERATOR'])
  job.approval = hash([principal, job.id, job.signature, job.input])
}

function pair(
  number,
  { retry = false, commit = hash(number).slice(0, 40), reference = '$event' + number } = {},
) {
  const head = { project: team.project, commit }
  const text = 'Billing · Review ticket #' + number + ' opened for commit ' + commit + '.'
  const audit = []
  function job(name, action, input) {
    const id = hash([name, number])
    const record = {
      id,
      status: 'done',
      name: 'projects/billing/' + name,
      target: 'projects/billing/desk.' + action,
      signature: hash(name),
      approver: 'operator',
      input: JSON.stringify(input),
      attempts: retry ? 2 : 1,
      due: 0,
      error: '',
      checks: 0,
      started: 0,
      baseline: 0,
    }
    approve(record)
    const log = (operation, outcome) => audit.push({ target: id, operation, outcome, actor: 'operator' })
    log('approveDelivery', 'started')
    log('approveDelivery', 'succeeded')
    if (retry) {
      log('delivery', 'failed')
      log('retryDelivery', 'started')
      log('retryDelivery', 'failed')
      log('retryDelivery', 'started')
      log('retryDelivery', 'succeeded')
    }
    log('delivery', 'done')
    return record
  }
  const review = job('review', 'queue.open', head)
  const notify = job('notify', 'channel.post', { ...head, number, text })
  return {
    team,
    jobs: [review, notify],
    audit,
    attempts: [{ id: review.id, data: review.input }],
    tickets: [
      { id: review.id, request: review.input, data: JSON.stringify({ ...head, number }), emitted: 1 },
    ],
    notices: [
      { id: notify.id, request: notify.input, data: JSON.stringify({ text, reference }), emitted: 0 },
    ],
    record: { commit, number, review: review.id, notify: notify.id, reference },
  }
}

function merge(...rows) {
  const together = { team }
  for (const key of ['jobs', 'audit', 'tickets', 'notices', 'attempts'])
    together[key] = rows.flatMap((row) => row[key])
  return together
}

test('all ticket and notice records are matched by delivery and commit, including manual retries', () => {
  const pairs = Array.from({ length: 24 }, (_, i) => pair(i + 1, { retry: i === 3 }))
  pairs.push(pair(25, { commit: 'd'.repeat(64) }))
  const run = merge(...pairs)
  run.jobs.reverse()
  run.notices.reverse()
  run.audit.unshift({
    operation: 'apply',
    outcome: 'succeeded',
    actor: 'operator',
    target: 'planner@review',
  })
  run.audit.push(...pair(26).audit) // another team in the same project audit
  const expected = pairs.map((p) => p.record).sort((a, b) => a.commit.localeCompare(b.commit))
  assert.deepEqual(checkReceipts(run), expected)
  assert.equal(JSON.stringify(checkReceipts(run)), JSON.stringify(expected))
})

test('a completed delivery requires an intact operator decision and an ordered dispatch for each attempt', () => {
  for (const mutate of [
    ({ jobs }) => {
      jobs[0].approver = 'agent'
    },
    ({ jobs }) => {
      jobs[0].approval = jobs[1].approval
    },
    ({ jobs }) => {
      jobs[0].signature = hash('obsolete')
    },
    ({ jobs }) => {
      jobs[1].attempts = 0
    },
    ({ jobs }) => {
      jobs[1].attempts++
    },
    ({ jobs }) => {
      jobs[1].checks++
    },
    ({ audit }) => {
      audit[1].actor = 'agent'
    },
    ({ audit }) => {
      audit[1].outcome = 'failed'
    },
    ({ audit }) => {
      audit[2].outcome = 'done'
    },
    ({ audit }) => {
      audit[5].operation = 'approveDelivery'
    },
    ({ audit }) => {
      audit[6].actor = 'planner'
    },
    ({ audit }) => {
      audit[7].actor = 'planner'
    },
    ({ audit }) => {
      audit[7].target = hash('orphan')
    },
    ({ audit }) => audit.splice(5, 2),
    ({ audit }) => audit.unshift(...audit.splice(8)),
    ({ audit }) => audit.unshift(...audit.slice(0, 2)),
    ({ audit }) => audit.pop(),
  ]) {
    const run = pair(1, { retry: true })
    mutate(run)
    assert.throws(() => checkReceipts(run), Error, String(mutate))
  }
})

test('an unfinished, extra, reused or missing job or worker receipt blocks the entire result', () => {
  for (const status of ['waiting', 'pending', 'failed', 'checking', 'rejected', 'running']) {
    const run = pair(1)
    run.jobs[0].status = status
    assert.throws(() => checkReceipts(run), /completed deliveries/)
  }
  for (const run of [
    merge(),
    merge(pair(1), pair(1)),
    merge(pair(1), pair(2, { reference: '$event1' })),
    merge(pair(1), pair(2, { commit: pair(1).record.commit })),
  ])
    assert.throws(() => checkReceipts(run))
  for (const mutate of [
    ({ attempts }) => attempts.pop(),
    ({ attempts }) => attempts.push(attempts[0]),
    ({ attempts }) => {
      attempts[0].data = attempts[1].data
    },
    ({ attempts }) => {
      attempts[0].id = attempts[1].id
    },
    ({ attempts }) => {
      attempts[0].id = hash('uncertain')
    },
    ({ tickets }) => tickets.pop(),
    ({ notices }) => notices.push(notices[0]),
    ({ tickets }) => {
      tickets[1].id = tickets[0].id
    },
    ({ notices }) => {
      notices[0].id = hash('orphan')
    },
    ({ tickets }) => {
      tickets[0].emitted = 0
    },
    ({ notices }) => {
      notices[0].emitted = 1
    },
    ({ tickets }) => {
      tickets[0].request = tickets[1].request
    },
    ({ notices }) => {
      notices[1].data = notices[0].data
    },
    ({ tickets }) => {
      tickets[0].data = tickets[1].data
    },
    ({ tickets }) => {
      tickets[0].data = tickets[0].data.replace('"number":1', '"number":0,"number":1')
    },
  ]) {
    const run = merge(pair(1), pair(2))
    mutate(run)
    assert.throws(() => checkReceipts(run), Error, String(mutate))
  }
})

test('an internally consistent operator digest cannot legitimize another route, project or notice text', () => {
  const run = pair(1)
  run.jobs[0].target = 'projects/stock/desk.queue.open'
  approve(run.jobs[0])
  assert.throws(() => checkReceipts(run))
  for (const value of ['Stock', 'Billing · altered']) {
    const { jobs, notices, tickets, audit, attempts } = pair(2)
    for (const [index, row] of [tickets[0], notices[0]].entries()) {
      const replace = (s) => s.replaceAll(value === 'Stock' ? 'Billing' : 'Billing · Review', value)
      jobs[index].input = row.request = replace(row.request)
      row.data = replace(row.data)
      approve(jobs[index])
    }
    attempts[0].data = tickets[0].request
    assert.throws(
      () => checkReceipts({ team, jobs, notices, tickets, audit, attempts }),
      /worker receipts disagree/,
    )
  }
})

test('malformed provider rows never appear in a diagnostic', () => {
  const run = pair(7)
  run.notices[0].data = 'private-example'
  assert.throws(() => checkReceipts(run), { message: 'Invalid stored delivery or receipt' })
})

function staged(number, reviewState, notifyState, retry = false) {
  const run = pair(number, { retry })
  const { commit, review, notify, reference } = run.record
  run.record = { commit, review, reviewState }
  if (reviewState === 'done') {
    Object.assign(run.record, { number, notify, notifyState })
    if (notifyState === 'done') run.record.reference = reference
  } else {
    run.jobs.pop()
    run.audit = []
    run.attempts = []
    run.tickets = []
  }
  if (notifyState !== 'done') run.notices = []
  for (const job of run.jobs) {
    job.decision = job.id
    job.status = job.id === review ? reviewState : notifyState
    if (job.status === 'done') continue
    run.audit = run.audit.filter((row) => row.target !== job.id)
    job.attempts = 0
    job.approval = null
    if (job.status === 'waiting') {
      job.approver = ''
      job.decision = job.checks = job.baseline = job.started = null
    } else {
      for (const outcome of ['started', 'succeeded'])
        run.audit.push({ operation: 'rejectDelivery', actor: 'operator', target: job.id, outcome })
    }
  }
  return run
}

test('staged receipts report each commit exactly once and omit undelivered results', () => {
  const cases = [
    staged(1, 'waiting'),
    staged(2, 'rejected'),
    staged(3, 'done', 'waiting', true),
    staged(4, 'done', 'rejected'),
    staged(5, 'done', 'done', true),
  ]
  assert.deepEqual(checkStagedReceipts(merge()), [])
  for (const item of cases) assert.deepEqual(checkStagedReceipts(item), [item.record])
  const run = merge(...cases)
  run.jobs.reverse()
  run.tickets.reverse()
  const expected = cases.map((c) => c.record).sort((a, b) => a.commit.localeCompare(b.commit))
  assert.deepEqual(checkStagedReceipts(run), expected)
  assert.equal(JSON.stringify(checkStagedReceipts(run)), JSON.stringify(expected))
  assert.throws(() => checkReceipts(run))
})

test('only pristine waiting jobs or explicit operator rejections qualify before dispatch', () => {
  for (const status of ['waiting', 'rejected']) {
    for (const notice of [false, true]) {
      const create = () => (notice ? staged(1, 'done', status) : staged(1, status))
      const done = pair(1)
      for (const patch of [
        { status: 'pending' },
        { status: 'checking' },
        { status: 'running' },
        { status: 'failed' },
        { attempts: 1 },
        { due: 1 },
        { error: 'uncertain' },
        { approver: 'agent' },
        { decision: hash('other job') },
        { approval: hash('old approval') },
        { signature: '' },
        { checks: status === 'waiting' ? 0 : null },
        { baseline: 1 },
        { started: 1 },
        { target: 'projects/another/desk.queue.open' },
        { input: '{"private-example":' },
      ]) {
        const run = create()
        Object.assign(run.jobs.at(-1), patch)
        assert.throws(
          () => checkStagedReceipts(run),
          (e) => !e.message.includes('private-example'),
        )
      }
      const approval = create()
      const rows = done.audit.filter((row) => row.target === approval.jobs.at(-1).id)
      approval.audit.unshift(...rows.slice(0, 2))
      assert.throws(() => checkStagedReceipts(approval))
      const attempted = create()
      attempted.audit.unshift(...rows.slice(0, 2), { ...rows[2], outcome: 'failed' })
      assert.throws(() => checkStagedReceipts(attempted))
      const delivered = create()
      if (notice) delivered.notices = done.notices
      else {
        delivered.tickets = done.tickets
        delivered.attempts = done.attempts
      }
      assert.throws(() => checkStagedReceipts(delivered))
    }
  }
})

test('staged decisions require ordered rejections, explicit retries and matching approval rows', () => {
  for (const mutate of [
    ({ audit }) => audit.pop(),
    ({ audit }) => audit.splice(-2),
    ({ audit }) => audit.unshift(...audit.splice(-2)),
    ({ audit }) => audit.push(...audit.slice(-2)),
    ({ audit }) => {
      audit.at(-1).outcome = 'failed'
    },
    ({ audit }) => {
      for (const row of audit.slice(-2)) row.actor = 'agent'
    },
    ({ jobs }) => {
      jobs[1].decision = null
    },
    ({ jobs }) => {
      jobs[0].decision = null
    },
    ({ jobs }) => {
      jobs[0].approval = hash('wrong pin')
    },
    ({ jobs }) => {
      jobs[0].attempts--
    },
    ({ audit }) => audit.splice(5, 2),
    ({ audit }) => {
      audit[6].actor = 'agent'
    },
  ]) {
    const run = staged(1, 'done', 'rejected', true)
    mutate(run)
    assert.throws(() => checkStagedReceipts(run), Error, String(mutate))
  }
})

test('staged evidence rejects unmatched commits, orphan receipts and uncertain intents', () => {
  for (const mutate of [
    ({ jobs }) => jobs.pop(),
    ({ jobs }) => jobs.shift(),
    ({ jobs }) => {
      jobs[1].input = jobs[1].input.replace('Billing', 'Other')
    },
    ({ jobs }) => {
      jobs[1].input = jobs[1].input.replace('ticket #1', 'ticket #2')
    },
    ({ tickets }) => tickets.pop(),
    ({ tickets }) => {
      tickets[0].emitted = 0
    },
    ({ attempts }) => attempts.pop(),
    ({ attempts }) => {
      attempts[0].data = 'other'
    },
    ({ attempts }) => attempts.push(...pair(2).attempts),
    ({ notices }) => notices.push(...pair(2).notices),
    ({ tickets, attempts }) => {
      tickets.push(...pair(2).tickets)
      attempts.push(...pair(2).attempts)
    },
  ]) {
    const run = staged(1, 'done', 'waiting')
    mutate(run)
    assert.throws(() => checkStagedReceipts(run), Error, String(mutate))
  }
  const duplicate = merge(staged(1, 'waiting'), staged(2, 'rejected'))
  duplicate.jobs[1].input = duplicate.jobs[0].input
  assert.throws(() => checkStagedReceipts(duplicate))
  const orphan = staged(1, 'waiting')
  orphan.jobs.push(staged(1, 'done', 'waiting').jobs[1])
  assert.throws(() => checkStagedReceipts(orphan))
  const missing = staged(1, 'done', 'done')
  missing.notices = []
  assert.throws(() => checkStagedReceipts(missing))
})
