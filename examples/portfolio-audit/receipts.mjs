// SPDX-License-Identifier: MIT
import { isDeepStrictEqual } from 'node:util'
import { digest, hex, parseJSON } from './files.mjs'
import { validReference } from './readback.mjs'

function requireMatch(condition, message = 'Delivery and worker receipts disagree') {
  if (!condition) throw Error(message)
}

function storedJSON(text) {
  try {
    const value = parseJSON(text)
    requireMatch(JSON.stringify(value) === text)
    return value
  } catch {
    // A native parse error can quote the private request.
    throw Error('Invalid stored delivery or receipt')
  }
}

// The reference portfolio uses static Hub principals, one attempt per decision
// and synchronous ticket/notice adapters. Approval pins bind the exact input
// string stored by the Hub. Never load a bearer token to reproduce this digest.
function checkApproval(job) {
  const pin = digest(['portfolio', 'operator', job.target, 'static', 'ORGKIT_OPERATOR'])
  requireMatch(
    job.approver === 'operator' &&
      hex(job.signature) &&
      job.approval === digest([pin, job.id, job.signature, job.input]) &&
      job.checks === 0 &&
      job.baseline === 0 &&
      job.started === 0,
    'Delivery approval does not match the operator and job',
  )
}

// A pristine request has no delivery_checks row. A rejection inserts a row
// and clears the approval even after a dispatch. Only a rejection before any
// approval or attempt is conclusive here.
function checkUndispatched(job) {
  const waiting = job.status === 'waiting'
  requireMatch(
    hex(job.signature) &&
      job.attempts === 0 &&
      job.approver === (waiting ? '' : 'operator') &&
      job.approval === null &&
      job.decision === (waiting ? null : job.id) &&
      [job.checks, job.baseline, job.started].every((v) => v === (waiting ? null : 0)),
    'Expected a pristine request or a rejection before dispatch',
  )
}

// The caller verifies the audit chain and supplies the rows of this deployment
// in sequence. A denied retry can appear between failure and a valid retry.
function decisions(jobs, audit, staged) {
  const traces = new Map()
  for (const job of jobs) {
    const done = job.status === 'done'
    requireMatch(
      hex(job.id) &&
        !traces.has(job.id) &&
        (done
          ? Number.isSafeInteger(job.attempts) && job.attempts > 0
          : staged && (job.status === 'waiting' || job.status === 'rejected')) &&
        job.due === 0 &&
        job.error === '',
      staged ? 'Unknown or unresolved delivery' : 'Expected distinct, completed deliveries',
    )
    if (done) {
      if (staged) requireMatch(job.decision === job.id)
      checkApproval(job)
    } else checkUndispatched(job)
    const state = done ? 'approveDelivery' : job.status === 'waiting' ? 'waiting' : 'rejectDelivery'
    traces.set(job.id, { state, attempts: 0 })
  }
  const order = (valid) => requireMatch(valid, 'Missing or inconsistent delivery audit history')
  for (const [index, row] of audit.entries()) {
    const trace = traces.get(row.target)
    if (!trace) continue
    const { operation, outcome, actor } = row
    if (operation === 'delivery') {
      order(actor === 'operator' && !trace.open && trace.state === 'delivery')
      order(outcome === 'done' || outcome === 'failed')
      trace.attempts++
      trace.state = outcome === 'failed' ? 'retryDelivery' : 'done'
      trace.end = index
      continue
    }
    order(['approveDelivery', 'retryDelivery', 'rejectDelivery', 'deliveryDecision'].includes(operation))
    if (outcome === 'started') {
      order(!trace.open)
      trace.open = { actor, operation, index }
      continue
    }
    order(trace.open && trace.open.actor === actor && trace.open.operation === operation)
    if (outcome !== 'failed') {
      order(outcome === 'succeeded' && actor === 'operator' && operation === trace.state)
      trace.first ??= trace.open.index
      trace.state = operation === 'rejectDelivery' ? 'rejected' : 'delivery'
    }
    delete trace.open
  }
  for (const job of jobs) {
    const trace = traces.get(job.id)
    order(!trace.open && trace.state === job.status && trace.attempts === job.attempts)
  }
  return traces
}

