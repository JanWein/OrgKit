// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, evidence, exercise, reviewStatement } from '../core/behavior.js'
import { planChecks } from '../core/checklist.js'
import { designBlueprint, makeDraft } from '../core/closure.js'
import { install } from '../core/ecosystem.js'
import { findHarnesses } from '../core/harnesses.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { suitesSchema } from '../core/suite-profiles.js'
import { scratch } from './support.js'

const common = { apiVersion: 'orgkit/v1', version: '1.0.0', title: 'Revision' }
const contract = 'vocab/revision@1.0.0'
const component = 'forge/source@1.0.0'
const provider = 'forge/reader'
const adapter = 'tools/reader@1.0.0'
const harness = 'checks/project@1.0.0'
const releases = { [provider]: adapter }
const suite = {
  apiVersion: 'orgkit/behavior-v1',
  cases: [
    { id: 'revision', inputs: { branch: { $fixture: 'label' } }, expected: { $fixture: 'label' } },
  ],
}
const fixtures = { label: 'private-test-input' }
const sentinel = 'private-provider-diagnostic'

test('the signed suite profile requires between one and 256 named behavior exports', () => {
  const shape = (size) => ({
    apiVersion: 'orgkit/suites-v1',
    ports: Object.fromEntries(Array.from({ length: size }, (_, i) => ['port-' + i, suite])),
  })
  for (const n of [0, 1, 256, 257])
    assert.equal(suitesSchema.safeParse(shape(n)).success, n === 1 || n === 256)
})

async function setup(t, { embedded = false, alias = false } = {}) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  async function identity(name) {
    const keys = await keygen(file(name))
    const fingerprint = publicFingerprint(await readFile(keys.publicKey))
    return { ...keys, fingerprint }
  }
  const sources = {}
  const publishers = {}
  async function add(manifest) {
    const ns = manifest.name.split('/')[0]
    const key = (publishers[ns] ??= await identity(ns))
    const location = 'registry-' + ns
    sources[ns] = { publicKey: key.publicKey, fingerprint: key.fingerprint, location }
    return publish(manifest, file(location), key.privateKey)
  }
  const schema = { type: 'string', minLength: 1 }
  const inputs = {
    type: 'object',
    properties: { branch: schema },
    required: ['branch'],
    additionalProperties: false,
  }
  await add({
    ...common,
    kind: 'Capability',
    name: 'vocab/revision',
    schema,
    ...(embedded && {
      metadata: {
        'orgkit.behavior': {
          ...suite,
          cases: [{ id: 'original', inputs: { branch: 'main' }, expected: 'main' }],
        },
      },
    }),
  })
  await add({
    ...common,
    kind: 'Component',
    name: 'forge/source',
    provider,
    inputs,
    provides: { revision: contract },
  })
  // Use one installed, signed local executable without a connection binding.
  // Its deliberate error would include arbitrary provider text without redaction.
  const code = Buffer.from(`
    import { readFileSync, writeFileSync } from 'node:fs'
    const r = JSON.parse(readFileSync(0, 'utf8'))
    let response = { ok: true }
    if (r.op === 'apply') {
      if (r.inputs.branch === 'fail') {
        writeFileSync(${JSON.stringify(file('failed'))}, 'ran')
        response = { ok: false, error: ${JSON.stringify(sentinel)} }
      } else response.outputs = { revision: r.inputs.branch }
    }
    if (r.op === 'status') response.healthy = true
    console.log(JSON.stringify(response))
  `)
  for (const version of ['1.0.0', '1.0.1'])
    await add({
      ...common,
      version,
      kind: 'Adapter',
      name: 'tools/reader',
      runner: 'node',
      sha256: sha(code),
      content: code.toString('base64'),
    })
  const policy = file('catalog.json')
  await write(policy, { sources, providers: {} })
  const project = {
    ...common,
    kind: 'Blueprint',
    name: 'team/pipeline',
    inputs,
    nodes: { git: { use: component, inputs: { branch: { $input: 'branch' } } } },
    provides: { head: contract },
    exports: { head: 'git.revision' },
  }
  const candidate = {
    ...project,
    name: 'checks/project',
    metadata: { 'orgkit.suites': { apiVersion: 'orgkit/suites-v1', ports: { head: suite } } },
  }
  if (alias) {
    candidate.provides = { ...project.provides, copy: contract }
    candidate.exports = { ...project.exports, copy: 'git.revision' }
    candidate.metadata['orgkit.suites'].ports.copy = suite
  }
  const child = designBlueprint(await openCatalog(policy), { root: candidate }).manifest
  const selected = await add(child)
  const mapping = {
    harness,
    port: 'head',
    sha256: selected.sha256,
    signer: publishers.checks.fingerprint,
  }
  const config = { sources, providers: {}, behaviorSuites: { [contract]: mapping } }
  await write(policy, config)
  const catalog = await openCatalog(policy)
  const identityRef = 'harness/test-' + selected.sha256.slice(0, 32) + '@1.0.0'
  const root = makeDraft(catalog, harness, identityRef).manifest
  const request = { policy, root: file('deployment.json'), releases: file('bindings.json') }
  await write(request.root, project)
  await write(request.releases, releases)
  const reviewed = { policy, root, port: 'head', fixtures, releases }
  const args = [policy, component, adapter, file('installed')]
  const { output } = await install(...args, (await install(...args)).review)
  const run = { ...reviewed, policy: output, directory: file('cases') }
  return {
    file,
    add,
    publishers,
    reviewer: await identity('reviewer'),
    request,
    reviewed,
    run,
    child,
    config,
    mapping,
  }
}

