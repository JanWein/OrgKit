// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint } from '../core/closure.js'
import { publishAdapter } from '../core/distribution.js'
import { profile } from '../core/ecosystem.js'
import { intake } from '../core/intake.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish, signatureData } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const project = 'forge/project@1.0.0'
const git = 'forge/git@1.0.0'
const nextGit = 'forge/git@1.1.0'
const paired = 'forge/paired@1.0.0'
const revision = 'forge/revision@1.0.0'
const queue = 'forge/queue@1.0.0'
const adapter = 'forge/tools@1.0.0'
const headTest = 'checks/project@1.0.0'
const nextTest = 'checks/other@1.0.0'
const queueTest = 'checks/issues@1.0.0'
const behavior = (expected) => ({
  apiVersion: 'orgkit/behavior-v1',
  cases: [{ id: 'initial', inputs: {}, expected }],
})
const head = behavior({ project: 'project-demo', commit: { $fixture: 'commit' } })
const metadata = (ports) => ({ 'orgkit.suites': { apiVersion: 'orgkit/suites-v1', ports } })

// The application and test publisher never share a signing key. All mirrors
// are disposable local directories, including the adapter in the listing.
async function fixture(t, { embedded = false, variants = false } = {}) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const sample = (name) => read(resolve(examples, 'projects', name + '.json'))
  const sources = {},
    publishers = {},
    keys = {}
  for (const ns of ['forge', 'checks']) {
    const { publicKey, privateKey } = await keygen(file(ns))
    keys[ns] = privateKey
    const location = file(ns)
    sources[ns] = { location, publicKey }
    publishers[ns] = { location, fingerprint: publicFingerprint(await readFile(publicKey)) }
  }
  const offer = (manifest) => {
    const ns = manifest.name.split('/')[0]
    return publish(manifest, file(ns), keys[ns])
  }
  for (const name of ['git', 'revision', 'queue', 'tickets', 'channel', 'channel-log']) {
    const manifest = await sample('catalog/' + name)
    if (embedded && name === 'revision') manifest.metadata = { 'orgkit.behavior': head }
    await offer(manifest)
  }
  const root = await sample('blueprints/project')
  await offer(root)
  await publishAdapter(
    'forge/tools',
    '1.0.0',
    resolve(examples, 'projects/provider.mjs'),
    file('forge'),
    keys.forge,
  )
  if (variants) {
    await offer({ ...(await sample('catalog/git')), version: '1.1.0' })
    await offer({
      ...root,
      name: 'forge/paired',
      nodes: { ...root.nodes, newer: { use: nextGit } },
      provides: { ...root.provides, alternate: revision },
      exports: { ...root.exports, alternate: 'newer.head' },
    })
  }
  const policy = file('author.json')
  await write(policy, { sources: { forge: sources.forge }, providers: {} })
  const catalog = await openCatalog(policy)
  const pinned = (root) => designBlueprint(catalog, { root }).manifest
  const probe = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'checks/project',
    version: '1.0.0',
    title: 'Verify the project head',
    nodes: { repo: root.nodes.repo },
    provides: { head: revision },
    exports: { head: 'repo.head' },
    metadata: metadata({ head }),
  }
  const issues = {
    ...probe,
    name: 'checks/issues',
    nodes: { ...probe.nodes, tracker: root.nodes.tracker },
    provides: { queue },
    exports: { queue: 'tracker.queue' },
    metadata: metadata({ queue: behavior({ opened: 0 }) }),
  }
  const harness = pinned(probe)
  await offer(harness)
  const second = await offer(pinned(issues))
  if (variants) {
    await offer({ ...probe, name: 'checks/unpinned' })
    await offer(pinned({ ...probe, name: 'checks/second' }))
    await offer(pinned({ ...probe, name: 'checks/unknown', metadata: metadata({ branch: head }) }))
    const unsafe = behavior({ opened: 0 })
    unsafe.cases[0].reads = [{ action: 'open', input: {}, expected: {} }]
    await offer(pinned({ ...issues, name: 'checks/write', metadata: metadata({ queue: unsafe }) }))
    await offer(pinned({ ...root, name: 'checks/workflow', metadata: metadata({ head }) }))
    const repo = { use: nextGit }
    await offer(pinned({ ...issues, name: 'checks/helper', nodes: { ...issues.nodes, repo } }))
    // Both the project and the harness rename the leaf's physical head port.
    const alias = (name, use, latest) =>
      offer(
        pinned({
          ...probe,
          name: 'checks/' + name,
          nodes: { repo: { use } },
          provides: { latest: revision },
          exports: { latest: 'repo.head' },
          metadata: metadata({ latest }),
        }),
      )
    await alias('other', nextGit, head)
    await alias('alias', git, head)
    await offer(
      pinned({
        ...probe,
        name: 'checks/ambiguous',
        provides: { head: revision, latest: revision },
        exports: { head: 'repo.head', latest: 'repo.head' },
        metadata: metadata({ head, latest: head }),
      }),
    )
    await alias('changed', nextGit, behavior({ project: 'changed', commit: { $fixture: 'commit' } }))
    await alias(
      'reordered',
      nextGit,
      behavior({ commit: { $fixture: 'commit' }, project: 'project-demo' }),
    )
  }
  // Sign deliberately different whitespace to catch JSON reserialization.
  const index = await read(file('checks/index.json'))
  const entry = index.packages.find((item) => item.name === harness.name)
  const bytes = Buffer.from(JSON.stringify(harness) + '\r\n')
  entry.sha256 = sha(bytes)
  entry.signature = sign(null, signatureData(entry), await readFile(keys.checks)).toString('base64')
  const original = file('checks/' + entry.sha256 + '.json')
  await writeFile(original, bytes)
  await write(file('checks/index.json'), index)
  await write(policy, { sources, providers: {} })
  const listings = []
  for (const namespace of Object.keys(sources)) {
    const info = file(namespace + '-profile.json')
    await write(info, {
      namespace,
      owner: 'Team',
      license: 'MIT',
      source: 'https://example.org',
      location: 'https://registry.invalid/' + namespace,
      expires: new Date(Date.now() + 3600000).toISOString(),
    })
    listings.push(await profile(policy, info, keys[namespace], true))
  }
  const options = {
    catalogOnly: true,
    roots: [git],
    suites: [headTest],
    destination: file('recipient'),
    anchors: file('anchors.json'),
    indexes: file('indexes.json'),
  }
  const anchors = { apiVersion: 'orgkit/intake-v1', publishers }
  await write(options.anchors, anchors)
  await write(options.indexes, {
    apiVersion: 'orgkit/indexes-v1',
    indexes: { directory: { file: 'listings.json' } },
  })
  await write(file('listings.json'), listings)
  const signer = publishers.checks.fingerprint
  const binding = { harness: headTest, port: 'head', sha256: entry.sha256, signer }
  const tracker = { harness: queueTest, port: 'queue', sha256: second.sha256, signer }
  const adapters = { 'forge/git': adapter, 'forge/tickets': adapter, 'forge/channel-log': adapter }
  const releases = file('releases.json')
  await write(releases, adapters)
  const deployment = {
    ...options,
    catalogOnly: false,
    roots: undefined,
    root: project,
    as: 'local/team@1.0.0',
    suites: [headTest, queueTest],
    releases,
  }
  return { file, options, deployment, anchors, original, binding, tracker, adapters }
}

