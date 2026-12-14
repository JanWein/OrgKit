// SPDX-License-Identifier: MIT
import { isDeepStrictEqual as same } from 'node:util'
import { check, digest, fields, hex } from './files.mjs'
import { changesFor, checkTeams, uuid, validateDesired } from './review.mjs'

const type = 'orgkit/portfolio-stage-review-v1'
const rootRef = 'forge/live-portfolio@'

export function selection(targets, revision) {
  fields(targets, 'teams', 'initial', 'publisher', 'versions')
  const { teams, initial, publisher, versions } = targets
  checkTeams(teams)
  fields(versions, '0.9.0', '1.0.0')
  check(hex(publisher) && Object.values(versions).every(hex) && versions['0.9.0'] !== versions['1.0.0'])
  check(Array.isArray(initial) && initial.length && initial.length < teams.length)
  const first = teams.filter(({ id }) => initial.includes(id))
  check(first.length === initial.length && (revision === 1 || revision === 2))
  return { first, active: revision === 1 ? first : teams, version: revision === 1 ? '0.9.0' : '1.0.0' }
}

const entries = (obj) =>
  Object.keys(obj)
    .sort()
    .map((key) => [key, obj[key]])
export const connectionDigest = (connections) => digest(entries(connections))

// Keep the ten shared package pins, adapter identities, prior connections and
// workflow bindings fixed. New projects may add leaves but cannot retarget old jobs.
export function baseline(desired, targets, revision) {
  const { active, first, version } = selection(targets, revision)
  const { lock, workflows } = desired
  validateDesired(desired, active, version)
  check(lock.selections[rootRef + version].sha256 === targets.versions[version])
  const retained = (path) => targets.initial.includes(path.split('/')[1])
  return digest([
    entries(lock.selections).filter(([ref]) => ref !== rootRef + version),
    entries(lock.providers),
    entries(lock.connections).filter(([path]) => retained(path)),
    first.map(({ id }) =>
      ['review', 'notify'].map((name) =>
        workflows.find((rule) => rule.name === 'projects/' + id + '/' + name),
      ),
    ),
  ])
}

function predecessor(prior) {
  if (!prior) return null
  const { sha256, signer, checkpoint } = prior
  check(
    hex(sha256) &&
      hex(signer) &&
      checkpoint.review.revision === 1 &&
      signer !== checkpoint.review.targets.publisher,
  )
  return { sha256, signer }
}

export function checkStageReview(review, prior) {
  fields(
    review,
    'apiVersion',
    'revision',
    'targets',
    'proposal',
    'expires',
    'desired',
    'lock',
    'base',
    'previous',
  )
  const { apiVersion, revision, targets, proposal, expires, desired, lock, base, previous } = review
  check(
    apiVersion === type &&
      revision === (prior ? 2 : 1) &&
      [proposal, desired, lock, base].every(hex) &&
      Number.isSafeInteger(expires) &&
      expires > 0 &&
      same(previous, predecessor(prior)),
  )
  if (prior) {
    const before = prior.checkpoint.review
    check(
      same(targets, before.targets) &&
        base === before.base &&
        proposal !== before.proposal &&
        desired !== before.desired &&
        lock !== before.lock,
    )
  }
  return selection(targets, revision)
}

export function prepareStage(input, targets, prior) {
  if (Array.isArray(input)) check(input.length === 1)
  const proposal = Array.isArray(input) ? input[0] : input
  fields(
    proposal,
    'actor',
    'review',
    'destroy',
    'revision',
    'expires',
    'changes',
    'root',
    'inputs',
    'lock',
    'workflows',
  )
  const { actor, review, destroy, expires, changes, root, inputs, lock, workflows } = proposal
  const revision = prior ? 2 : 1
  const { active, first } = selection(targets, revision)
  check(
    actor === 'planner' &&
      uuid(review) &&
      destroy === false &&
      proposal.revision === revision - 1 &&
      Number.isSafeInteger(expires) &&
      expires > Date.now(),
  )
  const expected = changesFor(active)
  const retained = new Set(prior ? changesFor(first).map((c) => c.id) : [])
  for (const step of expected) if (retained.has(step.id)) step.operation = 'check'
  check(
    Array.isArray(changes) &&
      changes.length === expected.length &&
      expected.every((step) =>
        same(
          changes.find((item) => item.id === step.id),
          step,
        ),
      ),
  )
  // Stage one reserves connection references even for inactive teams.
  // At expansion compare all of them before recommending any approval.
  if (prior) check(connectionDigest(lock.connections) === prior.checkpoint.connections)
  const desired = { root, inputs, lock, workflows }
  const result = {
    apiVersion: type,
    revision,
    targets,
    proposal: digest(review),
    expires,
    desired: digest(desired),
    lock: digest(lock),
    base: baseline(desired, targets, revision),
    previous: predecessor(prior),
  }
  checkStageReview(result, prior)
  return result
}
