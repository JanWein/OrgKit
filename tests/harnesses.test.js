// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse } from '../core/behavior.js'
import { planChecks } from '../core/checklist.js'
import { designBlueprint, harnessGraph } from '../core/closure.js'
import { findHarnesses } from '../core/harnesses.js'
import { digest, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const inbox = component + '@1.0.0'
const project = 'forge/project@1.0.0'
const adapter = 'forge/adapter@1.0.0'
const common = { apiVersion: 'orgkit/v1', title: 'Test queue', version: '1.0.0' }

function blueprint(name, overrides = {}) {
  return {
    ...common,
    kind: 'Blueprint',
    name: 'forge/' + name,
    nodes: { desk: { use: inbox } },
    provides: { issues: contract },
    exports: { issues: 'desk.tickets' },
    ...overrides,
  }
}

async function setup(t) {
  const { base, file, options, output } = await activationFixture(t, true)
  const { root, policy, releases, checks } = options
  const request = { root, policy, releases }
  const save = file('test harness')
  const saved = (name) => resolve(save, name)
  async function add(manifest) {
    const entry = await publish({ ...common, ...manifest }, file('registry'), file('publisher.key'))
    const ref = entry.name + '@' + entry.version
    const catalog = await read(policy)
    catalog.sources.forge.snapshot[ref] = entry.sha256
    await write(policy, catalog)
    return ref
  }
  return { request, save, saved, base, file, add, checks, output }
}

test('discovery and selection run no providers and save a pinned, independently testable wrapper', async (t) => {
  const { request, file, base, save, saved, checks } = await setup(t)
  const files = async () => (await readdir(base, { recursive: true })).sort()
  const before = await files()
  const catalog = await openCatalog(request.policy)
  const { signer, sha256 } = catalog.packages.get(project)
  const candidate = {
    ref: project,
    signer,
    sha256,
    pinned: false,
    providers: [provider],
    resources: 1,
    tests: [
      {
        component: inbox,
        port: 'tickets',
        contract,
        export: 'issues',
        fixtures: [],
        caseCount: 1,
        readActions: [],
      },
    ],
  }
  const rootDigest = sha(await readFile(request.root))
  assert.deepEqual(await findHarnesses(request), {
    scope: 'test-harnesses',
    blueprint: rootDigest,
    expected: 1,
    executed: false,
    verified: false,
    offset: 0,
    nextOffset: null,
    candidates: [candidate],
  })
  const choice = { ...request, ref: project }
  const preview = await findHarnesses(choice)
  const { review, harness } = preview
  assert.match(review, /^[0-9a-f]{64}$/)
  assert.match(harness, /^[0-9a-f]{64}$/)
  assert.deepEqual(preview, {
    scope: 'test-harness',
    blueprint: rootDigest,
    expected: 1,
    executed: false,
    verified: false,
    candidate,
    harness,
    bindings: { [provider]: adapter },
    review,
  })
  assert.deepEqual(await findHarnesses(choice), preview)
  assert.deepEqual(await files(), before)
  assert.deepEqual(await findHarnesses({ ...choice, save, review }), { ...preview, output: save })
  assert.deepEqual((await readdir(save)).sort(), [
    'bindings.json',
    'checks-template.json',
    'harness.json',
  ])
  assert.deepEqual(await read(saved('bindings.json')), preview.bindings)
  assert.equal(sha(await readFile(saved('harness.json'))), harness)
  const wrapper = await read(saved('harness.json'))
  assert.equal(wrapper.nodes.imported.use, project)
  assert.equal(wrapper.exports.issues, 'imported.issues')
  const pins = wrapper.metadata['orgkit.dependencies'].selections
  assert.deepEqual(Object.keys(pins).sort(), [project, contract, inbox].sort())
  for (const [ref, pin] of Object.entries(pins)) {
    const { signer, sha256, manifest } = catalog.packages.get(ref)
    assert.deepEqual(pin, { version: manifest.version, signer, sha256 })
  }
  const template = await read(saved('checks-template.json'))
  assert.deepEqual(template, {
    apiVersion: 'orgkit/install-checks-v1',
    checks: [
      {
        harness: 'harness.json',
        releases: 'bindings.json',
        port: 'issues',
        evidence: '',
        publicKey: '',
        reviewer: '',
        review: '',
      },
    ],
  })
  await assert.rejects(planChecks({ ...request, checks: saved('checks-template.json') }))

  // The host observation in this synthetic fixture covers the same releases.
  // The exported port and the wrapper itself require a fresh reviewer signature.
  const [proof] = (await read(checks)).checks
  const envelope = await read(file(proof.evidence))
  const statement = JSON.parse(Buffer.from(envelope.payload, 'base64url'))
  statement.predicate.blueprint = digest(wrapper)
  statement.predicate.port = 'issues'
  const approval = digest(statement)
  const evidence = await endorse(statement, file('reviewer.key'), approval)
  await write(saved('proof.jws'), evidence)
  Object.assign(template.checks[0], {
    evidence: 'proof.jws',
    publicKey: file(proof.publicKey),
    reviewer: proof.reviewer,
    review: approval,
  })
  await write(saved('checks.json'), template)
  const result = await planChecks({ ...request, checks: saved('checks.json') })
  assert.equal(result.complete, true)
  assert.equal(result.outputs[0].review, approval)
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})

test('a publisher of only the harness is still a subject of the evidence review', async (t) => {
  const { request, save, saved, file, checks } = await setup(t)
  const [proof] = (await read(checks)).checks
  const ref = 'other/lab@1.0.0'
  const key = file('reviewer.key')
  const entry = await publish(blueprint('lab', { name: 'other/lab' }), file('other'), key)
  const policy = await read(request.policy)
  policy.sources.other = {
    publicKey: proof.publicKey,
    fingerprint: proof.reviewer,
    location: 'other',
    snapshot: { [ref]: entry.sha256 },
  }
  await write(request.policy, policy)
  const choice = { ...request, ref }
  const { review, candidate } = await findHarnesses(choice)
  assert.equal(candidate.signer, proof.reviewer)
  await findHarnesses({ ...choice, review, save })
  const wrapper = await read(saved('harness.json'))
  const catalog = await openCatalog(request.policy)
  const graph = harnessGraph(catalog, wrapper, {})
  const mapping = await read(saved('bindings.json'))
  const bindings = releaseBindings(catalog, graph.selections, graph.resources, mapping, false)
  assert.deepEqual(
    bindings.publishers.find((p) => p.name === ref),
    { name: ref, signer: proof.reviewer },
  )
  const signed = await read(file(proof.evidence))
  const statement = JSON.parse(Buffer.from(signed.payload, 'base64url'))
  statement.subject = bindings.subject
  statement.predicate.publishers = bindings.publishers
  statement.predicate.blueprint = digest(wrapper)
  statement.predicate.port = 'issues'
  await assert.rejects(endorse(statement, key, digest(statement)), /reviewer key distinct/)

  delete policy.sources.other
  await write(request.policy, policy)
  const revoked = file('withdrawn')
  await assert.rejects(findHarnesses({ ...choice, review, save: revoked }))
  await assert.rejects(readdir(revoked), { code: 'ENOENT' })
})

test('a pinned child supplies its own inputs and each exact leaf picks its first alias', async (t) => {
  const { request, save, saved, add } = await setup(t)
  const schema = { type: 'integer' }
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [
      {
        id: 'updates',
        inputs: { limit: { $fixture: 'size' } },
        expected: 0,
        reads: [{ action: 'current', input: 0, expected: { $fixture: 'count' } }],
      },
    ],
  }
  const history = await add({
    name: 'forge/history',
    kind: 'Capability',
    schema,
    actions: { current: { description: 'Read head', input: schema, output: schema, effect: 'read' } },
    metadata: { 'orgkit.behavior': suite },
  })
  const tracker = await add({
    name: 'forge/tracker',
    kind: 'Component',
    provider,
    inputs: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, default: 5 } },
      additionalProperties: false,
    },
    provides: { history },
  })
  const root = await read(request.root)
  root.nodes.tracker = { use: tracker }
  root.inputs = {
    type: 'object',
    properties: { secret: { type: 'string', default: 'deployment-only' } },
    additionalProperties: false,
  }
  await write(request.root, root)
  const child = blueprint('combined', {
    inputs: {
      type: 'object',
      properties: { limit: { type: 'integer', default: 42 }, note: { type: 'string' } },
      additionalProperties: false,
    },
    metadata: { note: 'private-test-data' },
    nodes: {
      one: { use: project },
      two: { use: project },
      events: { use: tracker, inputs: { limit: { $input: 'limit' } } },
    },
    provides: { zed: contract, changes: history, alpha: contract },
    exports: { zed: 'two.issues', changes: 'events.history', alpha: 'one.issues' },
  })
  const catalog = await openCatalog(request.policy)
  const ref = await add(designBlueprint(catalog, { root: child }).manifest)
  const selected = await findHarnesses({ ...request, ref })
  assert.equal(selected.expected, 2)
  assert.equal(selected.candidate.pinned, true)
  assert.equal(selected.candidate.resources, 3)
  assert.deepEqual(
    selected.candidate.tests.map((row) => [
      row.component,
      row.port,
      row.export,
      row.fixtures,
      row.readActions,
    ]),
    [
      [inbox, 'tickets', 'alpha', [], []],
      [tracker, 'history', 'changes', ['count', 'size'], ['current']],
    ],
  )
  assert.doesNotMatch(JSON.stringify(selected), /deployment-only|private-test-data/)
  await findHarnesses({ ...request, ref, save, review: selected.review })
  const wrapper = await read(saved('harness.json'))
  assert.deepEqual(wrapper.inputs, child.inputs)
  assert.doesNotMatch(JSON.stringify(wrapper), /deployment-only|private-test-data/)
  assert.deepEqual(wrapper.nodes.imported.inputs, { limit: { $input: 'limit' } })
  const updated = await openCatalog(request.policy)
  for (const inputs of [{}, { limit: 3 }]) {
    const graph = harnessGraph(updated, wrapper, inputs)
    assert.equal(graph.outputs.alpha.port, 'tickets')
    assert.equal(graph.outputs.changes.port, 'history')
  }
  assert.throws(() => harnessGraph(updated, wrapper, { limit: -1 }))
  const { checks } = await read(saved('checks-template.json'))
  assert.deepEqual(
    checks.map((row) => [row.port, row.fixtures]),
    [
      ['alpha', undefined],
      ['changes', ''],
    ],
  )
})

