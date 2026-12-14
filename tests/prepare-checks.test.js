// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse } from '../core/behavior.js'
import { planChecks } from '../core/checklist.js'
import { prepareChecks } from '../core/checks-batch.js'
import { harnessGraph } from '../core/closure.js'
import { digest, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const project = 'forge/project@1.0.0'
const inbox = component + '@1.0.0'
const adapter = 'forge/adapter@1.0.0'
const reporter = 'forge/reporter'
const deployment = { [provider]: adapter, [reporter]: adapter }

async function setup(t) {
  const { base, file, options, output } = await activationFixture(t, true)
  const { root, policy, releases, checks } = options
  const save = file('prepared checks')
  const saved = (name) => resolve(save, name)
  async function add(manifest) {
    const entry = await publish(
      { apiVersion: 'orgkit/v1', title: 'Checks', version: '1.0.0', ...manifest },
      file('registry'),
      file('publisher.key'),
    )
    const ref = entry.name + '@' + entry.version
    const catalog = await read(policy)
    catalog.sources.forge.snapshot[ref] = entry.sha256
    await write(policy, catalog)
    return ref
  }
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [{ id: 'empty', inputs: {}, expected: { $fixture: 'count' } }],
  }
  const count = await add({
    name: 'forge/count',
    kind: 'Capability',
    schema: { type: 'integer' },
    metadata: { 'orgkit.behavior': suite },
  })
  const tracker = await add({
    name: 'forge/tracker',
    kind: 'Component',
    provider: reporter,
    provides: { current: count },
  })
  const draft = await read(root)
  draft.nodes.extra = { use: tracker }
  await write(root, draft)
  await write(releases, deployment)
  const single = await add({
    name: 'forge/report',
    kind: 'Blueprint',
    nodes: { extra: { use: tracker } },
    provides: { updates: count },
    exports: { updates: 'extra.current' },
  })
  const both = await add({
    name: 'forge/combined',
    kind: 'Blueprint',
    nodes: { one: { use: project }, two: { use: single } },
    provides: { tickets: contract, stats: count },
    exports: { tickets: 'one.issues', stats: 'two.updates' },
  })
  const request = { root, policy, releases, refs: [project, both, single] }
  return { request, tracker, both, single, add, save, saved, base, file, output, checks }
}

test('the first selected export wins for each physical output and only active tests get folders', async (t) => {
  const { request, base, file, both, single, tracker, save, saved } = await setup(t)
  const files = async () => (await readdir(base, { recursive: true })).sort()
  const before = await files()
  const preview = await prepareChecks(request)
  assert.equal(preview.scope, 'prepare-checks')
  assert.equal(preview.blueprint, sha(await readFile(request.root)))
  assert.equal(preview.executed, false)
  assert.equal(preview.verified, false)
  assert.equal(preview.expected, 2)
  assert.equal(preview.covered, 2)
  assert.equal(preview.complete, true)
  assert.deepEqual(preview.gaps, [])
  assert.deepEqual(preview.untestable, [])
  assert.deepEqual(preview.assignments, [
    { ref: project, component: inbox, port: 'tickets', export: 'issues' },
    { ref: both, component: tracker, port: 'current', export: 'stats' },
  ])
  assert.deepEqual(preview.overlaps, [
    { component: inbox, port: 'tickets', chosen: project, alternatives: [both] },
    { component: tracker, port: 'current', chosen: both, alternatives: [single] },
  ])
  assert.deepEqual(preview.unused, [single])
  assert.deepEqual(
    preview.plans.map(({ ref, folder }) => [ref, folder]),
    [
      [project, 'test-01'],
      [both, 'test-02'],
    ],
  )
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  assert.deepEqual(await prepareChecks(request), preview)
  const reordered = { ...request, refs: [both, project, single] }
  const one = await prepareChecks(reordered)
  assert.deepEqual(one.unused, [project, single])
  assert.deepEqual(
    one.assignments.map((row) => row.ref),
    [both, both],
  )
  assert.deepEqual(
    one.plans.map((plan) => plan.ref),
    [both],
  )
  assert.notEqual(one.review, preview.review)
  await assert.rejects(prepareChecks({ ...reordered, save, review: preview.review }))
  assert.deepEqual(await files(), before)

  const approved = { ...request, save, review: preview.review, requireComplete: true }
  assert.deepEqual(await prepareChecks(approved), { ...preview, output: save })
  assert.deepEqual((await readdir(save)).sort(), ['checks-template.json', 'test-01', 'test-02'])
  const template = await read(saved('checks-template.json'))
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(template.checks.length, 2)
  for (const [index, plan] of preview.plans.entries()) {
    const { folder, ref, bindings, harness } = plan
    assert.deepEqual((await readdir(saved(folder))).sort(), [
      'bindings.json',
      'checks-template.json',
      'harness.json',
    ])
    assert.deepEqual(await read(saved(folder + '/bindings.json')), bindings)
    assert.equal(sha(await readFile(saved(folder + '/harness.json'))), harness)
    assert.equal((await read(saved(folder + '/harness.json'))).nodes.imported.use, ref)
    const check = {
      harness: 'harness.json',
      releases: 'bindings.json',
      port: index ? 'stats' : 'issues',
      ...(index && { fixtures: '' }),
      publicKey: '',
      evidence: '',
      reviewer: '',
      review: '',
    }
    assert.deepEqual((await read(saved(folder + '/checks-template.json'))).checks, [check])
    assert.deepEqual(template.checks[index], {
      ...check,
      harness: folder + '/harness.json',
      releases: folder + '/bindings.json',
    })
  }
  await assert.rejects(planChecks({ ...request, checks: saved('checks-template.json') }))
  await assert.rejects(prepareChecks(approved))
  assert.deepEqual(await read(saved('checks-template.json')), template)
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})

