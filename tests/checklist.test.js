// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse } from '../core/behavior.js'
import { checkTemplate } from '../core/check-template.js'
import { planChecks } from '../core/checklist.js'
import { harnessGraph } from '../core/closure.js'
import { checkExpiry } from '../core/install-checks.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const inbox = component + '@1.0.0'
const adapter = 'forge/adapter@1.0.0'

async function setup(t) {
  const { base, file, options, output } = await activationFixture(t, true)
  const { root, policy, releases, checks } = options
  const request = { root, policy, releases }
  const proof = (await read(checks)).checks[0]
  async function add(manifest) {
    const entry = await publish(
      { apiVersion: 'orgkit/v1', title: 'Review', version: '1.0.0', ...manifest },
      file('registry'),
      file('publisher.key'),
    )
    const catalog = await read(policy)
    const ref = entry.name + '@' + entry.version
    catalog.sources.forge.snapshot[ref] = entry.sha256
    await write(policy, catalog)
    return ref
  }
  return { base, file, request, checks, proof, output, add }
}

test('one reviewed output covers both instances without running the adapter or changing files', async (t) => {
  const { base, file, request, checks, proof } = await setup(t)
  async function snapshot() {
    const entries = await readdir(base, { recursive: true, withFileTypes: true })
    const paths = entries
      .filter((f) => f.isFile())
      .map((f) => resolve(f.parentPath, f.name))
      .sort()
    return Promise.all(paths.map(async (path) => [path, sha(await readFile(path))]))
  }
  const before = await snapshot()
  const pending = await planChecks(request)
  assert.equal(pending.scope, 'evidence-checklist')
  assert.equal(pending.executed, false)
  assert.equal(pending.resources, 2)
  assert.equal(pending.expected, 1)
  assert.equal(pending.outputs.length, 1)
  assert.equal(pending.matched, 0)
  assert.equal(pending.complete, false)
  const [item] = pending.outputs
  assert.equal(item.component, inbox)
  assert.equal(item.port, 'tickets')
  assert.equal(item.contract, contract)
  assert.equal(item.adapter, adapter)
  assert.equal(item.provider, provider)
  assert.deepEqual(item.instances, ['mobile/desk', 'web/desk'])
  assert.deepEqual(item.exports, ['queue'])
  assert.match(item.suite, /^[0-9a-f]{64}$/)
  assert.equal(item.caseCount, 1)
  assert.deepEqual(item.fixtures, [])
  assert.deepEqual(item.readActions, [])
  assert.deepEqual(item.writeActions, ['open'])
  assert.equal(item.status, 'pending')
  assert.equal(item.review, undefined)
  const template = checkTemplate(pending)
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(template.checks.length, 1)
  assert.equal(template.checks[0].port, 'queue')
  for (const field of ['harness', 'evidence', 'publicKey', 'reviewer', 'review'])
    assert.equal(template.checks[0][field], '')
  const complete = await planChecks({ ...request, checks })
  assert.equal(complete.complete, true)
  assert.throws(() => checkTemplate(complete), /no submitted checks/)
  assert.equal(complete.matched, 1)
  assert.equal(complete.executed, false)
  assert.deepEqual(complete.outputs, [
    { ...item, status: 'verified', reviewer: proof.reviewer, review: proof.review },
  ])
  assert.deepEqual(await planChecks(request), pending)
  assert.deepEqual(await snapshot(), before)
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})

test('an additional version plus a sibling port need their own checks even on the same adapter', async (t) => {
  const { request, checks, add } = await setup(t)
  const next = await add({
    name: component,
    version: '1.1.0',
    kind: 'Component',
    provider,
    provides: { tickets: contract, alerts: contract },
  })
  const root = await read(request.root)
  root.nodes.first = { use: next }
  root.provides.aux = contract
  root.exports.aux = 'mobile.issues'
  root.provides.alarm = contract
  root.exports.alarm = 'first.alerts'
  await write(request.root, root)
  const plan = await planChecks(request)
  assert.deepEqual(
    plan.outputs.map((entry) => entry.exports),
    [['aux', 'queue'], ['alarm'], []],
  )
  // Two aliases for the old leaf, one alias for the new alerts port and
  // no alias for the new tickets port. The template must not invent a choice.
  assert.deepEqual(
    checkTemplate(plan).checks.map((item) => item.port),
    ['tickets', 'alarm', 'tickets'],
  )
  const result = await planChecks({ ...request, checks })
  assert.equal(result.resources, 3)
  assert.equal(result.complete, false)
  assert.equal(result.expected, 3)
  assert.equal(result.matched, 1)
  assert.deepEqual(
    result.outputs.map((entry) => [entry.component, entry.port, entry.status]),
    [
      [inbox, 'tickets', 'verified'],
      [next, 'alerts', 'pending'],
      [next, 'tickets', 'pending'],
    ],
  )
})