test('a workflow, transfer, move, incompatible export or unrelated leaf cannot serve as a harness', async (t) => {
  const { request, add } = await setup(t)
  const alternate = await add({
    name: component,
    version: '1.1.0',
    kind: 'Component',
    provider,
    provides: { tickets: contract },
  })
  const different = await add({ name: 'forge/other', kind: 'Capability', schema: { type: 'integer' } })
  const flow = await add(
    blueprint('flow', {
      workflows: { review: { on: 'desk.tickets.changed', invoke: 'desk.tickets.open', approval: true } },
    }),
  )
  const { manifest } = designBlueprint(await openCatalog(request.policy), {
    root: blueprint('stale'),
  })
  manifest.metadata['orgkit.dependencies'].selections[inbox].signer = digest('different key')
  const invalid = [
    flow,
    await add(manifest),
    await add(
      blueprint('nested', { nodes: { desk: { use: flow } }, exports: { issues: 'desk.issues' } }),
    ),
    await add(blueprint('move', { moves: { old: 'desk' } })),
    await add(blueprint('transfer', { nodes: { desk: { use: inbox, transfer: 'old' } } })),
    await add(blueprint('wrong', { provides: { issues: different } })),
    await add(blueprint('unrelated', { nodes: { desk: { use: alternate }, ignored: { use: inbox } } })),
  ]
  const list = await findHarnesses(request)
  assert.deepEqual(
    list.candidates.map((item) => item.ref),
    [project],
  )
  for (const ref of [...invalid, inbox, 'forge/project@^1.0.0'])
    await assert.rejects(findHarnesses({ ...request, ref }), undefined, ref)
})