async function saveChecks(file, root, envelope, reviewer, review) {
  await write(file('harness.json'), root)
  await write(file('values.json'), fixtures)
  await write(file('signed.jws'), envelope)
  const checks = file('checks.json')
  await write(checks, {
    apiVersion: 'orgkit/install-checks-v1',
    checks: [
      {
        harness: 'harness.json',
        port: 'head',
        fixtures: 'values.json',
        evidence: 'signed.jws',
        publicKey: reviewer.publicKey,
        reviewer: reviewer.fingerprint,
        review,
      },
    ],
  })
  return checks
}

test('a recipient selects a signed suite, reviews its releases and verifies the physical output offline', async (t) => {
  const { file, request, reviewed, run, reviewer, publishers, mapping, config, add, child } =
    await setup(t)
  const before = await readFile(request.policy)
  const pending = await planChecks(request)
  assert.equal(pending.expected, 1)
  assert.equal(pending.executed, false)
  const [row] = pending.outputs
  assert.equal(row.status, 'pending')
  assert.equal(row.port, 'revision')
  assert.deepEqual(row.suiteSource, mapping)
  assert.deepEqual(row.fixtures, ['label'])
  assert.equal(row.suite, digest(suite))
  const report = await exercise(run)
  assert.equal(report.predicate.suite, row.suite)
  assert.equal(report.predicate.fixtures, digest(fixtures))
  assert.equal(report.predicate.blueprint, digest(reviewed.root))
  assert.deepEqual(
    report.predicate.cases.map((item) => item.id),
    ['revision'],
  )
  assert.deepEqual(
    report.subject.find((s) => s.name === harness),
    { name: harness, digest: { sha256: mapping.sha256 } },
  )
  assert.deepEqual(
    report.predicate.publishers.find((p) => p.name === harness),
    { name: harness, signer: mapping.signer },
  )
  const preview = await reviewStatement(report, reviewed)
  assert.equal(preview.review, digest(report))
  assert.deepEqual(preview.suiteSource, mapping)
  assert.equal(preview.executed, false)
  assert.equal(preview.executionPinsChecked, false)
  await assert.rejects(endorse(report, publishers.checks.privateKey, preview.review), /distinct/)
  const envelope = await endorse(report, reviewer.privateKey, preview.review)
  const catalog = { ...reviewed, catalogOnly: true, reviewer: reviewer.fingerprint }
  const verified = await evidence(envelope, reviewer.publicKey, catalog)
  assert.equal(verified.verified, true)
  assert.equal(verified.scope, 'catalog')
  assert.deepEqual(verified.suiteSource, mapping)
  assert.equal(verified.executed, false)
  assert.doesNotMatch(JSON.stringify(verified), /private-test-input|PRIVATE KEY/)
  // Even an otherwise valid Ed25519 signature from the suite publisher must fail.
  const bytes = Buffer.from(envelope.protected + '.' + envelope.payload)
  const signature = sign(null, bytes, await readFile(publishers.checks.privateKey)).toString('base64url')
  await assert.rejects(
    evidence({ ...envelope, signature }, publishers.checks.publicKey, {
      ...catalog,
      reviewer: mapping.signer,
    }),
    /distinct/,
  )
  for (const change of [
    { fixtures: { label: 'other' } },
    { releases: { [provider]: 'tools/reader@1.0.1' } },
    { root: { ...reviewed.root, title: 'Changed' } },
    { releases: undefined },
  ]) {
    await assert.rejects(reviewStatement(report, { ...reviewed, ...change }))
    await assert.rejects(evidence(envelope, reviewer.publicKey, { ...catalog, ...change }))
  }
  const checks = await saveChecks(file, reviewed.root, envelope, reviewer, preview.review)
  const ready = await planChecks({ ...request, checks })
  assert.equal(ready.complete, true)
  assert.equal(ready.outputs[0].reviewer, reviewer.fingerprint)
  // Identical test vectors under a different signed release still require
  // a new observation. The suite digest alone cannot authorize an old proof.
  const replacement = await add({ ...child, version: '1.0.1' })
  const source = { ...mapping, harness: 'checks/project@1.0.1', sha256: replacement.sha256 }
  const policy = file('replacement.json')
  await write(policy, { ...config, behaviorSuites: { [contract]: source } })
  const [fresh] = (await planChecks({ ...request, policy })).outputs
  assert.equal(fresh.suite, row.suite)
  assert.deepEqual(fresh.suiteSource, source)
  await assert.rejects(reviewStatement(report, { ...reviewed, policy }))
  await assert.rejects(evidence(envelope, reviewer.publicKey, { ...catalog, policy }))
  await assert.rejects(planChecks({ ...request, policy, checks }))
  await write(policy, { sources: config.sources, providers: {} })
  await assert.rejects(reviewStatement(report, { ...reviewed, policy }))
  await assert.rejects(evidence(envelope, reviewer.publicKey, { ...catalog, policy }))
  assert.deepEqual(await readFile(request.policy), before)
})

