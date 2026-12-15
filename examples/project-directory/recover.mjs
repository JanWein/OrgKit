// SPDX-License-Identifier: MIT
// Recovery for the staged Gitea, CI, Issues and Matrix portfolio only.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same } from 'node:util'
import { client } from '../../core/client.js'
import { digest, ensure, pretty, sha } from '../../core/io.js'
import { checkLock } from './adopt.mjs'

const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const shared = [
  'revision',
  'commit-status',
  'queue',
  'channel',
  'gitea',
  'gitea-status',
  'gitea-issues',
  'matrix',
]
const label = 'engineering-gitea-ci-matrix'

function edition({ lock, root, inputs }) {
  ensure(root.name === 'recipient/company' && same(inputs, {}), 'Unexpected company or inputs')
  checkLock(lock, root)
  const { use, inputs: codes } = root.nodes.projects
  const match = /^local\/teams@1\.([012])\.0$/.exec(use)
  ensure(match && Object.keys(codes).length, 'Expected a staged team selection')
  const parent = '1.' + match[1] + '.0'
  const project = '1.' + (Number(match[1]) + 1) + '.0'
  const releases = [
    ['local/teams', parent],
    ['organisations/' + label, parent],
    ['departments/' + label, parent],
    ['forge/' + label, project],
    ['forge/desk-gitea-issues-matrix', project],
    ...shared.map((name) => ['forge/' + name, '1.0.0']),
  ]
  const pins = lock.selections
  ensure(
    Object.keys(pins).length === releases.length &&
      releases.every(([name, version]) => {
        const pin = pins[name + '@' + version]
        return pin?.version === version && hash(pin.sha256)
      }),
    'Unexpected release selection',
  )
  return codes
}

async function context(call) {
  const current = await call('workspace', {})
  const history = await call('history', {})
  const { revision, permissions } = current
  ensure(
    current.project === 'portfolio' &&
      current.dualControl === true &&
      permissions.includes('plan') &&
      permissions.includes('history') &&
      revision > 0 &&
      history.revisions[0]?.n === revision &&
      !!current.paused === !!history.paused,
    'Expected a deployed portfolio under dual control',
  )
  if (current.paused) {
    const attempt = history.recovery
    ensure(
      attempt?.operation === 'apply' &&
        attempt.revision === revision &&
        attempt.transfers === 0 &&
        attempt.id,
      'Only interrupted applies without transfers are supported',
    )
  } else ensure(!history.recovery, 'Recovery changed')
  return { current, history, codes: edition(current) }
}

function request({ history, current }, target) {
  if (target === 'resume') {
    ensure(current.paused && history.recovery, 'No interrupted deployment')
    return { recovery: history.recovery.id }
  }
  const revision = Number(target)
  ensure(
    Number.isSafeInteger(revision) &&
      revision > 0 &&
      String(revision) === target &&
      history.revisions.some((r) => r.n === revision) &&
      (current.paused ? revision === current.revision : revision < current.revision),
    'Choose the last committed revision while paused or a previous active revision',
  )
  return { revision }
}

function verify({ current, history, codes }, plan, source, sha256) {
  ensure(
    hash(sha256) && plan.blueprintSha256 === sha256 && sha(pretty(plan.root)) === sha256,
    'Confirm the exact target blueprint digest',
  )
  ensure(
    hash(plan.historyReview) &&
      plan.revision === current.revision &&
      plan.restoreRevision === source.revision &&
      !plan.destroy &&
      same(plan.recovery, history.recovery) &&
      (!current.paused || (plan.resuming === !!source.recovery && same(plan.originalTransfers, []))) &&
      plan.protectDeliveries === true &&
      !plan.deliveryImpact?.length,
    'Recovery review changed or outstanding work is affected',
  )
  ensure(
    same(edition(plan), codes) &&
      same(plan.lock.providers, current.lock.providers) &&
      same(plan.lock.connections, current.lock.connections) &&
      shared.every((name) => {
        const ref = 'forge/' + name + '@1.0.0'
        return same(plan.lock.selections[ref], current.lock.selections[ref])
      }),
    'Team, component, contract, provider or destination changed',
  )
  // Reconstruct the ledger commitment with the *planned* workflows. This
  // checks that both editions keep the original workflow definitions.
  const fingerprint = ({ root, inputs, lock }) =>
    digest({ root, inputs, lock, workflows: plan.workflows })
  ensure(
    fingerprint(current) === history.revisions[0].fingerprint &&
      (!source.revision ||
        fingerprint(plan) === history.revisions.find((r) => r.n === source.revision).fingerprint),
    'Saved design or workflows changed',
  )
  const paths = new Set(
    Object.keys(codes).flatMap((id) =>
      ['repo', 'check', 'desk/tracker', 'desk/team'].map(
        (path) => 'projects/' + id + '/imported/imported/' + path,
      ),
    ),
  )
  for (const { id, operation } of plan.changes)
    ensure(paths.delete(id) && ['check', 'update'].includes(operation), 'Unexpected recovery operation')
  ensure(!paths.size, 'Incomplete recovery plan')
}