function indexReceipts(rows, emitted) {
  const result = new Map()
  for (const row of rows) {
    requireMatch(hex(row.id) && !result.has(row.id) && row.emitted === emitted)
    result.set(row.id, row)
  }
  return result
}

// Read the entire local receipt tables, including records beyond the adapters'
// 20-item recent views. The caller verifies events, epochs and destinations.
function collect({ team, jobs, audit, tickets, notices, attempts }, staged) {
  const traces = decisions(jobs, audit, staged)
  const issues = indexReceipts(tickets, 1)
  const messages = indexReceipts(notices, 0)
  // The Gitea writer records one intent immediately before POST. An uncertain
  // result allows readback only, so a retry never adds a second intent.
  const intents = new Map(attempts.map(({ id, data }) => [id, data]))
  requireMatch(
    intents.size === attempts.length &&
      attempts.length === tickets.length &&
      tickets.every(({ id, request }) => intents.get(id) === request),
    'Gitea attempt log does not match the ticket receipts',
  )
  const numbers = new Set()
  const references = new Set()
  const pairs = new Map()
  const prefix = 'projects/' + team.id
  for (const job of jobs) {
    const review = job.name === prefix + '/review'
    requireMatch(review || job.name === prefix + '/notify')
    requireMatch(job.target === prefix + (review ? '/desk.queue.open' : '/desk.channel.post'))
    const receipts = review ? issues : messages
    const row = receipts.get(job.id)
    const done = job.status === 'done'
    requireMatch(typeof job.input === 'string' && (done ? row?.request === job.input : !row))
    if (done) receipts.delete(job.id)
    const input = storedJSON(job.input)
    const data = done ? storedJSON(row.data) : undefined
    const commit = input?.commit
    requireMatch(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
    const pair = pairs.get(commit) ?? { commit }
    const head = { project: team.project, commit }
    const number = review ? data?.number : input.number
    if (done || !review) {
      requireMatch(
        Number.isSafeInteger(number) && number > 0 && (!pair.number || pair.number === number),
      )
      pair.number = number
    }
    if (review) {
      requireMatch(!pair.review && isDeepStrictEqual(input, head))
      pair.review = job.id
      pair.reviewState = job.status
      if (done) {
        requireMatch(!numbers.has(number) && isDeepStrictEqual(data, { ...head, number }))
        numbers.add(number)
      }
    } else {
      const text = team.project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
      requireMatch(!pair.notify && isDeepStrictEqual(input, { ...head, number, text }))
      pair.notify = job.id
      pair.notifyState = job.status
      if (done) {
        const reference = data?.reference
        requireMatch(validReference(reference) && !references.has(reference))
        requireMatch(isDeepStrictEqual(data, { text, reference }))
        references.add(reference)
        pair.reference = reference
      }
    }
    pairs.set(commit, pair)
  }
  requireMatch(!issues.size && !messages.size)
  const records = []
  for (const { commit, review, reviewState, number, notify, notifyState, reference } of pairs.values()) {
    requireMatch(
      review &&
        (reviewState === 'done'
          ? notify && (notifyState === 'waiting' || traces.get(review).end < traces.get(notify).first)
          : !notify),
      staged
        ? 'A ticket must complete before its notice can be decided'
        : 'A ticket must complete before its notice is approved',
    )
    const record = { commit, review, reviewState }
    if (reviewState === 'done') Object.assign(record, { number, notify, notifyState })
    if (notifyState === 'done') record.reference = reference
    records.push(record)
  }
  return records.sort((a, b) => (a.commit < b.commit ? -1 : 1))
}

export function checkStagedReceipts(evidence) {
  return collect(evidence, true)
}

export function checkReceipts(evidence) {
  const { tickets, notices, jobs } = evidence
  requireMatch(
    tickets.length > 0 && tickets.length === notices.length && jobs.length === tickets.length * 2,
    'Expected a complete ticket and notice for every delivery pair',
  )
  return collect(evidence, false).map(({ commit, number, review, notify, reference }) => ({
    commit,
    number,
    review,
    notify,
    reference,
  }))
}