test('different signed harnesses can reuse an export name while covering distinct leaves', async (t) => {
  const { request, checks, add, proof, file } = await setup(t)
  const use = await add({
    kind: 'Component',
    name: 'forge/secondary',
    provider,
    provides: { work: contract },
  })
  const root = await read(request.root)
  root.nodes.extra = { use }
  await write(request.root, root)
  const partial = await planChecks({ ...request, checks })
  assert.deepEqual(
    partial.outputs.map((item) => item.status),
    ['verified', 'pending'],
  )
  const install = { ...request, checks, destination: file('other-installation') }
  await assert.rejects(installBlueprint(install), /Missing behavior checks/)

  // A second synthetic test host observed the other component. Reuse the
  // approved suite and fixture digests, but commit to its own release set.
  const harness = await read(file(proof.harness))
  harness.nodes = { runner: { use } }
  harness.exports.queue = 'runner.work'
  const catalog = await openCatalog(request.policy)
  const graph = harnessGraph(catalog, harness, {})
  const bindings = releaseBindings(
    catalog,
    graph.selections,
    graph.resources,
    await read(request.releases),
    false,
  )
  const signed = await read(file(proof.evidence))
  const report = JSON.parse(Buffer.from(signed.payload, 'base64url'))
  report.subject = bindings.subject
  report.predicate.publishers = bindings.publishers
  report.predicate.blueprint = digest(harness)
  report.predicate.cases[0].lock = digest('other host')
  const second = { ...proof, harness: 'second.json', evidence: 'second.jws', review: digest(report) }
  await write(file(second.harness), harness)
  await write(file(second.evidence), await endorse(report, file('reviewer.key'), second.review))
  await write(checks, { apiVersion: 'orgkit/install-checks-v1', checks: [second, proof] })
  const complete = await planChecks({ ...request, checks })
  assert.equal(complete.complete, true)
  assert.equal(complete.matched, 2)
  assert.deepEqual(
    complete.outputs.map((item) => item.review),
    [proof.review, second.review],
  )
  const preview = await installBlueprint(install)
  assert.equal(preview.executed, false)
  assert.deepEqual(
    preview.checks.map((item) => item.review),
    [second.review, proof.review],
  )
})

test('the checklist distinguishes missing and malformed suites and reveals fixture names only', async (t) => {
  const { base, request, checks, add } = await setup(t)
  const schema = { type: 'string' }
  const bare = { kind: 'Capability', schema }
  const missing = await add({ ...bare, name: 'forge/bare' })
  const invalid = await add({
    ...bare,
    name: 'forge/broken',
    metadata: { 'orgkit.behavior': { apiVersion: 'orgkit/behavior-v1', cases: [] } },
  })
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [
      {
        id: 'check',
        inputs: { request: [{ branch: { $fixture: 'branch' } }] },
        expected: { $fixture: 'revision' },
        reads: [{ action: 'current', input: { $fixture: 'branch' }, expected: 'private-test-value' }],
        events: [{ event: 'changed', data: { $fixture: 'commit' } }],
      },
    ],
  }
  const revision = await add({
    ...bare,
    name: 'forge/revision',
    events: { changed: schema },
    actions: { current: { description: 'Read head', input: schema, output: schema, effect: 'read' } },
    metadata: { 'orgkit.behavior': suite },
  })
  const tracker = await add({
    name: 'forge/tracker',
    kind: 'Component',
    provider,
    provides: { revision, missing, invalid },
  })
  const root = await read(request.root)
  root.nodes.tracker = { use: tracker }
  await write(request.root, root)
  const result = await planChecks({ ...request, checks })
  assert.equal(result.expected, 4)
  assert.equal(result.matched, 1)
  assert.equal(result.complete, false)
  const [, broken, absent, valid] = result.outputs
  assert.equal(broken.status, 'invalid-suite')
  assert.equal(broken.suite, null)
  assert.equal(absent.status, 'missing-suite')
  assert.equal(absent.suite, null)
  assert.equal(valid.status, 'pending')
  assert.equal(valid.suite, digest(suite))
  assert.deepEqual(valid.fixtures, ['branch', 'commit', 'revision'])
  assert.deepEqual(valid.readActions, ['current'])
  assert.deepEqual(valid.writeActions, [])
  const text = JSON.stringify(result)
  assert(!text.includes(JSON.stringify(base).slice(1, -1)))
  assert.doesNotMatch(text, /private-test-value|unexpected-execution|reviewer\.pub|proof\.jws/)
  const pending = await planChecks(request)
  assert.throws(() => checkTemplate(pending))
  root.nodes.tracker.use = await add({
    name: 'forge/tracker',
    version: '1.1.0',
    kind: 'Component',
    provider,
    provides: { revision },
  })
  await write(request.root, root)
  const template = checkTemplate(await planChecks(request))
  assert(!Object.hasOwn(template.checks[0], 'fixtures'))
  assert.equal(template.checks[1].fixtures, '')
  assert.doesNotMatch(JSON.stringify(template), /branch|private-test-value|commit/)
})