test('one combined template accepts independent signed observations and rejects changed fixtures', async (t) => {
  const { request, file, save, saved, checks } = await setup(t)
  const { review } = await prepareChecks(request)
  await prepareChecks({ ...request, save, review })
  const template = await read(saved('checks-template.json'))
  const catalog = await openCatalog(request.policy)
  const [proof] = (await read(checks)).checks
  const signed = await read(file(proof.evidence))
  // Keep the synthetic host's case format but bind each observation to its
  // exact wrapper, selected release inventory, port and fixture values.
  for (const check of template.checks) {
    const root = await read(saved(check.harness))
    const mapping = await read(saved(check.releases))
    const graph = harnessGraph(catalog, root, {})
    const { subject, publishers, adapters } = releaseBindings(
      catalog,
      graph.selections,
      graph.resources,
      mapping,
      false,
    )
    const contract = root.provides[check.port]
    const suite = catalog.packages.get(contract).manifest.metadata['orgkit.behavior']
    const fixtures = Object.hasOwn(check, 'fixtures') ? { count: 42 } : {}
    if (Object.hasOwn(check, 'fixtures')) {
      check.fixtures = 'count.json'
      await write(saved(check.fixtures), fixtures)
    }
    const statement = JSON.parse(Buffer.from(signed.payload, 'base64url'))
    statement.subject = subject
    Object.assign(statement.predicate, {
      publishers,
      adapters,
      contract,
      port: check.port,
      blueprint: digest(root),
      suite: digest(suite),
      fixtures: digest(fixtures),
    })
    Object.assign(check, {
      publicKey: file(proof.publicKey),
      reviewer: proof.reviewer,
      review: digest(statement),
      evidence: check.port + '.jws',
    })
    await write(saved(check.evidence), await endorse(statement, file('reviewer.key'), check.review))
  }
  const verify = { ...request, checks: saved('approved.json') }
  await write(verify.checks, template)
  const result = await planChecks(verify)
  assert.equal(result.complete, true)
  assert.equal(result.matched, 2)
  await write(saved('count.json'), { count: 43 })
  await assert.rejects(planChecks(verify))
})

test('partial preparation reports unmatched ports, unusable suites and components with no outputs', async (t) => {
  const { request, tracker, add, save, saved } = await setup(t)
  const draft = await read(request.root)
  const sink = await add({ name: 'forge/sink', kind: 'Component', provider, provides: {} })
  draft.nodes.sink = { use: sink }
  await write(request.root, draft)
  const untestable = await prepareChecks(request)
  assert.equal(untestable.covered, untestable.expected)
  assert.equal(untestable.complete, false)
  assert.deepEqual(untestable.untestable, [sink])
  const bare = { kind: 'Capability', schema: { type: 'string' } }
  const missing = await add({ ...bare, name: 'forge/missing' })
  const invalid = await add({ ...bare, name: 'forge/invalid', metadata: { 'orgkit.behavior': {} } })
  const extra = await add({
    name: 'forge/extra',
    kind: 'Component',
    provider,
    provides: { missing, invalid },
  })
  draft.nodes.other = { use: extra }
  await write(request.root, draft)
  const partial = { ...request, refs: [project] }
  const preview = await prepareChecks(partial)
  assert.equal(preview.expected, 4)
  assert.equal(preview.covered, 1)
  assert.equal(preview.complete, false)
  assert.deepEqual(preview.gaps, [
    { component: extra, port: 'invalid', reason: 'invalid-suite' },
    { component: extra, port: 'missing', reason: 'missing-suite' },
    { component: tracker, port: 'current', reason: 'no-match' },
  ])
  const approved = { ...partial, save, review: preview.review }
  await assert.rejects(prepareChecks({ ...approved, requireComplete: true, review: untestable.review }))
  assert.deepEqual(await prepareChecks({ ...approved, requireComplete: true }), preview)
  await assert.rejects(readdir(save), { code: 'ENOENT' })
  assert.equal((await prepareChecks(approved)).output, save)
  assert.equal((await read(saved('checks-template.json'))).checks.length, 1)
})

