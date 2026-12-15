// SPDX-License-Identifier: MIT
// A client of the ordinary Hub API. The server independently checks locks,
// operator identity, target bindings and outstanding work at application time.
import { resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { pathToFileURL } from 'node:url'
import { client } from '../../core/client.js'
import { checkedJSON, digest, ensure, MAX_BYTES, pretty, regularBytes, sha } from '../../core/io.js'
import { stagedUpdate } from '../../core/update.js'

const hash = /^[a-f0-9]{64}$/
const stages = ['local/teams@1.0.0', 'local/teams@1.1.0', 'local/teams@1.2.0']
const outputs = [
  ['tickets', 'forge/queue@1.0.0'],
  ['notices', 'forge/channel@1.0.0'],
]
const selection = (root) => root?.nodes?.projects?.use

// Change only the selected branch, then expose its new output. The pinned
// report alone would not include the additional ports on the private root.
export function advance(root, delta) {
  const stage = stages.indexOf(selection(root)) + 1
  ensure(stage === 1 || stage === 2, 'Expected a staged organisation with a next edition')
  ensure(
    delta.changes.length === 1 &&
      delta.changes[0].node === 'projects' &&
      delta.changes[0].to === stages[stage] &&
      delta.releases.length === 10 &&
      delta.releases.every((r) => r.kind === 'Blueprint') &&
      delta.retained.length === 8 &&
      !delta.warnings.length &&
      !delta.resources.length &&
      !delta.workflows.length &&
      !delta.bindings.length &&
      !delta.exports.length &&
      delta.pinned,
    'Unexpected edition changes',
  )
  const candidate = stagedUpdate(root, delta)
  const [prefix, contract] = outputs[stage - 1]
  for (const id of Object.keys(root.nodes.projects.inputs)) {
    const field = prefix + '-' + id
    ensure(!Object.hasOwn(candidate.exports, field) && field.length <= 48, 'Unexpected team output')
    candidate.provides[field] = contract
    candidate.exports[field] = 'projects.' + field
  }
  return candidate
}

export function checkLock(lock, root) {
  ensure(
    lock && lock.root === digest({ root, inputs: {} }),
    'Root or inputs differ from the deployment lock',
  )
  const pins = root.metadata['orgkit.dependencies'].selections
  const expected = Object.fromEntries(
    Object.entries(pins).map(([ref, { version, sha256 }]) => [ref, { version, sha256 }]),
  )
  ensure(same(lock.selections, expected), 'Release selection differs from the reviewed pins')
}

async function prepare(call, candidate, sha256) {
  ensure(
    hash.test(sha256) && sha(pretty(candidate)) === sha256,
    'Confirm the exact target blueprint digest',
  )
  const current = await call('workspace', {})
  const { root, inputs, lock, revision } = current
  const stage = stages.indexOf(selection(root)) + 1
  ensure(
    current.project === 'portfolio' &&
      current.dualControl &&
      !current.paused &&
      !current.recoveryOnly &&
      revision > 0 &&
      same(inputs, {}) &&
      (stage === 1 || stage === 2) &&
      selection(candidate) === stages[stage],
    'Expected the active preceding edition under dual control',
  )
  checkLock(lock, root)
  const delta = await call('reviewupdate', { root, updates: { projects: stages[stage] }, pin: true })
  const next = advance(root, delta)
  ensure(same(next, candidate), 'Only the reviewed release and its new team outputs may change')
  return { current, stage, delta }
}

function verify({ current, stage }, plan, sha256) {
  ensure(
    plan.revision === current.revision &&
      !plan.destroy &&
      !plan.recovery &&
      plan.protectDeliveries === true &&
      !plan.deliveryImpact?.length &&
      plan.blueprintSha256 === sha256,
    'Review changed or outstanding work is affected',
  )
  ensure(
    same(plan.lock.providers, current.lock.providers) &&
      same(plan.lock.connections, current.lock.connections),
    'Provider or destination binding changed',
  )
  const expected = new Map()
  for (const id of Object.keys(current.root.nodes.projects.inputs)) {
    const path = 'projects/' + id + '/imported/imported/'
    expected.set(path + 'repo', 'check')
    expected.set(path + 'check', 'check')
    // Resource revisions include the new aliases and their downstream dependants.
    expected.set(path + 'desk/tracker', stage === 1 ? 'update' : 'check')
    expected.set(path + 'desk/team', 'update')
  }
  for (const { id, operation } of plan.changes) {
    ensure(expected.has(id) && operation === expected.get(id), 'Unexpected resource operation')
    expected.delete(id)
  }
  ensure(!expected.size, 'Incomplete edition plan')
}

export async function proposeEdition(call, root, sha256) {
  const context = await prepare(call, root, sha256)
  const validate = (plan, proposed) => {
    ensure(plan.proposed === proposed && plan.dualControl, 'The Hub must require a separate operator')
    verify(context, plan, sha256)
    checkLock(plan.lock, root)
  }
  // The Hub enqueues a proposal immediately. Check a private plan before
  // creating anything an operator could approve, then check the new ticket.
  const preview = await call('plan', { root, propose: false })
  validate(preview, false)
  const plan = await call('plan', { root, propose: true })
  try {
    validate(plan, true)
    for (const key of ['lock', 'changes', 'workflows', 'outputs', 'steps']) {
      ensure(same(plan[key], preview[key]), 'Plan changed')
    }
  } catch {
    // Rejection requires a deployment identity. Never hide an outstanding
    // ticket from the planner or assume the planner can cancel it.
    throw Error(
      'Proposal changed during submission. Ask an operator to reject ' +
        plan.review +
        ' before trying again.',
    )
  }
  return plan
}

export async function inspectEdition(call, review, sha256) {
  const proposal = (await call('proposals', {})).find((item) => item.review === review)
  ensure(
    proposal && proposal.expires > Date.now() && same(proposal.inputs, {}),
    'Unknown, expired or changed proposal',
  )
  const context = await prepare(call, proposal.root, sha256)
  const { current, delta } = context
  ensure(
    current.actor !== proposal.actor &&
      current.permissions.includes('deploy') &&
      current.permissions.includes('deliveries'),
    'Use a separate operator with deployment and delivery permissions',
  )
  verify(context, proposal, sha256)
  checkLock(proposal.lock, proposal.root)
  const approval = digest([current.actor, current.revision, current.lock, proposal, delta.review])
  return { ...proposal, releases: delta.releases, approval }
}

export async function applyEdition(call, review, sha256, approval) {
  const verified = await inspectEdition(call, review, sha256)
  ensure(approval === verified.approval, 'Operator review changed')
  return call('apply', { review })
}

async function main(args) {
  const [action, port, subject, sha256, approval] = args
  ensure(
    ['propose', 'inspect', 'apply'].includes(action) &&
      /^[1-9][0-9]{3,4}$/.test(port) &&
      Number(port) >= 1024 &&
      Number(port) <= 65535 &&
      subject &&
      hash.test(sha256) &&
      args.length === (action === 'apply' ? 5 : 4) &&
      (action !== 'apply' || hash.test(approval)),
    'Usage: node examples/project-directory/adopt.mjs propose|inspect|apply PORT BLUEPRINT_OR_REVIEW SHA256 [APPROVAL]',
  )
  const call = client('http://127.0.0.1:' + port, 'portfolio')
  if (action === 'propose') {
    const bytes = await regularBytes(subject, MAX_BYTES, 'Expected an unchanged local candidate')
    ensure(sha(bytes) === sha256, 'Candidate file differs from its approved digest')
    const root = checkedJSON(bytes, 'Candidate')
    const { review, expires, revision, blueprintSha256 } = await proposeEdition(call, root, sha256)
    return { review, expires, revision, blueprintSha256, applied: false }
  }
  if (action === 'inspect') {
    const {
      revision,
      actor,
      changes,
      releases,
      root,
      expires,
      approval: confirmed,
    } = await inspectEdition(call, subject, sha256)
    return {
      revision,
      actor,
      review: subject,
      expires,
      sha256,
      changes,
      releases,
      outputs: Object.keys(root.exports),
      approval: confirmed,
      applied: false,
    }
  }
  const { revision, outputs, resources } = await applyEdition(call, subject, sha256, approval)
  return { revision, outputs, resourceCount: resources.length, applied: true }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