test('an exact signed export still needs a usable behavior suite', async (t) => {
  const { request, add } = await setup(t)
  const provides = {}
  for (const port of ['missing', 'broken']) {
    const metadata =
      port === 'missing'
        ? {}
        : {
            'orgkit.behavior': { apiVersion: 'orgkit/behavior-v1', cases: [] },
          }
    provides[port] = await add({
      name: 'forge/' + port,
      kind: 'Capability',
      schema: { type: 'string' },
      metadata,
    })
  }
  const use = await add({ name: 'forge/empty', kind: 'Component', provider, provides })
  const root = blueprint('unready', {
    nodes: { desk: { use } },
    provides,
    exports: { missing: 'desk.missing', broken: 'desk.broken' },
  })
  const ref = await add(root)
  await write(request.root, { ...root, name: 'team/deployment' })
  const report = await findHarnesses(request)
  assert.equal(report.expected, 2)
  assert.deepEqual(report.candidates, [])
  await assert.rejects(findHarnesses({ ...request, ref }))
})

test('discovery pages count signed blueprints, including rejected records, in deterministic order', async (t) => {
  const { request, add } = await setup(t)
  const valid = [project]
  for (const n of [6, 8, 1, 0, 3, 5, 2, 4, 7]) {
    const ref = await add(blueprint('case-' + n, n === 2 ? { moves: { old: 'desk' } } : {}))
    if (n !== 2) valid.push(ref)
  }
  const first = await findHarnesses(request)
  assert.equal(first.nextOffset, 8)
  assert.equal(first.candidates.length, 7)
  const second = await findHarnesses({ ...request, offset: first.nextOffset })
  assert.equal(second.offset, 8)
  assert.equal(second.nextOffset, null)
  const refs = [...first.candidates, ...second.candidates].map((candidate) => candidate.ref)
  assert.deepEqual(refs, valid.sort())
  assert.deepEqual(
    (await findHarnesses({ ...request, ref: project })).candidate,
    second.candidates.at(-1),
  )
  for (const offset of [-1, 0.5]) await assert.rejects(findHarnesses({ ...request, offset }))
})