async function preview(call, target, sha256) {
  const state = await context(call)
  const source = request(state, target)
  const plan = await call('plan', source)
  ensure(
    plan.proposed === false && plan.dualControl && plan.historyBound === false,
    'Use a Hub with history review support and dual control',
  )
  verify(state, plan, source, sha256)
  return { state, source, plan }
}

export async function previewRecovery(call, target, sha256) {
  return (await preview(call, target, sha256)).plan
}

export async function proposeRecovery(call, target, sha256, historyReview) {
  const { state, source, plan } = await preview(call, target, sha256)
  ensure(plan.historyReview === historyReview, 'Recovery preview changed')
  const proposed = await call('plan', { ...source, propose: true, expectedHistoryReview: historyReview })
  try {
    verify(state, proposed, source, sha256)
    ensure(
      proposed.proposed &&
        proposed.dualControl &&
        proposed.historyBound &&
        proposed.historyReview === historyReview,
      'Proposal changed',
    )
  } catch {
    throw Error('Ask an operator to reject changed proposal ' + proposed.review)
  }
  return proposed
}

export async function inspectRecovery(call, review, sha256) {
  const proposal = (await call('proposals', {})).find((p) => p.review === review)
  ensure(
    proposal && proposal.expires > Date.now() && proposal.historyBound === true,
    'Unknown, expired or unbound proposal',
  )
  const target = proposal.restoreRevision === undefined ? 'resume' : String(proposal.restoreRevision)
  const { state, source, plan } = await preview(call, target, sha256)
  const { current } = state
  ensure(
    current.actor !== proposal.actor &&
      current.permissions.includes('deploy') &&
      current.permissions.includes('deliveries'),
    'Use a separate operator with deployment and delivery permissions',
  )
  verify(state, proposal, source, sha256)
  ensure(
    same(plan.changes, proposal.changes) && same(plan.lock, proposal.lock),
    'Proposed changes differ from the operator preview',
  )
  const approval = digest([current.actor, current.revision, current.lock, proposal, plan.historyReview])
  return { ...proposal, approval }
}

export async function applyRecovery(call, review, sha256, approval) {
  const verified = await inspectRecovery(call, review, sha256)
  ensure(approval === verified.approval, 'Operator review changed')
  const result = await call('apply', { review })
  return { ...result, lock: verified.lock }
}

async function main(args) {
  const [action, port, target, sha256, confirmation] = args
  const confirm = ['propose', 'apply'].includes(action)
  ensure(
    ['preview', 'propose', 'inspect', 'apply'].includes(action) &&
      /^[1-9][0-9]{3,4}$/.test(port) &&
      Number(port) >= 1024 &&
      Number(port) <= 65535 &&
      target &&
      hash(sha256) &&
      args.length === (confirm ? 5 : 4) &&
      (!confirm || hash(confirmation)),
    'Usage: node examples/project-directory/recover.mjs preview|propose|inspect|apply PORT REVISION_OR_RESUME_OR_REVIEW SHA256 [CONFIRMATION]',
  )
  const call = client('http://127.0.0.1:' + port, 'portfolio')
  if (action === 'apply') {
    const { revision, resources, outputs, lock } = await applyRecovery(
      call,
      target,
      sha256,
      confirmation,
    )
    return { applied: true, revision, resourceCount: resources.length, outputs, lock }
  }
  const operation = { preview: previewRecovery, propose: proposeRecovery, inspect: inspectRecovery }[
    action
  ]
  const {
    revision,
    recovery,
    restoreRevision,
    historyReview,
    changes,
    lock,
    root,
    actor,
    review,
    expires,
    approval,
  } = await operation(call, target, sha256, confirmation)
  return {
    applied: false,
    revision,
    recovery,
    restoreRevision,
    sha256,
    changes,
    selections: lock.selections,
    outputs: Object.keys(root.exports),
    actor,
    ...(action === 'preview' ? { historyReview } : { review, expires, approval }),
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
