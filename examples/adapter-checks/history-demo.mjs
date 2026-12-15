// SPDX-License-Identifier: MIT
// Opt-in local qualification, never a deployment command for third-party code.
// Approving this trial permits automatic decisions for its disposable data only.
import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { compare } from './compare.mjs'
import { exportHistory } from './history-export.mjs'
import { runtime } from './checks.mjs'
import { handoff } from './handoff.mjs'
import { exerciseHistory } from './history-hub.mjs'
import { historyLayers } from './history-layers.mjs'
import { approvedHandoff, publishChannels, selectReviewers } from './history-publish.mjs'
import { digest, ensure, file, read, sha } from './json.mjs'
import { reviewerError } from './reviewer-policy.mjs'

const usage = 'node history-demo.mjs [--export NEW_DIRECTORY] [--approve PREVIEW_SHA256]'
const changed = 'Review the current history trial and supply its exact approval digest'
const settings = 'Use a separate test environment without operator revocation or reviewer settings'
let phase = 'preview'

// The automatic trial also runs tools and generated SDK code from the runtime.
// Independently pin every entry of the published 1.36.0 tree, including dependencies.
// The operator must keep the kit and all search paths private throughout the trial.
const runtimeInventory = 'a6150e0d3a57b9a3c47f82bf36f002fbecb58698c57b21f0b0dacd44c19df58e'
const runtimeError =
  'Use a clean extracted OrgKit 1.36.0 runtime. The file inventory differs from the published ZIP.'

function checkRuntime() {
  try {
    assert.ok(lstatSync(runtime).isDirectory())
    assert.equal(readdirSync(runtime).length, 29)
    const paths = []
    function walk(prefix = '', depth = 0) {
      assert.ok(depth < 32)
      for (const entry of readdirSync(join(runtime, prefix), { withFileTypes: true })) {
        const key = prefix + entry.name
        if (entry.isDirectory()) walk(key + '/', depth + 1)
        else {
          assert.ok(entry.isFile() && paths.length < 4918)
          paths.push(key)
        }
      }
    }
    walk()
    assert.equal(paths.length, 4918)
    const inventory = paths
      .sort()
      .map((key) => {
        const path = join(runtime, key)
        const info = lstatSync(path)
        assert.ok(info.isFile() && info.nlink === 1 && info.size <= 1048576)
        return sha(readFileSync(path)) + '  ' + key + '\n'
      })
      .join('')
    assert.equal(sha(inventory), runtimeInventory)
  } catch {
    throw Error(runtimeError)
  }
}

async function destination(value) {
  const path = resolve(value)
  const name = basename(path)
  ensure(name && (process.platform !== 'win32' || !/[:. ]$|:/.test(name)), usage)
  const target = join(await realpath(dirname(path)), name)
  const exists = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  ensure(!exists, 'Choose a new export directory')
  return target
}

async function proposal(out) {
  const sources = {}
  for (const name of [
    'compare.mjs',
    'history-export.mjs',
    'history.json',
    'history-reference.json',
    'history-channel.mjs',
    'history-channel.py',
    'history-suite.mjs',
    'history-publish.mjs',
    'history-demo.mjs',
    'history-hub.mjs',
    'history-cutover.mjs',
    'history-layers.mjs',
    'channel.json',
    'desk.json',
    'project.json',
    'checks.mjs',
    'json.mjs',
    'proof.mjs',
    'invoke.mjs',
    'git.mjs',
    'suite.mjs',
    'demo.mjs',
    'handoff.mjs',
    'stage.mjs',
    'source.mjs',
    'team.mjs',
    'reviewer-policy.mjs',
  ])
    sources[name] = sha(await file(new URL(name, import.meta.url)))
  const pkg = await read(join(runtime, 'package.json'))
  assert.equal(pkg.name, 'orgkit')
  assert.equal(pkg.version, '1.36.0')
  const details = {
    ...(out && {
      export: {
        destination: out,
        content: 'Eight definition-only transfers with test keys, trust and checksums',
      },
    }),
    runtime: pkg.version,
    requiredRuntimeInventory: runtimeInventory,
    sources,
    scope:
      'Single operator. Native Node.js and Python code. Temporary Git, SQLite and loopback Hub. No external service accounts.',
    from: 'acme/channel@1.1.0',
    to: 'partner/channel@1.1.0',
    resource: 'division/project/desk/team',
    port: 'history',
    contract: 'records/channel-history@1.0.0',
    project: 'engineering',
    editions: ['company/engineering@1.0.0', 'company/engineering@1.1.0'],
    permissions: {
      'forge/git': ['revision#current'],
      'forge/tickets': ['queue#recent', 'queue#open'],
      'acme/channel': ['channel#recent', 'channel#post'],
      'partner/channel': ['channel#recent', 'channel#post'],
    },
    additionalGrants: {
      durableApply: ['forge/git', 'forge/tickets', 'acme/channel', 'partner/channel'],
      migrate: ['records/channel-history@1.0.0'],
      migrationRoutes: 'Only the named resource, port and signed releases from this plan',
      secretFiles: {
        'forge/git': { REPOSITORY: 'Path to a disposable local checkout created by the trial' },
      },
    },
    automaticTestActions: [
      'generate separate temporary keys, publish and sign the history interface',
      'run the channel suite on both committed starters and endorse both reports',
      'publish two signed teams, projects, divisions and organisations',
      'approve both receipts, stage code and authorize the Git, ticket and channel providers',
      'deploy, hold the change during a pending delivery and approve two tickets and two notices',
      'transfer the retained history via a temporary operator draft and confirm the signed destination',
      'restart the Hub, verify the original receipt and remove the disposable deployment',
      'withdraw the first reviewer and re-evaluate both handoffs',
    ],
  }
  return { ...details, approval: digest(details) }
}