test('large harness pages stop before two MiB and resume at the first omitted candidate', async (t) => {
  const { request, add } = await setup(t)
  // The signed suite fits within 64 KiB. Repeating the fixture list for each
  // physical port makes eight otherwise valid candidates too large for a page.
  const fixtures = Array.from({ length: 750 }, (_, i) => 'fixture-' + String(i).padStart(38, '0'))
  const expected = fixtures.map(($fixture) => ({ $fixture }))
  const suite = { apiVersion: 'orgkit/behavior-v1', cases: [{ id: 'list', inputs: {}, expected }] }
  const listing = await add({
    name: 'forge/listing',
    kind: 'Capability',
    schema: { type: 'array', items: { type: 'string' } },
    metadata: { 'orgkit.behavior': suite },
  })
  const ports = Array.from({ length: 12 }, (_, i) => 'output' + i)
  const provides = Object.fromEntries(ports.map((name) => [name, listing]))
  const use = await add({ name: 'forge/lists', kind: 'Component', provider, provides })
  const root = blueprint('large', {
    nodes: { desk: { use } },
    provides,
    exports: Object.fromEntries(ports.map((name) => [name, 'desk.' + name])),
  })
  await write(request.root, root)
  const refs = []
  for (let i = 0; i < 8; i++) refs.push(await add({ ...root, name: 'forge/large-' + i }))

  const found = []
  let offset = 0
  do {
    const page = await findHarnesses({ ...request, offset })
    assert.equal(page.offset, offset)
    assert(Buffer.byteLength(JSON.stringify(page)) <= 2 * 1024 * 1024)
    for (const candidate of page.candidates) {
      found.push(candidate.ref)
      assert.equal(candidate.tests.length, ports.length)
      for (const row of candidate.tests) assert.deepEqual(row.fixtures, fixtures)
    }
    const { nextOffset } = page
    if (!offset) assert(nextOffset !== null && nextOffset < 8)
    if (nextOffset !== null) {
      assert(Number.isSafeInteger(nextOffset) && nextOffset > offset && nextOffset <= offset + 8)
      assert(nextOffset >= offset + page.candidates.length && nextOffset <= 1_000_000)
      // The fixture also contains the unrelated forge/project release.
      assert(nextOffset < refs.length + 1)
    }
    offset = nextOffset
  } while (offset !== null)
  assert.deepEqual(found, refs)
})

