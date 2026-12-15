// SPDX-License-Identifier: MIT
// A fixed, local exercise. Real adapters go through checks.mjs, never through
// these automatic grants, simulation keys or test approvals.
import assert from 'node:assert/strict'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { cli, prepare, publication, run, runtime } from './checks.mjs'
import { demo, channelSuite } from './demo.mjs'
import { digest, ensure, file, read, sha } from './json.mjs'
import { verify } from './proof.mjs'
import { channelLayers } from './channel-layers.mjs'
import { exerciseChannel } from './channel-hub.mjs'

const component = 'partner/channel@1.0.0'
const adapter = 'partner/driver@1.0.0'
const usage =
  'node channel-demo.mjs [--evidence PROOF --public-key KEY --fingerprint EXPECTED_SHA256] [--approve DIGEST]'
const save = async (path, value) => {
  await writeFile(path, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  return path
}
const hash = /^[a-f0-9]{64}$/

function options() {
  let args
  try {
    args = parseArgs({
      tokens: true,
      options: Object.fromEntries(
        ['approve', 'evidence', 'public-key', 'fingerprint'].map((key) => [key, { type: 'string' }]),
      ),
    })
  } catch {
    throw Error(usage)
  }
  const { tokens, values } = args
  const proof = ['evidence', 'public-key', 'fingerprint']
  const count = proof.filter((k) => Object.hasOwn(values, k)).length
  ensure(
    tokens.length === Object.keys(values).length &&
      Object.values(values).every((s) => s && !s.startsWith('-')) &&
      (!count || (count === 3 && hash.test(values.fingerprint))) &&
      (!values.approve || hash.test(values.approve)),
    usage,
  )
  return values
}

async function proposal(prepared, options) {
  const sources = {}
  for (const name of [
    'channel-demo.mjs',
    'channel-hub.mjs',
    'channel-layers.mjs',
    'demo.mjs',
    'desk.json',
    'project.json',
  ]) {
    sources[name] = sha(await file(new URL(name, import.meta.url)))
  }
  const { plan, review, bytes } = prepared
  assert.equal(review.component, component)
  assert.equal(
    sha(bytes.get('handlers.py')),
    'c8d6f81cde9157b36aa7e04330908cffac4f0c5453bec254e77fecf39d07fa45',
  )
  assert.equal(
    plan.statement.predicate.suite,
    '96e65e54d35aee2b6e300fecc3b81cd4286b5af445f284b91c89a2bfbb4b2325',
  )
  let evidence
  if (options.evidence) {
    const proof = await read(options.evidence)
    const result = await verify(runtime, plan, proof, await file(options['public-key'], 4096))
    ensure(result.verifier === options.fingerprint, 'Unexpected reviewer fingerprint')
    evidence = { verifier: result.verifier, proof: digest(proof) }
  }
  const details = {
    adapterPlan: plan,
    files: review.files,
    sources,
    ...(evidence && { evidence }),
    endorsed: Boolean(evidence),
    component,
    adapter,
    blueprints: ['partner/desk', 'workspace/engineering', 'division/engineering', 'company/engineering'],
    execution: 'Trusted native code. Disposable local Git and SQLite data. No service credentials.',
    permissions: {
      'forge/git': ['revision#current'],
      'forge/tickets': ['queue#recent', 'queue#open'],
      'partner/channel': ['channel#recent', 'channel#post'],
    },
    automaticTestActions: [
      'sign and import four blueprints',
      'install the three reviewed components',
      'deploy on loopback',
      'approve two tickets and two notices',
      'restart twice',
      'check changed code is denied',
      'remove the project',
    ],
  }
  return { ...details, approval: digest(details) }
}

async function publishExample(root, source, policy, prepared) {
  const pair = cli('keygen', join(root, 'partner'))
  try {
    const registry = join(root, 'registry')
    const signing = [registry, '--key', pair.privateKey]
    const meta = await save(join(root, 'build.json'), {
      entry: 'adapter.py',
      source: 'https://github.com/JanWein/OrgKit/tree/adapter-checks-v1.1.0/examples/adapter-checks',
      revision: 'adapter-checks-v1.1.0',
      builder: 'local-channel-exercise',
      license: 'MIT',
    })
    const definitions = [
      cli('publish', join(source, 'component.json'), ...signing),
      cli(
        'bundle',
        'partner/driver',
        '1.0.0',
        join(source, 'adapter'),
        ...signing,
        '--provenance',
        meta,
      ),
    ]
    assert.equal(definitions[0].sha256, prepared.review.componentDigest)
    const { fingerprint } = cli('fingerprint', pair.publicKey)
    const original = await read(policy)
    assert.deepEqual(original.providers, {})
    original.sources.partner = {
      location: registry,
      publicKey: pair.publicKey,
      fingerprint,
      snapshot: Object.fromEntries(definitions.map((r) => [r.name + '@' + r.version, r.sha256])),
    }
    const catalog = await save(join(root, 'sample/catalog/approved.json'), original)
    const first = publication(prepared, adapter, catalog)
    assert.equal(first.componentSigner, fingerprint)
    assert.equal(first.adapterSigner, fingerprint)
    const layers = await channelLayers({ root, catalog, key: pair.privateKey })
    assert.deepEqual(layers.counts, [6, 8, 9, 10])
    assert.equal(layers.signers, 5)
    assert.deepEqual(publication(prepared, adapter, layers.catalog), first)
    return { ...layers, publication: first }
  } finally {
    await unlink(pair.privateKey)
  }
}

let phase = 'setup'
async function main() {
  if (process.argv.length === 3 && process.argv[2] === '--help') return { usage }
  const args = options()
  const root = await mkdtemp(join(tmpdir(), 'channel-trial-'))
  try {
    const sample = join(root, 'sample')
    const source = join(sample, 'python-channel')
    const policy = join(sample, 'catalog/policy.json')
    await demo(sample, ['python-channel'])
    phase = 'review'
    const prepared = await prepare(source, channelSuite, { policy })
    const plan = await proposal(prepared, args)
    if (!args.approve) return { ...plan, executed: false, providerGrantsAdded: 0 }
    ensure(args.approve === plan.approval, 'Review the current channel plan and its approval digest')
    phase = 'conformance'
    const report = await run(prepared, {
      state: join(root, 'test-state'),
      approve: prepared.plan.approval,
    })
    phase = 'publication'
    const current = await prepare(source, channelSuite, { policy })
    assert.deepEqual(await proposal(current, args), plan)
    const layers = await publishExample(root, source, policy, current)
    const stage = join(root, 'channel')
    const preview = cli('install', component, adapter, stage, '--policy', layers.catalog)
    assert.deepEqual(preview.files, current.review.files)
    phase = 'organisation'
    const results = await exerciseChannel({ root, stage, preview, ...layers })
    return {
      approval: plan.approval,
      executed: true,
      endorsed: plan.endorsed,
      steps: report.predicate.cases.flatMap((c) => c.steps).length,
      signers: layers.signers,
      transfers: layers.counts,
      root: layers.blueprint.name,
      ...results,
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

main()
  .then((result) => console.log(JSON.stringify(result, null, 2)))
  .catch((error) => {
    const line = error.stack?.match(/channel-(demo|layers|hub)\.mjs:(\d+):/)
    const detail = line ? ' (' + line[1] + ' line ' + line[2] + ')' : ''
    const known =
      error.message === usage ||
      /^(Review the current channel plan|Unexpected reviewer fingerprint|Channel Hub check failed during |Case [a-z0-9-]+, step [a-z0-9-]+ )/.test(
        error.message,
      )
    console.error(known ? error.message : 'Channel exercise failed during ' + phase + detail)
    process.exitCode = 1
  })
