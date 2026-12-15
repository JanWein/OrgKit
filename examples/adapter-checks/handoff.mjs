// SPDX-License-Identifier: MIT
// An operator-controlled bridge between a behavioral proof, the catalog and
// a signed team. No signing key, provider endpoint or deploy command is used.
import { lstat, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { cli, prepare, publication, runtime } from './checks.mjs'
import { digest, ensure, file, parse, read, sha } from './json.mjs'
import { verify } from './proof.mjs'
import { reviewerError, reviewerPolicy } from './reviewer-policy.mjs'
import { saveSource, sourcePlan } from './source.mjs'
import { checkStage, stageReviewed } from './stage.mjs'
import { checkTeamTransfer, designTeam, teamBytes } from './team.mjs'

const shared = ['policy', 'commit', 'evidence', 'public-key', 'fingerprint']
const team = ['team', 'adapter']
const receive = [...team, 'transfer', 'trust', 'sha256', 'stage']
const required = {
  source: ['source', 'license', 'out'],
  team: [...team, 'out'],
  receive,
  audit: receive,
}
const usage = [
  'node handoff.mjs PHASE PROJECT SUITE --policy POLICY --commit FULL_OID --evidence PROOF',
  '  --public-key KEY --fingerprint EXPECTED_SHA256 [--container IMAGE@sha256:DIGEST]',
  '  source   --source HTTPS_URL --license ID --out NEW_DIR',
  '  team     --team NAME@VERSION --adapter NAME@VERSION --out NEW_FILE',
  '  receive  --team NAME@VERSION --adapter NAME@VERSION --transfer FILE --sha256 DIGEST --trust POLICY [--part] --stage NEW_DIR',
  '  audit    same as receive, with an existing stage [--received ORIGINAL_APPROVAL]',
  'Preview first. To save source, team or staged code repeat with --approve DIGEST.',
  'Optional operator controls: ORGKIT_REVIEWER_POLICY and ORGKIT_REVIEWER_POLICY_SHA256.',
  'No adapter is run. Read HANDOFF.md before granting rights separately.',
].join('\n')
const hash = /^[a-f0-9]{64}$/

export function argumentsFor(argv) {
  const [phase, project, suite, ...args] = argv
  ensure(
    Object.hasOwn(required, phase) &&
      project &&
      suite &&
      !project.startsWith('-') &&
      !suite.startsWith('-'),
    usage,
  )
  const fields = [...shared, ...required[phase]]
  const names = [...fields, 'container', ...(phase === 'audit' ? ['received'] : ['approve'])]
  let parsed
  try {
    parsed = parseArgs({
      args,
      tokens: true,
      options: {
        ...Object.fromEntries(names.map((k) => [k, { type: 'string' }])),
        ...(required[phase] === receive && { part: { type: 'boolean' } }),
      },
    })
  } catch {
    throw Error(usage)
  }
  const { tokens, values } = parsed
  ensure(
    tokens.length === Object.keys(values).length &&
      fields.every((k) => Object.hasOwn(values, k)) &&
      Object.values(values).every((v) => v === true || (v.trim() && !v.startsWith('-'))) &&
      ['fingerprint', 'approve', 'sha256', 'received'].every(
        (k) => !Object.hasOwn(values, k) || hash.test(values[k]),
      ) &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(values.commit),
    usage,
  )
  return { phase, project, suite, ...values }
}

async function destination(options) {
  const path = resolve(options.stage ?? options.out)
  const parent = await realpath(dirname(path))
  const name = basename(path)
  ensure(
    name && (process.platform !== 'win32' || !/[:. ]$|:/.test(name)),
    'Choose a regular output name',
  )
  const target = join(parent, name)
  const rel = relative(await realpath(options.project), target)
  ensure(
    isAbsolute(rel) || rel.startsWith('..' + sep),
    'Keep the destination outside the source repository',
  )
  const existing = await lstat(target).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  ensure(
    options.phase === 'audit' ? existing?.isDirectory() : !existing,
    'Choose a fresh output or an existing audit stage',
  )
  return target
}

async function grantFree(path) {
  const bytes = await file(path)
  ensure(isDeepStrictEqual(parse(bytes).providers, {}), 'Use an operator policy with providers: {}')
  return sha(bytes)
}

async function policies(options) {
  const baseline = process.env.ORGKIT_REVOCATIONS
  return {
    policy: await grantFree(options.policy),
    ...(options.trust && { trust: await grantFree(options.trust) }),
    ...(baseline !== undefined && { revocations: sha(await file(baseline)) }),
  }
}

function separate(reviewer, signers) {
  ensure(!signers.includes(reviewer), 'Choose a reviewer distinct from the participating publishers')
}

export async function handoff(options) {
  const { phase, project, suite, policy, evidence, fingerprint, commit, container, approve } = options
  const reviewer = await reviewerPolicy(fingerprint)
  const path = await destination(options)
  const pins = await policies(options)
  const prepared = await prepare(project, suite, { policy, commit, container })
  const { plan, review } = prepared
  const proof = await read(evidence)
  const verified = await verify(runtime, plan, proof, await file(options['public-key'], 4096))
  ensure(verified.verifier === fingerprint, 'Unexpected reviewer fingerprint')
  separate(
    fingerprint,
    [review.source, ...Object.values(review.requires), ...Object.values(review.provides)].map(
      (pin) => pin.signer,
    ),
  )
  const predicate = plan.statement.predicate
  const details = {
    phase,
    destination: path,
    policies: pins,
    commit,
    evidence: {
      verifier: fingerprint,
      proof: digest(proof),
      approval: plan.approval,
      suite: predicate.suite,
      environment: predicate.environment,
      checker: predicate.checker,
      contracts: predicate.contracts,
      language: predicate.language,
      steps: predicate.cases.reduce((count, c) => count + c.steps.length, 0),
    },
    component: review.component,
    componentDigest: review.componentDigest,
    inventory: review.inventory,
    inputs: review.requires,
    outputs: review.provides,
    executed: false,
    providerGrantsAdded: 0,
  }
  if (phase === 'source') {
    details.source = sourcePlan(prepared, options.source, options.license)
  } else {
    const signed = publication(prepared, options.adapter, policy)
    separate(fingerprint, [signed.componentSigner, signed.adapterSigner])
    details.publication = signed
    const design = await designTeam(prepared, options.team, policy)
    const selections = design.manifest.metadata['orgkit.dependencies'].selections
    ensure(
      selections[review.component]?.signer === signed.componentSigner &&
        selections[review.component]?.sha256 === signed.componentDigest,
      'Team channel signer or digest changed',
    )
    separate(
      fingerprint,
      Object.values(selections).map((v) => v.signer),
    )
    details.design = design
    if (options.transfer) {
      // This is the runtime's read-only preview. Never pass its --review.
      const transfer = cli(
        'unpack-blueprint',
        resolve(options.transfer),
        join(path, 'catalog-preview'),
        '--policy',
        resolve(options.trust),
        '--sha256',
        options.sha256,
        ...(options.part ? ['--part'] : []),
      )
      ensure(
        transfer.sha256 === options.sha256 && Boolean(transfer.part) === Boolean(options.part),
        'Unexpected transfer',
      )
      separate(
        fingerprint,
        transfer.releases.map((r) => r.signer),
      )
      const catalog = cli('catalog', '--policy', resolve(policy))
      const team = checkTeamTransfer(design, signed, transfer, catalog)
      details.transfer = {
        ...team,
        part: Boolean(options.part),
        sha256: transfer.sha256,
        releases: transfer.releases,
        policyDigest: transfer.policyDigest,
      }
    }
  }
  const approval = digest(details)
  const result = { ...details, approval, written: false }
  // Current authorization can change without rewriting a historical receipt.
  if (reviewer.summary) result.reviewerPolicy = reviewer.summary
  if (phase === 'audit') {
    // Optional continuity with the operator's separately retained approval.
    // A different parent can still be checked in a fresh unpinned audit.
    result.receiveApproval = digest({ ...details, phase: 'receive' })
    if (options.received)
      ensure(options.received === result.receiveApproval, 'Expected the original approved receipt')
    result.receivedMatched = options.received !== undefined
    await checkStage(prepared, details.publication, path)
    result.stagedVerified = true
  }
  ensure(isDeepStrictEqual(pins, await policies(options)), 'Policy changed during review')
  await reviewer.recheck()
  if (!approve) return result
  ensure(approve === approval, 'Review the current handoff and supply its exact approval digest')
  if (phase === 'source') {
    await saveSource(prepared, path, options.source, options.license)
  } else if (phase === 'team') {
    await writeFile(path, teamBytes(details.design.manifest), { flag: 'wx', mode: 0o600 })
  } else {
    ensure(phase === 'receive', 'Expected a receive approval')
    result.installation = await stageReviewed(prepared, details.publication, path, policy)
    result.stagedVerified = true
  }
  ensure(isDeepStrictEqual(pins, await policies(options)), 'Policy changed. Discard the pending output')
  await reviewer.recheck()
  return { ...result, written: true }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (!args.length || (args.length === 1 && args[0] === '--help')) console.log(usage)
  else
    Promise.resolve()
      .then(() => handoff(argumentsFor(args)))
      .then(
        (result) => console.log(JSON.stringify(result, null, 2)),
        (e) => {
          const safe =
            e.message === usage ||
            e.message === reviewerError ||
            /^(Expected |Use an operator policy|Unexpected |Choose |OrgKit |Review the current |Team |Transfer |Expired or invalid |Report differs |Keep the destination |Policy changed)/.test(
              e.message,
            )
          console.error(
            safe
              ? e.message
              : 'Handoff failed. Check source, reviewer, suite, signed releases, transfer and destination.',
          )
          process.exitCode = 1
        },
      )
}
