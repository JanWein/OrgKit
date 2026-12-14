// SPDX-License-Identifier: MIT
import { check, digest, fields, parseJSON } from './files.mjs'
import { rows } from './capture.mjs'
import { uuid } from './review.mjs'
import { baseline } from './stage-review.mjs'

const project = 'portfolio'

// Check the complete history, including the prefix already witnessed by the
// first examiner. Require one unambiguous planner decision and commit per stage.
export function stageLedger(db, review, prior) {
  check(
    !db.prepare('SELECT 1 FROM paused WHERE project=?').get(project) &&
      !db.prepare('SELECT 1 FROM interrupted WHERE project=?').get(project),
  )
  const reviews = prior ? [prior.review, review] : [review]
  const revisions = rows(db, 'SELECT * FROM revisions WHERE project=? ORDER BY n', 2, project)
  check(revisions.length === reviews.length)
  let desired
  for (const [index, row] of revisions.entries()) {
    const step = reviews[index]
    check(
      row.n === index + 1 &&
        row.n === step.revision &&
        row.actor === 'operator' &&
        row.fingerprint === step.desired,
    )
    desired = parseJSON(row.body)
    fields(desired, 'root', 'inputs', 'lock', 'workflows')
    check(
      digest(desired) === row.fingerprint &&
        digest(desired.lock) === step.lock &&
        baseline(desired, step.targets, step.revision) === step.base,
    )
  }
  const audit = rows(db, 'SELECT * FROM audit WHERE project=? ORDER BY n', 100000, project)
  const boundary = prior?.chain.rows ?? 0
  if (prior)
    check(boundary > 0 && boundary < audit.length && audit[boundary - 1].hash === prior.chain.head)
  let head = '',
    applied = 0,
    proposed,
    started = false,
    first
  const known = new Set(reviews.map((step) => step.proposal))
  for (const [index, { hash, ...record }] of audit.entries()) {
    const { operation, outcome, actor, target, n, at } = record
    check(n === index + 1 && record.previous === head && digest(record) === hash)
    head = hash
    if (outcome === 'denied' && target === '') continue
    const step = reviews[applied]
    if (operation === 'propose' && known.has(digest(target))) {
      check(
        step &&
          actor === 'planner' &&
          outcome === 'succeeded' &&
          uuid(target) &&
          digest(target) === step.proposal &&
          !proposed &&
          (!applied || n > boundary),
      )
      proposed = target
    }
    if (operation === 'apply') {
      check(step && proposed && target === 'planner@' + proposed && actor === 'operator')
      if (outcome === 'started') {
        check(!started && Date.parse(at) < step.expires)
        started = true
      } else {
        check(started && outcome === 'succeeded' && (!prior || applied > 0 || n <= boundary))
        first ??= index
        applied++
        started = false
        proposed = undefined
      }
    }
    if (operation === 'destroy' || (operation === 'reject' && known.has(digest(target)))) check(false)
    // A decision between a stopped checkpoint and the new deployment
    // cannot be attributed to the second approval.
    if (operation === 'delivery' || operation === 'deliveryDecision' || operation.endsWith('Delivery'))
      check(applied > 0 && (!prior || n <= boundary || applied === 2))
  }
  check(applied === reviews.length)
  return { desired, audit: audit.slice(first), revisions, chain: { rows: audit.length, head } }
}