async function trial(root, plan) {
  phase = 'adapter conformance and publication'
  const { catalog, editions, reviewers } = await publishChannels(root, plan.sources)
  phase = 'layered publication'
  const layers = await historyLayers({ root, catalog, editions })
  phase = 'signed update review'
  const { update, comparison } = await compare(...layers.editions)
  assert.equal(update.resources.length, 1)
  assert.deepEqual(update.warnings, ['provider-changed', 'signer-changed'])
  assert.equal(update.retained.length, 6)
  const [change] = update.resources
  assert.equal(change.id, 'source/' + plan.resource)
  assert.equal(change.before.ref, plan.from)
  assert.equal(change.after.ref, plan.to)
  assert.deepEqual(change.fields, ['release', 'provider'])
  assert.deepEqual(update.bindings, [])
  assert.deepEqual(update.workflows, [])
  assert.deepEqual(update.exports, [])
  const inputs = []
  const audits = []
  for (const [index, entry] of layers.editions.entries()) {
    phase = 'receipt ' + (index + 1)
    const { blueprint, transfer, trust, sha256, counts } = entry
    const stage = join(root, 'stage-' + index)
    const { options, review } = editions[index]
    const intake = { ...options, phase: 'receive', stage, transfer, trust, sha256 }
    const result = await approvedHandoff(intake)
    assert.equal(result.stagedVerified, true)
    assert.equal(result.transfer.root, plan.editions[index])
    assert.equal(result.transfer.teamDigest, review)
    assert.equal(result.transfer.definitions, 11)
    assert.equal(result.component, index ? plan.to : plan.from)
    assert.equal(result.evidence.steps, 32)
    assert.deepEqual(counts, [7, 9, 10, 11])
    inputs.push({
      blueprint,
      policy: options.policy,
      stage,
      publication: result.publication,
      installation: result.installation,
    })
    audits.push({ ...intake, phase: 'audit', received: result.approval })
  }
  assert.notEqual(inputs[0].publication.adapterSigner, inputs[1].publication.adapterSigner)
  assert.notEqual(inputs[0].publication.componentSigner, inputs[1].publication.componentSigner)
  const checked = [0, 0]
  async function recheck(index) {
    const result = await handoff(audits[index])
    assert.equal(result.reviewerPolicy.sha256, process.env.ORGKIT_REVIEWER_POLICY_SHA256)
    assert.equal(result.evidence.verifier, reviewers[index])
    assert.equal(result.stagedVerified, true)
    assert.equal(result.receivedMatched, true)
    assert.deepEqual(result.publication, inputs[index].publication)
    checked[index]++
  }
  phase = 'migration'
  const run = join(root, 'hub')
  await mkdir(run, { mode: 0o700 })
  assert.deepEqual(await proposal(plan.export?.destination), plan)
  checkRuntime()
  const observed = await exerciseHistory({
    root: run,
    catalog: layers.catalog,
    editions: inputs,
    recheck,
  })
  assert.ok(checked.every((n) => n >= 2))
  phase = 'reviewer withdrawal'
  await selectReviewers(join(root, 'withdrawn.json'), [reviewers[1]], [reviewers[0]])
  await assert.rejects(recheck(0), { message: reviewerError })
  await recheck(1)
  phase = 'definition export'
  let output
  if (plan.export) {
    const target = plan.export.destination
    ensure((await destination(target)) === target, changed)
    output = await exportHistory(layers, target)
  }
  return {
    ...(output && { export: output }),
    comparison,
    updateReview: update.review,
    approval: plan.approval,
    executed: true,
    stages: inputs.length,
    checks: [32, 32],
    transfers: layers.editions.map((e) => e.counts),
    ...observed,
    withdrawnBlocked: true,
    activeReceiptMatched: true,
    receiptChecks: checked,
    independentOperators: false,
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--help') return { usage }
  let out
  if (args[0] === '--export') {
    const [_, value] = args.splice(0, 2)
    ensure(value?.trim() && !value.startsWith('-'), usage)
    out = await destination(value)
  }
  ensure(
    !args.length || (args.length === 2 && args[0] === '--approve' && /^[a-f0-9]{64}$/.test(args[1])),
    usage,
  )
  ensure(
    process.env.ORGKIT_REVOCATIONS === undefined &&
      process.env.ORGKIT_REVIEWER_POLICY === undefined &&
      process.env.ORGKIT_REVIEWER_POLICY_SHA256 === undefined,
    settings,
  )
  const plan = await proposal(out)
  if (!args.length) return { ...plan, executed: false, providerGrantsAdded: 0 }
  ensure(plan.approval === args[1], changed)
  checkRuntime()
  const root = await mkdtemp(join(tmpdir(), 'channel-switch-'))
  try {
    return await trial(root, plan)
  } finally {
    delete process.env.ORGKIT_REVIEWER_POLICY
    delete process.env.ORGKIT_REVIEWER_POLICY_SHA256
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

main()
  .then((result) => console.log(JSON.stringify(result, null, 2)))
  .catch((error) => {
    const line = error.stack?.match(/(history-[a-z]+|team|handoff|stage|checks)\.mjs:(\d+):/)
    const detail = line ? ' (' + line[1] + ' line ' + line[2] + ')' : ''
    const known =
      [usage, changed, settings, runtimeError, reviewerError, 'Choose a new export directory'].includes(
        error.message,
      ) ||
      /^(Case [a-z0-9-]+, step [a-z0-9-]+ |Channel history trial failed at history-)/.test(error.message)
    console.error(known ? error.message : 'Channel change failed during ' + phase + detail)
    process.exitCode = 1
  })