test('an external suite requires explicit releases and the approved pinned wrapper before any execution', async (t) => {
  const { file, request, run, child, config } = await setup(t)
  const redirected = structuredClone(run.root)
  redirected.nodes.imported.inputs.branch = fixtures.label
  const unpinned = structuredClone(run.root)
  delete unpinned.metadata
  for (const change of [
    { releases: undefined },
    { root: child },
    { root: await read(request.root) },
    { root: redirected },
    { root: unpinned },
    { fixtures: {} },
  ]) {
    await assert.rejects(exercise({ ...run, ...change }))
    assert(!existsSync(run.directory))
  }
  const plain = file('plain.json')
  await write(plain, { sources: config.sources, providers: {} })
  const unused = await planChecks({ ...request, policy: plain })
  assert.equal(unused.outputs[0].status, 'missing-suite')
  assert.equal(unused.outputs[0].suite, null)
  assert.equal(unused.outputs[0].suiteSource, undefined)
})

test('malformed policy bindings, missing contract pins and modified suite identities never become pending', async (t) => {
  const { add, file, child, request, config, mapping, run } = await setup(t)
  const policy = file('changed.json')
  const plan = async (suiteMapping) => {
    await write(policy, { ...config, behaviorSuites: suiteMapping })
    return planChecks({ ...request, policy })
  }
  for (const edit of [
    { harness: 'checks/project@^1.0.0' },
    { port: 'invalid.port' },
    { signer: 'bad' },
    { sha256: 'bad' },
    { path: 'private.json' },
  ])
    await assert.rejects(plan({ [contract]: { ...mapping, ...edit } }))
  await assert.rejects(plan({ 'vocab/revision@^1.0.0': mapping }))
  const unpinned = structuredClone(child)
  delete unpinned.metadata['orgkit.dependencies']
  const missing = structuredClone(child)
  delete missing.metadata['orgkit.dependencies'].selections[contract]
  const wrong = structuredClone(child)
  wrong.metadata['orgkit.dependencies'].selections[contract].signer = mapping.signer
  const renamed = structuredClone(child)
  renamed.provides.head = 'vocab/revision@2.0.0'
  const invalid = structuredClone(child)
  invalid.metadata['orgkit.suites'].ports.head.cases = []
  const unavailable = []
  for (const [name, draft] of [
    ['bare', unpinned],
    ['missing', missing],
    ['other', wrong],
    ['renamed', renamed],
    ['invalid', invalid],
  ]) {
    const { sha256 } = await add({ ...draft, name: 'checks/' + name })
    unavailable.push({ harness: 'checks/' + name + '@1.0.0', sha256 })
  }
  const installed = await read(run.policy)
  for (const edit of [
    { port: 'alias' },
    { sha256: '0'.repeat(64) },
    { signer: '0'.repeat(64) },
    ...unavailable,
  ]) {
    const behaviorSuites = { [contract]: { ...mapping, ...edit } }
    const result = await plan(behaviorSuites)
    assert.equal(result.outputs[0].status, 'invalid-suite')
    assert.equal(result.outputs[0].suite, null)
    await write(policy, { ...installed, behaviorSuites })
    await assert.rejects(exercise({ ...run, policy }))
    assert(!existsSync(run.directory))
  }
})