test('unapproved, duplicated or invalid proof submissions are refused', async (t) => {
  const { request, proof, checks, file } = await setup(t)
  const verify = () => planChecks({ ...request, checks })
  await write(file('inputs.json'), { revision: 'private-test-value' })
  for (const entries of [
    [{ ...proof, review: digest('unapproved statement') }],
    [{ ...proof, reviewer: digest('wrong reviewer') }],
    [{ ...proof, fixtures: 'inputs.json' }],
    [{ ...proof, port: 'tickets' }],
    [proof, proof],
  ]) {
    await write(checks, { apiVersion: 'orgkit/install-checks-v1', checks: entries })
    await assert.rejects(verify())
  }
  await writeFile(
    checks,
    '{"checks":[],"checks":[' + JSON.stringify(proof) + '],"apiVersion":"orgkit/install-checks-v1"}',
  )
  await assert.rejects(verify(), /Duplicate key/i)
  await write(checks, { apiVersion: 'orgkit/install-checks-v1', checks: [proof] })
  assert.equal((await verify()).complete, true)
  const envelope = await read(file(proof.evidence))
  await write(file(proof.evidence), { ...envelope, signature: Buffer.alloc(64).toString('base64url') })
  await assert.rejects(verify())
})

test('the checklist rechecks the observation expiry on each invocation', async (t) => {
  const { request, checks } = await setup(t)
  assert.equal((await planChecks({ ...request, checks })).complete, true)
  const later = Date.now() + 31 * 86400000
  t.mock.method(Date, 'now', () => later)
  await assert.rejects(planChecks({ ...request, checks }), /expired/i)
})

test('a reviewer must also be independent of deployment-only publishers', async (t) => {
  const { request, checks, file, proof } = await setup(t)
  const extra = {
    apiVersion: 'orgkit/v1',
    kind: 'Component',
    title: 'Extra',
    version: '1.0.0',
    name: 'other/extra',
    provider,
    provides: { queue: contract },
  }
  const entry = await publish(extra, file('other'), file('reviewer.key'))
  const policy = await read(request.policy)
  policy.sources.other = {
    publicKey: proof.publicKey,
    fingerprint: proof.reviewer,
    location: 'other',
    snapshot: { 'other/extra@1.0.0': entry.sha256 },
  }
  await write(request.policy, policy)
  // An unrelated catalog entry is allowed. Selecting it as a new deployment
  // dependency makes the previously independent reviewer a publisher.
  assert.equal((await planChecks({ ...request, checks })).complete, true)
  const root = await read(request.root)
  root.nodes.extra = { use: 'other/extra@1.0.0' }
  await write(request.root, root)
  await assert.rejects(planChecks({ ...request, checks }), /reviewer.*publisher/i)
})

test('a valid proof for byte-identical code cannot authorize a different adapter release', async (t) => {
  const { request, checks, proof, file, add } = await setup(t)
  const record = (await openCatalog(request.policy)).packages.get(adapter)
  const alternate = await add({ ...record.manifest, version: '1.1.0' })
  await write(file('tested.json'), { [provider]: adapter })
  await write(checks, {
    apiVersion: 'orgkit/install-checks-v1',
    checks: [{ ...proof, releases: 'tested.json' }],
  })
  assert.equal((await planChecks({ ...request, checks })).complete, true)
  await write(request.releases, { [provider]: alternate })
  assert.equal((await planChecks(request)).outputs[0].adapter, alternate)
  await assert.rejects(planChecks({ ...request, checks }))
})

test('only local grant-free catalogs are accepted, before any network call', async (t) => {
  const { request, output } = await setup(t)
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unexpected request')
  })
  await assert.rejects(planChecks({ ...request, policy: output }))
  const catalog = await read(request.policy)
  catalog.sources.forge.location = 'https://registry.invalid/'
  await write(request.policy, catalog)
  await assert.rejects(planChecks(request))
  assert.equal(network.mock.callCount(), 0)
})