test('test-only providers need an exact mapping while shared providers keep their deployed release', async (t) => {
  const { request, add, file, save } = await setup(t)
  const helper = 'forge/helper'
  const other = 'forge/deployed'
  const addComponent = (name, provider) =>
    add({ name, provider, kind: 'Component', provides: { output: contract } })
  const fixture = await addComponent('forge/fixture', helper)
  const root = await read(request.root)
  root.nodes.extra = { use: await addComponent('forge/extra', other) }
  await write(request.root, root)
  await write(request.releases, { [provider]: adapter, [other]: adapter })
  const subset = await findHarnesses({ ...request, ref: project })
  assert.deepEqual(subset.bindings, { [provider]: adapter })
  const ref = await add(
    blueprint('helpers', { nodes: { desk: { use: inbox }, fixture: { use: fixture } } }),
  )
  const catalog = await openCatalog(request.policy)
  const alternate = await add({ ...catalog.packages.get(adapter).manifest, version: '1.1.0' })
  const candidates = (await findHarnesses(request)).candidates
  assert.deepEqual(candidates.find((item) => item.ref === ref).providers, [helper, provider])
  await assert.rejects(findHarnesses({ ...request, ref }))
  const testReleases = file('test-releases.json')
  const choice = { ...request, ref, testReleases }
  const valid = { [provider]: adapter, [helper]: alternate }
  for (const mapping of [
    { [provider]: adapter },
    { [helper]: alternate },
    { ...valid, [provider]: alternate },
    { ...valid, [other]: adapter },
    { ...valid, [helper]: inbox },
  ]) {
    await write(testReleases, mapping)
    await assert.rejects(findHarnesses(choice))
  }
  await write(testReleases, valid)
  const preview = await findHarnesses(choice)
  assert.deepEqual(preview.bindings, valid)
  // Changing an adapter used only by the deployment must invalidate approval
  // even when the generated test files would have stayed identical.
  await write(request.releases, { [provider]: adapter, [other]: alternate })
  const changed = await findHarnesses(choice)
  assert.deepEqual(changed.bindings, preview.bindings)
  assert.equal(changed.harness, preview.harness)
  assert.notEqual(changed.review, preview.review)
  await assert.rejects(findHarnesses({ ...choice, save, review: preview.review }))
  await write(request.releases, { [provider]: adapter, [other]: adapter })
  await write(testReleases, { ...valid, [helper]: adapter })
  assert.notEqual((await findHarnesses(choice)).review, preview.review)
  await assert.rejects(findHarnesses({ ...choice, save, review: preview.review }))
  await assert.rejects(readdir(save), { code: 'ENOENT' })
})

test('stale approvals and existing destinations never create or replace test inputs', async (t) => {
  const { request, save, saved } = await setup(t)
  const choice = { ...request, ref: project }
  const { review } = await findHarnesses(choice)
  const draft = await read(request.root)
  draft.title = 'Revised deployment'
  await write(request.root, draft)
  const current = await findHarnesses(choice)
  assert.notEqual(current.review, review)
  await assert.rejects(findHarnesses({ ...choice, save, review }))
  await assert.rejects(readdir(save), { code: 'ENOENT' })
  await mkdir(save)
  const approved = { ...choice, save, review: current.review }
  await assert.rejects(findHarnesses(approved))
  assert.deepEqual(await readdir(save), [])
  await writeFile(saved('harness.json'), 'user data')
  await assert.rejects(findHarnesses(approved))
  assert.equal(await readFile(saved('harness.json'), 'utf8'), 'user data')
  assert.deepEqual(await readdir(save), ['harness.json'])
})

test('grant-bearing and HTTP catalogs are refused before contacting any service', async (t) => {
  const { request, output } = await setup(t)
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request')
  })
  await assert.rejects(findHarnesses({ ...request, policy: output }), /no provider grants/)
  const catalog = await read(request.policy)
  catalog.sources.forge.location = 'https://registry.invalid/'
  await write(request.policy, catalog)
  await assert.rejects(findHarnesses(request), /local catalog/)
  assert.equal(network.mock.callCount(), 0)
})