test('an external selection cannot override an embedded suite or silently fall back to it', async (t) => {
  const { request, run, config } = await setup(t, { embedded: true })
  const collision = await planChecks(request)
  assert.equal(collision.outputs[0].status, 'invalid-suite')
  await assert.rejects(exercise(run))
  assert(!existsSync(run.directory))
  await write(request.policy, { sources: config.sources, providers: {} })
  const embedded = await planChecks(request)
  assert.equal(embedded.outputs[0].status, 'pending')
  assert.equal(embedded.outputs[0].suiteSource, undefined)
  assert.deepEqual(embedded.outputs[0].fixtures, [])
})

test('release exercise redacts diagnostics from a signed provider without a connection', async (t) => {
  const { file, run } = await setup(t)
  await assert.rejects(exercise({ ...run, fixtures: { label: 'fail' } }), (error) => {
    assert.match(error.message, /Behavior case revision failed/)
    assert(!error.message.includes(sentinel))
    return true
  })
  assert.equal(await readFile(file('failed'), 'utf8'), 'ran')
})

const target = component + '#revision'
const group = (outputs) => ({ suite: digest(suite), outputs })
const select = (config, profile) => ({ ...config, behaviorSuites: { [contract]: profile } })

test('a grouped approval binds the tested output and the exact signed alias through installation', async (t) => {
  const { file, reviewed, reviewer, request, run, config, mapping } = await setup(t, { alias: true })
  const entry = group({ [target]: mapping })
  const expected = { ...mapping, target }
  const installed = await read(run.policy)
  await write(run.policy, select(installed, entry))
  await write(request.policy, select(config, entry))
  const pending = await planChecks(request)
  assert.deepEqual(pending.outputs[0].suiteSource, expected)
  assert.equal(pending.outputs[0].suite, entry.suite)
  const { candidates } = await findHarnesses(request)
  // The alphabetically earlier export "copy" reaches the very same port.
  // The operator selected "head", so neither may stand in for the other.
  assert.deepEqual(
    candidates.flatMap((c) => c.tests.map((t) => t.export)),
    ['head'],
  )
  const report = await exercise(run)
  assert.equal(report.predicate.port, mapping.port)
  assert.equal(report.predicate.suite, entry.suite)
  const preview = await reviewStatement(report, reviewed)
  assert.deepEqual(preview.suiteSource, expected)
  const envelope = await endorse(report, reviewer.privateKey, preview.review)
  const verify = (options) =>
    evidence(envelope, reviewer.publicKey, { ...options, reviewer: reviewer.fingerprint })
  const offline = { ...reviewed, catalogOnly: true }
  for (const options of [offline, run]) {
    const result = await verify(options)
    assert.equal(result.verified, true)
    assert.equal(result.executionPinsChecked, options === run)
    assert.deepEqual(result.suiteSource, expected)
  }
  const checks = await saveChecks(file, reviewed.root, envelope, reviewer, preview.review)
  const ready = await planChecks({ ...request, checks })
  assert.equal(ready.complete, true)
  assert.deepEqual(ready.outputs[0].suiteSource, expected)
  const stage = { ...request, checks, destination: file('reviewed') }
  const installPlan = await installBlueprint(stage)
  assert.deepEqual(installPlan.checks[0].suiteSource, expected)
  const result = await installBlueprint({ ...stage, review: installPlan.review })
  assert.equal(result.executed, false)
  assert.deepEqual(result.checks[0].suiteSource, expected)
  assert.equal(result.checks[0].review, preview.review)

  const wrong = '0'.repeat(64)
  for (const changed of [
    { ...entry, suite: wrong },
    group({ [target]: { ...mapping, sha256: wrong } }),
    group({ [target]: { ...mapping, signer: wrong } }),
    group({ [target]: { ...mapping, port: 'copy' } }),
    group({ [component + '#head']: mapping }),
    group({ 'forge/source@1.0.1#revision': mapping }),
  ]) {
    await write(request.policy, select(config, changed))
    await write(run.policy, select(installed, changed))
    const directory = file('refused-observations')
    await assert.rejects(exercise({ ...run, directory }))
    assert(!existsSync(directory))
    await assert.rejects(reviewStatement(report, reviewed))
    await assert.rejects(verify(offline))
    await assert.rejects(verify(run))
    await assert.rejects(planChecks({ ...request, checks }))
    await assert.rejects(installBlueprint({ ...stage, destination: file('refused') }))
    assert(!existsSync(file('refused')))
  }
})