test('invalid literals, fixture placeholders and write operations invalidate the whole suite', async (t) => {
  const { request, add } = await setup(t)
  const queue = (await openCatalog(request.policy)).packages.get(contract).manifest
  const example = queue.metadata['orgkit.behavior'].cases[0]
  const invalid = {
    duplicate: [example, example],
    value: [{ ...example, expected: -1 }],
    event: [{ ...example, events: [{ event: 'changed', data: 'wrong' }] }],
    unknown: [{ ...example, events: [{ event: 'added', data: 0 }] }],
    write: [{ ...example, reads: [{ action: 'open', input: 0, expected: 1 }] }],
    read: [{ ...example, reads: [{ action: 'recent', input: -1, expected: 1 }] }],
    reserved: [{ ...example, expected: { $fixture: 'constructor' } }],
    mixed: [{ ...example, inputs: { config: [{ $fixture: 'valid', other: 1 }] } }],
  }
  const provides = {}
  for (const [port, cases] of Object.entries(invalid)) {
    provides[port] = await add({
      ...queue,
      name: 'forge/' + port,
      metadata: { 'orgkit.behavior': { apiVersion: 'orgkit/behavior-v1', cases } },
    })
  }
  const root = await read(request.root)
  root.nodes.extra = {
    use: await add({ name: 'forge/tracker', kind: 'Component', provider, provides }),
  }
  await write(request.root, root)
  const report = await planChecks(request)
  assert.equal(report.expected, Object.keys(invalid).length + 1)
  for (const row of report.outputs.slice(1)) {
    assert.equal(row.status, 'invalid-suite', row.port)
    assert.equal(row.suite, null)
    assert.deepEqual(row.fixtures, [])
    assert.deepEqual(row.readActions, [])
    assert.deepEqual(row.writeActions, ['open'])
  }
})

test('the 256 check limit counts distinct outputs after grouping instances', async (t) => {
  const { request, add } = await setup(t)
  const root = await read(request.root)
  for (const name of ['first', 'second', 'third']) {
    const provides = Object.fromEntries(Array.from({ length: 85 }, (_, i) => ['port' + i, contract]))
    const use = await add({ name: 'forge/' + name, kind: 'Component', provider, provides })
    root.nodes[name] = { use }
  }
  await write(request.root, root)
  const plan = await planChecks(request)
  assert.equal(plan.expected, 256)
  assert.equal(checkTemplate(plan).checks.length, 256)
  const provides = { extra: contract }
  root.nodes.extra = {
    use: await add({ name: 'forge/extra', kind: 'Component', provider, provides }),
  }
  await write(request.root, root)
  await assert.rejects(planChecks(request), /256 required checks/)
})

test('proofs and sources are still fresh together at the end of the scan', () => {
  const end = Date.parse('2026-03-31T12:00:00.000Z')
  const expired = { completed: '2026-03-01T12:00:00.000Z' }
  const recent = { completed: '2026-03-31T11:00:00.000Z' }
  const source = { expires: '2026-04-01T12:00:00.000Z' }
  const catalog = { policy: { sources: { forge: source } } }
  checkExpiry(catalog, [expired, recent], end)
  assert.throws(() => checkExpiry(catalog, [expired, recent], end + 1), /Expired installation evidence/)
  source.expires = new Date(end).toISOString()
  assert.throws(() => checkExpiry(catalog, [], end), /Expired installation source/)
})

test('the byte budget counts suite details once per port even for one shared contract', async (t) => {
  const { request, add } = await setup(t)
  const inputs = Object.fromEntries(
    Array.from({ length: 500 }, (_, i) => ['value' + i, { $fixture: 'sample'.repeat(7) + i }]),
  )
  const large = await add({
    name: 'forge/large',
    kind: 'Capability',
    schema: { type: 'string' },
    metadata: {
      'orgkit.behavior': {
        apiVersion: 'orgkit/behavior-v1',
        cases: [{ id: 'sample', inputs, expected: 'ok' }],
      },
    },
  })
  const root = await read(request.root)
  for (const [name, count] of [
    ['first', 1],
    ['second', 100],
  ]) {
    const provides = Object.fromEntries(Array.from({ length: count }, (_, i) => ['port' + i, large]))
    const use = await add({ name: 'forge/' + name, kind: 'Component', provider, provides })
    root.nodes[name] = { use }
    await write(request.root, root)
    if (count === 1) assert.equal((await planChecks(request)).outputs[0].fixtures.length, 500)
  }
  await assert.rejects(planChecks(request), /Checklist too large/)
})

test('a component without an output keeps an otherwise covered deployment incomplete', async (t) => {
  const { request, add, checks } = await setup(t)
  const sink = await add({ name: 'forge/sink', kind: 'Component', provider, provides: {} })
  const root = await read(request.root)
  root.nodes.extra = { use: sink }
  await write(request.root, root)
  const report = await planChecks({ ...request, checks })
  assert.equal(report.matched, 1)
  assert.equal(report.expected, 1)
  assert.equal(report.complete, false)
  assert.deepEqual(report.untestable, [sink])
  const pending = await planChecks(request)
  assert.throws(() => checkTemplate(pending))
})