test('authoring opts into a separate signed test blueprint without importing code or changing the contract', async (t) => {
  const { options, original, binding, file } = await fixture(t)
  const plain = await intake({ ...options, suites: undefined })
  assert.equal(plain.ready, true)
  assert.equal(plain.behaviorSuites, undefined)
  assert.equal(plain.suiteLinks, undefined)
  assert.deepEqual(
    plain.releases.map((r) => r.name),
    [git, revision],
  )
  const report = await intake(options)
  assert.deepEqual(report.issues, [])
  assert.equal(report.ready, true)
  assert.deepEqual(report.behaviorSuites, { [revision]: binding })
  assert.deepEqual(report.links, plain.links)
  assert.deepEqual(report.interfaces, plain.interfaces)
  assert.deepEqual(
    report.releases.map((r) => r.name),
    [headTest, git, revision],
  )
  assert.deepEqual(
    report.suiteLinks.find((edge) => edge.selected === git),
    { root: headTest, parent: headTest, request: git, selected: git },
  )
  assert.equal(report.executed, false)
  assert.equal(report.providerGrantsAdded, 0)
  assert(!existsSync(options.destination))
  await assert.rejects(intake({ ...options, review: plain.review }), /review changed/i)
  const { output } = await intake({ ...options, review: report.review })
  const catalog = await openCatalog(output)
  assert.deepEqual(catalog.policy.behaviorSuites, report.behaviorSuites)
  assert.deepEqual(catalog.policy.providers, {})
  assert.deepEqual([...catalog.packages.keys()].sort(), [headTest, git, revision])
  assert.deepEqual(
    await readFile(file('recipient/registry-checks/' + binding.sha256 + '.json')),
    await readFile(original),
  )
  const contract = catalog.packages.get(revision)
  assert.equal(contract.sha256, plain.releases.find((r) => r.name === revision).sha256)
  assert.equal(contract.manifest.metadata?.['orgkit.behavior'], undefined)
  for (const name of ['bindings.json', 'draft.json']) assert(!existsSync(file('recipient/' + name)))
})