test('two releases sharing a contract receive only their own approved physical ports', async (t) => {
  const { add, request, run, config, mapping } = await setup(t)
  const project = await read(request.root)
  const version = '1.1.0'
  const newer = 'forge/source@' + version
  await add({
    ...common,
    kind: 'Component',
    name: 'forge/source',
    version,
    provider,
    inputs: project.inputs,
    provides: { revision: contract, archive: contract },
  })
  const node = { ...project.nodes.git, use: newer }
  const draft = {
    ...project,
    name: 'checks/archive',
    nodes: { git: node },
    exports: { head: 'git.archive' },
    metadata: { 'orgkit.suites': { apiVersion: 'orgkit/suites-v1', ports: { head: suite } } },
  }
  const child = designBlueprint(await openCatalog(request.policy), { root: draft }).manifest
  const { sha256 } = await add(child)
  const archive = { ...mapping, harness: 'checks/archive@1.0.0', sha256 }
  const archiveTarget = newer + '#archive'
  project.nodes.extra = node
  await write(request.root, project)
  const approved = group({ [target]: mapping, [archiveTarget]: archive })
  await write(request.policy, select(config, approved))
  const report = await planChecks(request)
  assert.equal(report.expected, 3)
  assert.deepEqual(
    report.outputs.map((r) => [r.component, r.port, r.status, r.suiteSource]),
    [
      [component, 'revision', 'pending', { ...mapping, target }],
      [newer, 'archive', 'pending', { ...archive, target: archiveTarget }],
      [newer, 'revision', 'missing-suite', undefined],
    ],
  )
  const { candidates } = await findHarnesses(request)
  assert.deepEqual(
    candidates.map((c) => [c.ref, c.tests.map((t) => t.component + '#' + t.port)]),
    [
      [archive.harness, [archiveTarget]],
      [harness, [target]],
    ],
  )
  // Both approvals have a genuine signature, matching suite digest and port
  // name. Swapping them cannot make the other implementation eligible.
  const swapped = group({ [target]: archive, [archiveTarget]: mapping })
  await write(request.policy, select(config, swapped))
  assert.deepEqual(
    (await planChecks(request)).outputs.map((row) => row.status),
    ['invalid-suite', 'invalid-suite', 'missing-suite'],
  )
  assert.deepEqual((await findHarnesses(request)).candidates, [])
  await write(run.policy, select(await read(run.policy), swapped))
  await assert.rejects(exercise(run))
  assert(!existsSync(run.directory))
  const wrapper = makeDraft(
    await openCatalog(run.policy),
    archive.harness,
    'local/archive@1.0.0',
  ).manifest
  await assert.rejects(exercise({ ...run, root: wrapper }))
  assert(!existsSync(run.directory))
})

test('the 256 approval limit includes all contracts in a manually authored policy', async (t) => {
  const { request, config, mapping } = await setup(t)
  const outputs = Object.fromEntries(
    Array.from({ length: 255 }, (_, i) => [component + '#port-' + i, mapping]),
  )
  const policy = select(config, group(outputs))
  policy.behaviorSuites['vocab/other@1.0.0'] = mapping
  await write(request.policy, policy)
  await openCatalog(request.policy)
  outputs[target] = mapping
  await write(request.policy, policy)
  await assert.rejects(openCatalog(request.policy), /Too many approved behavior suites/)
})

test('manual output approvals reject ranges, malformed physical aliases and mixed policy shapes', async (t) => {
  const { request, config, mapping } = await setup(t)
  const valid = group({ [target]: mapping })
  const invalid = [
    group({}),
    group(
      Object.fromEntries(Array.from({ length: 257 }, (_, i) => [component + '#port-' + i, mapping])),
    ),
    group({ [component]: mapping }),
    group({ 'forge/source@^1.0.0#revision': mapping }),
    group({ 'forge/source@1.0.0#git.revision': mapping }),
    group({ [target]: { ...mapping, target } }),
    group({ [target]: { ...mapping, signer: 'unknown' } }),
    { outputs: valid.outputs },
    { ...valid, suite: 'unknown' },
    { ...valid, ...mapping },
  ]
  for (const proposed of invalid) {
    await write(request.policy, select(config, proposed))
    await assert.rejects(openCatalog(request.policy))
  }
})