test('only assigned plans contribute providers and each gets exactly its own bindings', async (t) => {
  const { request, add, file, save, single } = await setup(t)
  const helper = 'forge/helper'
  const use = await add({ name: 'forge/fixture', kind: 'Component', provider: helper, provides: {} })
  const assisted = await add({
    name: 'forge/assisted',
    kind: 'Blueprint',
    nodes: { queue: { use: project }, helper: { use } },
    provides: { selected: contract },
    exports: { selected: 'queue.issues' },
  })
  const catalog = await openCatalog(request.policy)
  const next = await add({ ...catalog.packages.get(adapter).manifest, version: '1.1.0' })
  const testReleases = file('test-bindings.json')
  const unused = { ...request, refs: [project, assisted, single], testReleases }
  await write(testReleases, deployment)
  assert.deepEqual((await prepareChecks(unused)).unused, [assisted])
  const selected = { ...request, refs: [assisted, single] }
  await assert.rejects(prepareChecks(selected))
  const choice = { ...selected, testReleases }
  const valid = { ...deployment, [helper]: next }
  for (const mapping of [
    deployment,
    { ...valid, [provider]: next },
    { ...valid, 'forge/unused': adapter },
  ]) {
    await write(testReleases, mapping)
    await assert.rejects(prepareChecks(choice))
  }
  await write(testReleases, valid)
  await assert.rejects(prepareChecks(unused))
  const preview = await prepareChecks(choice)
  assert.deepEqual(
    preview.plans.map((plan) => plan.bindings),
    [{ [provider]: adapter, [helper]: next }, { [reporter]: adapter }],
  )
  await write(testReleases, { ...valid, [helper]: adapter })
  await assert.rejects(prepareChecks({ ...choice, save, review: preview.review }))
  const subset = { ...request, refs: [project] }
  const previous = await prepareChecks(subset)
  await write(request.releases, { ...deployment, [reporter]: next })
  const updated = await prepareChecks(subset)
  assert.deepEqual(updated.plans, previous.plans)
  assert.notEqual(updated.review, previous.review)
  await assert.rejects(prepareChecks({ ...subset, save, review: previous.review }))
  await assert.rejects(readdir(save), { code: 'ENOENT' })
})

test('all selections must be distinct exact matching releases, up to sixteen', async (t) => {
  const { request, add, output, save } = await setup(t)
  const refs = [project]
  for (let i = 0; i < 16; i++)
    refs.push(
      await add({
        name: 'forge/variant-' + i,
        kind: 'Blueprint',
        nodes: { desk: { use: project } },
        provides: { items: contract },
        exports: { items: 'desk.issues' },
      }),
    )
  const allowed = await prepareChecks({ ...request, refs: refs.slice(0, 16) })
  assert.deepEqual(allowed.unused, refs.slice(1, 16))
  assert.deepEqual(allowed.overlaps[0].alternatives, refs.slice(1, 16))
  const unrelated = await add({
    name: 'forge/empty',
    kind: 'Blueprint',
    nodes: { desk: { use: project } },
    provides: {},
    exports: {},
  })
  for (const invalid of [
    [],
    refs,
    [project, project],
    [project, unrelated],
    [project, inbox],
    ['forge/project@^1.0.0'],
  ])
    await assert.rejects(prepareChecks({ ...request, refs: invalid }))

  const { review } = await prepareChecks(request)
  const draft = await read(request.root)
  await write(request.root, { ...draft, title: 'Changed deployment' })
  await assert.rejects(prepareChecks({ ...request, save, review }))
  await assert.rejects(readdir(save), { code: 'ENOENT' })
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request')
  })
  await assert.rejects(prepareChecks({ ...request, policy: output }), /no provider grants/)
  const policy = await read(request.policy)
  policy.sources.forge.location = 'https://registry.invalid/'
  await write(request.policy, policy)
  await assert.rejects(prepareChecks(request), /local catalog/)
  assert.equal(network.mock.callCount(), 0)
})