test('deployment keeps suite dependencies separate from the draft, provider mappings and deployment links', async (t) => {
  const { deployment, adapters, file, binding, tracker } = await fixture(t)
  const plain = await intake({ ...deployment, suites: undefined })
  const report = await intake(deployment)
  assert.deepEqual(report.issues, [])
  assert.equal(report.ready, true)
  assert.deepEqual(report.behaviorSuites, { [revision]: binding, [queue]: tracker })
  for (const field of ['draft', 'resources', 'providers', 'links'])
    assert.deepEqual(report[field], plain[field])
  assert.deepEqual([...new Set(report.suiteLinks.map((edge) => edge.root))], deployment.suites)
  const reversed = { ...deployment, suites: [queueTest, headTest] }
  await assert.rejects(intake({ ...reversed, review: report.review }), /review changed/i)
  assert(!existsSync(deployment.destination))
  const { output } = await intake({ ...deployment, review: report.review })
  const policy = await read(output)
  assert.deepEqual(policy.behaviorSuites, report.behaviorSuites)
  assert.deepEqual(policy.providers, {})
  assert.deepEqual(await read(file('recipient/bindings.json')), adapters)
  assert.equal((await read(file('recipient/draft.json'))).nodes.imported.use, project)
})

async function denied(options, code) {
  const report = await intake(options)
  assert.equal(report.ready, false, JSON.stringify(options.suites))
  assert.equal(report.review, undefined)
  assert(
    report.issues.some((issue) => issue.code === code),
    JSON.stringify(report.issues),
  )
  assert(!existsSync(options.destination))
}

test('the suite publisher, release withdrawal and exact signed bytes are rechecked on approval', async (t) => {
  const { options, anchors, original, binding } = await fixture(t)
  const { review } = await intake(options)
  const { forge, checks } = anchors.publishers
  for (const [publishers, code] of [
    [{ forge }, 'publisher-unapproved'],
    [{ forge, checks: { ...checks, revoked: [binding.sha256] } }, 'release-revoked'],
  ]) {
    await write(options.anchors, { ...anchors, publishers })
    await denied(options, code)
    await assert.rejects(intake({ ...options, review }), /incomplete/i)
  }
  await write(options.anchors, anchors)
  await writeFile(original, Buffer.concat([await readFile(original), Buffer.from(' ')]))
  await denied(options, 'release-unverified')
  await assert.rejects(intake({ ...options, review }), /incomplete/i)
  assert(!existsSync(options.destination))
})

test('a suite cannot select an unrelated release, expand helper scope, run a workflow or bind a contract twice', async (t) => {
  const { options, deployment } = await fixture(t, { variants: true })
  for (const name of ['unpinned', 'unknown', 'write', 'workflow', 'other', 'helper']) {
    const suites = ['checks/' + name + '@1.0.0']
    await denied({ ...deployment, suites }, 'invalid-suite')
  }
  await denied({ ...options, suites: [headTest, 'checks/second@1.0.0'] }, 'invalid-suite')
  await denied({ ...options, suites: [queueTest] }, 'invalid-suite')
  await denied({ ...options, suites: [adapter] }, 'wrong-kind')
  await denied({ ...deployment, as: headTest }, 'invalid-composition')
})

test('an embedded behavior suite cannot be replaced with a separately signed one', async (t) => {
  const { options } = await fixture(t, { embedded: true })
  await denied(options, 'invalid-suite')
  await denied({ ...options, byOutput: true }, 'invalid-suite')
})

test('by-output requires a fresh review even for a single authoring output', async (t) => {
  const { options, binding } = await fixture(t)
  const standard = await intake(options)
  assert.deepEqual(await intake({ ...options, byOutput: false }), standard)
  const request = { ...options, byOutput: true }
  const report = await intake(request)
  const expected = {
    [revision]: { suite: digest(head), outputs: { [git + '#head']: binding } },
  }
  assert.deepEqual(standard.behaviorSuites, { [revision]: binding })
  assert.deepEqual(report.issues, [])
  assert.deepEqual(report.behaviorSuites, expected)
  await assert.rejects(intake({ ...request, review: standard.review }), /review changed/i)
  assert(!existsSync(options.destination))
  const { output } = await intake({ ...request, review: report.review })
  const { policy } = await openCatalog(output)
  assert.deepEqual(policy.behaviorSuites, expected)
  assert.deepEqual(policy.providers, {})
})

test('by-output binds identical vectors to two releases of one physical port despite export aliases', async (t) => {
  const { deployment, file, binding, adapters } = await fixture(t, { variants: true })
  const shared = { ...deployment, root: paired, suites: [headTest, nextTest] }
  // The default contract-wide binding still rejects the second harness.
  await denied(shared, 'invalid-suite')
  const request = { ...shared, byOutput: true }
  const report = await intake(request)
  assert.deepEqual(report.issues, [])
  assert.equal(report.ready, true)
  assert.equal(report.executed, false)
  const index = await read(file('checks/index.json'))
  const { sha256 } = index.packages.find((entry) => entry.name === 'checks/other')
  const expected = {
    [revision]: {
      suite: digest(head),
      outputs: {
        [git + '#head']: binding,
        [nextGit + '#head']: { harness: nextTest, port: 'latest', sha256, signer: binding.signer },
      },
    },
  }
  assert.deepEqual(report.behaviorSuites, expected)
  const { output } = await intake({ ...request, review: report.review })
  const { policy } = await openCatalog(output)
  assert.deepEqual(policy.behaviorSuites, expected)
  assert.deepEqual(policy.providers, {})
  assert.deepEqual(await read(file('recipient/bindings.json')), adapters)
})

test('by-output rejects ambiguous physical outputs, unequal vector bytes and unselected components', async (t) => {
  const { deployment } = await fixture(t, { variants: true })
  const request = { ...deployment, byOutput: true }
  await denied({ ...request, suites: ['checks/ambiguous@1.0.0'] }, 'invalid-suite')
  // A changed property order alone changes the literal digest of the suite.
  for (const name of ['alias', 'second', 'changed', 'reordered']) {
    const suites = [headTest, 'checks/' + name + '@1.0.0']
    await denied({ ...request, root: paired, suites }, 'invalid-suite')
  }
  // The original project contains only git@1.0.0. A test must not add
  // git@1.1.0 as either its target or a helper for the selected tracker.
  for (const harness of [nextTest, 'checks/helper@1.0.0'])
    await denied({ ...request, suites: [harness] }, 'invalid-suite')
})

test('suite selections require one to eight distinct exact releases, disjoint from all roots', async (t) => {
  const { options, deployment } = await fixture(t)
  const many = Array.from({ length: 9 }, (_, i) => 'checks/test-' + i + '@1.0.0')
  for (const request of [options, deployment]) {
    await assert.rejects(intake({ ...request, byOutput: true, suites: undefined }))
    await assert.rejects(intake({ ...request, byOutput: 'true' }))
    for (const suites of [
      [],
      null,
      headTest,
      [headTest, headTest],
      ['checks/project@^1.0.0'],
      many,
      [request.root || git],
    ])
      await assert.rejects(intake({ ...request, suites }))
    const report = await intake({ ...request, suites: many.slice(0, 8) })
    assert.equal(report.ready, false)
    assert(report.issues.some((issue) => issue.code === 'release-missing'))
  }
  await assert.rejects(intake({ ...options, roots: [git, headTest] }))
  assert(!existsSync(options.destination))
})
