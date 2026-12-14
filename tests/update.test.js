import assert from 'node:assert/strict'
import { test } from 'node:test'
import { designBlueprint, updateGraph } from '../core/closure.js'
import { digest, pretty, read, sha } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { validateManifest } from '../core/schema.js'
import { reviewUpdate, stagedUpdate } from '../core/update.js'
import { scratch } from './support.js'
import { updateFixture } from './update-fixture.js'

async function setup(t) {
  const { draft: root, updates, policy } = await updateFixture(await scratch(t))
  const { packages } = await openCatalog(policy)
  return { root, updates, catalog: { packages } }
}

// Model further versions in the already verified graph for isolated comparisons.
// The API and CLI tests verify actual signed registry and revocation boundaries.
function add(catalog, manifest, signer = 'a'.repeat(64)) {
  validateManifest(manifest)
  const ref = manifest.name + '@' + manifest.version
  catalog.packages.set(ref, { manifest, signer, sha256: sha(pretty(manifest)) })
  return ref
}
function copy(catalog, ref, version) {
  const m = structuredClone(catalog.packages.get(ref).manifest)
  if (m.metadata) delete m.metadata['orgkit.dependencies']
  m.version = version
  return m
}

test('removing a nested approval is visible even with identical targets, counts and resource versions', async (t) => {
  const { catalog, root, updates } = await setup(t)
  root.nodes.source.inputs.project = 'private-project'
  root.description = 'private-description'
  const original = structuredClone({ root, updates })
  const report = reviewUpdate(catalog, { root, updates })
  assert.deepEqual({ root, updates }, original)
  assert.deepEqual(report.before, { resources: 3, workflows: 2 })
  assert.deepEqual(report.before, report.after)
  assert.deepEqual(report.resources, [])
  assert.deepEqual(report.warnings, ['approval-removed', 'automatic-action'])
  assert.deepEqual(report.workflows, [
    {
      name: 'source/notify',
      operation: 'change',
      ...Object.fromEntries(
        ['before', 'after'].map((side) => [
          side,
          {
            on: 'source/desk.queue.created',
            invoke: 'source/desk.channel.post',
            source: 'source/desk/tracker.queue.created',
            target: 'source/desk/team.channel.post',
            approval: side === 'before',
            attempts: 1,
            effect: 'write',
          },
        ]),
      ),
      fields: ['approval'],
    },
  ])
  assert.equal(report.review, reviewUpdate(catalog, original).review)
  assert.doesNotMatch(JSON.stringify(report), /private-|credentials|token|metadata|orgkit.dependencies/)
  root.nodes.source.inputs.project = 'different-project'
  assert.notEqual(report.review, reviewUpdate(catalog, { root, updates }).review)
})

test('unchanged logical route exposes a redirected alias, changed filter and recovery policy', async (t) => {
  const { catalog, root, updates } = await setup(t)
  const desk = copy(catalog, 'forge/triage@1.0.0', '1.1.0')
  desk.nodes.private = desk.nodes.team
  delete desk.nodes.team
  desk.exports.channel = 'private.channel'
  const project = copy(catalog, root.nodes.source.use, '1.2.0')
  project.nodes.desk.use = add(catalog, desk)
  project.workflows.notify.attempts = 4
  project.workflows.notify.when = { project: 'hidden-filter-value' }
  updates.source = add(catalog, project)
  const report = reviewUpdate(catalog, { root, updates })
  const [change] = report.workflows
  assert.deepEqual(change.fields, ['target', 'attempts', 'mapping'])
  assert.equal(change.before.invoke, change.after.invoke)
  assert.equal(change.before.target, 'source/desk/team.channel.post')
  assert.equal(change.after.target, 'source/desk/private.channel.post')
  assert.deepEqual(report.exports, [
    {
      port: 'channel',
      before: 'source/desk/team.channel',
      after: 'source/desk/private.channel',
    },
  ])
  assert.deepEqual(
    report.resources.map((r) => [r.id, r.operation]),
    [
      ['source/desk/private', 'add'],
      ['source/desk/team', 'remove'],
    ],
  )
  assert.deepEqual(report.warnings, [
    'export-changed',
    'resource-removed',
    'route-changed',
    'signer-changed',
  ])
  assert.doesNotMatch(JSON.stringify(report), /hidden-filter-value/)
})

test('review follows an input slot to a different repository while preserving shared identities', async (t) => {
  const { catalog, root, updates } = await setup(t)
  const project = copy(catalog, root.nodes.source.use, '1.2.0')
  project.nodes.other = structuredClone(project.nodes.repo)
  project.nodes.desk.bindings.head = 'other.head'
  updates.source = add(catalog, project)
  const report = reviewUpdate(catalog, { root, updates })
  assert.deepEqual(report.bindings, [
    { id: 'source/desk/tracker', slot: 'head', before: 'source/repo.head', after: 'source/other.head' },
  ])
  assert.ok(report.warnings.includes('route-changed'))
  assert.deepEqual(report.workflows, [])
  const ref = 'forge/git@1.0.0'
  const { signer, sha256 } = catalog.packages.get(ref)
  assert.deepEqual(
    report.retained.filter((r) => r.ref === ref),
    [{ ref, kind: 'Component', signer, sha256 }],
  )
})

test('warn about a different signer even when both keys and both versions were in use', async (t) => {
  const { catalog, root, updates } = await setup(t)
  root.nodes.older = structuredClone(root.nodes.source)
  root.nodes.newer = { ...structuredClone(root.nodes.source), use: updates.source }
  catalog.packages.get(updates.source).signer = 'b'.repeat(64)
  const report = reviewUpdate(catalog, { root, updates })
  assert.deepEqual(report.releases, [])
  assert.ok(report.warnings.includes('signer-changed'))
})

test('track input origins through renamed fields and keep literal values out of the report', async (t) => {
  const { catalog, root } = await setup(t)
  const field = { type: 'string', minLength: 1, maxLength: 48 }
  root.inputs = {
    type: 'object',
    properties: { first: field, second: field },
    additionalProperties: false,
  }
  const nested = copy(catalog, root.nodes.source.use, '2.0.0')
  nested.nodes.repo = { use: 'forge/git@1.0.0', inputs: { project: { $input: 'project' } } }
  const layer = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'other/desk',
    title: 'Desk',
    version: '1.0.0',
    inputs: root.inputs,
    nodes: { inner: { use: add(catalog, nested), inputs: { project: { $input: 'first' } } } },
    provides: root.provides,
    exports: { queue: 'inner.queue', channel: 'inner.channel' },
  }
  root.nodes.source = {
    use: add(catalog, layer),
    inputs: { first: { $input: 'first' }, second: { $input: 'second' } },
  }
  const newer = copy(catalog, root.nodes.source.use, '1.0.1')
  newer.nodes.inner.inputs.project = { $input: 'second' }
  const updates = { source: add(catalog, newer) }
  for (const param of [{ $input: 'second' }, 'sensitive-demo-value']) {
    root.nodes.source.inputs.second = param
    const report = reviewUpdate(catalog, { root, updates })
    assert.deepEqual(
      report.resources.map((r) => [r.id, r.fields]),
      [['source/inner/repo', ['inputs']]],
    )
    assert.doesNotMatch(JSON.stringify(report), /sensitive-demo-value|first|second/)
  }
})

test('select two instances together and surface an unselected range changing across catalogs', async (t) => {
  const { catalog: prior, root, updates } = await setup(t)
  root.nodes.extra = structuredClone(root.nodes.source)
  root.nodes.reader = { use: 'forge/git@^1.0.0' }
  updates.extra = updates.source
  const catalog = structuredClone(prior)
  const reader = copy(catalog, 'forge/git@1.0.0', '1.1.0')
  reader.provider = 'vendor/other'
  reader.inputs.properties.project.default = 'new-default'
  add(catalog, reader)
  const report = reviewUpdate(catalog, { root, updates }, prior)
  assert.deepEqual(
    report.changes.map((c) => c.node),
    ['extra', 'source'],
  )
  assert.equal(report.workflows.length, 2)
  assert.ok(report.warnings.includes('indirect-change'))
  assert.ok(report.warnings.includes('provider-changed'))
  assert.deepEqual(report.resources[0].fields, ['release', 'provider', 'inputs'])
  assert.equal(report.resources[0].id, 'reader')
  const both = { ...updates, reader: 'forge/git@1.1.0' }
  assert.throws(() => reviewUpdate(catalog, { root, updates: both }, prior), /exact/)
  root.nodes.reader.use = 'forge/git@1.0.0'
  const deliberate = reviewUpdate(catalog, { root, updates: both }, prior)
  assert.equal(deliberate.changes.length, 3)
  assert.ok(!deliberate.warnings.includes('indirect-change'))
  assert.doesNotMatch(JSON.stringify(deliberate), /new-default/)
})

test('a pinned handoff preserves sibling requests even below a shared blueprint', async (t) => {
  const { catalog: prior, root, updates } = await setup(t)
  const range = 'forge/git@^1.0.0'
  const sibling = copy(prior, root.nodes.source.use, '1.2.0')
  sibling.nodes.repo.use = range
  root.nodes.unchanged = { ...structuredClone(root.nodes.source), use: add(prior, sibling) }
  root.nodes.source.inputs.project = 'private-marker'
  root.metadata = { 'owner.note': 'private-note' }
  const original = structuredClone(root)
  const catalog = structuredClone(prior)
  const git = add(catalog, copy(catalog, 'forge/git@1.0.0', '1.1.0'))
  const normal = reviewUpdate(catalog, { root, updates }, prior)
  assert.ok(normal.warnings.includes('indirect-change'))
  assert.equal(normal.pinned, undefined)
  const { review, ...result } = reviewUpdate(catalog, { root, updates, pin: true }, prior)
  const manifest = stagedUpdate(root, result)
  assert.deepEqual(root, original)
  assert.deepEqual(result.warnings, ['approval-removed', 'automatic-action'])
  assert.equal(result.pinned.dependencies.selections[range].version, '1.0.0')
  assert.equal(result.pinned.dependencies.selections['forge/git@1.0.0'].version, '1.0.0')
  assert.equal(manifest.nodes.unchanged.use, root.nodes.unchanged.use)
  assert.equal(manifest.metadata['owner.note'], 'private-note')
  assert.equal(result.pinned.sha256, sha(pretty(manifest)))
  assert.equal(review, digest([root, manifest, result]))
  assert.notEqual(review, normal.review)
  assert.doesNotMatch(JSON.stringify(result), /private-marker|private-note/)
  const design = designBlueprint(catalog, { root: manifest })
  assert.equal(design.review, result.pinned.sha256)
  assert.deepEqual(design.manifest, manifest)
  assert.ok(!updateGraph(catalog, manifest).refs.has(git))
  assert.throws(() => stagedUpdate({ ...root, title: 'changed' }, result), /changed/)
  assert.throws(() => stagedUpdate(manifest, result), /selection/)
  // The target may not replace an unavailable release in an unchanged branch.
  const other = copy(catalog, updates.source, '1.3.0')
  other.nodes.repo.use = range
  const incompatible = designBlueprint(catalog, { root: other }).manifest
  assert.equal(incompatible.metadata['orgkit.dependencies'].selections[range].version, '1.1.0')
  const conflicting = { source: add(catalog, incompatible) }
  assert.throws(
    () => reviewUpdate(catalog, { root, updates: conflicting, pin: true }, prior),
    /Candidate design/,
  )
})

test('a pinned local root without exports can undergo a second review but edited pins fail', async (t) => {
  const { catalog, root } = await setup(t)
  const from = 'forge/git@1.0.0'
  const second = add(catalog, copy(catalog, from, '1.1.0'))
  const third = add(catalog, copy(catalog, from, '1.2.0'))
  root.nodes = { reader: { use: from }, fixed: { use: from } }
  delete root.provides
  delete root.exports
  const v2 = reviewUpdate(catalog, { root, updates: { reader: second }, pin: true })
  const staged = stagedUpdate(root, v2)
  const updates = { reader: third }
  assert.throws(() => reviewUpdate(catalog, { root: staged, updates }), /without release pins/)
  const v3 = reviewUpdate(catalog, { root: staged, updates, pin: true })
  const newer = stagedUpdate(staged, v3)
  assert.equal(newer.nodes.reader.use, third)
  assert.equal(newer.nodes.fixed.use, from)
  assert.equal(v3.pinned.dependencies.selections[second], undefined)
  assert.ok(v3.pinned.dependencies.selections[third])
  assert.deepEqual(updateGraph(catalog, newer).selections[third], {
    version: '1.2.0',
    sha256: catalog.packages.get(third).sha256,
  })
  for (const change of [
    (pins) => delete pins[second],
    (pins) => (pins[second].signer = 'f'.repeat(64)),
    (pins) => (pins[from].sha256 = 'e'.repeat(64)),
    (pins) => (pins[third] = pins[from]),
  ]) {
    const invalid = structuredClone(staged)
    change(invalid.metadata['orgkit.dependencies'].selections)
    assert.throws(() => reviewUpdate(catalog, { root: invalid, updates, pin: true }), /Current design/)
  }
  for (const pin of [false, null, 0, 'true', {}])
    assert.throws(() => reviewUpdate(catalog, { root, updates, pin }), /nonempty selection/)
})

test('a pinned update never substitutes a newer release for a missing retained range', async (t) => {
  const { catalog: prior, root } = await setup(t)
  const old = 'forge/git@1.0.0'
  root.nodes = { source: { use: old }, reader: { use: 'forge/git@~1.0.0' } }
  root.provides = {}
  root.exports = {}
  const catalog = structuredClone(prior)
  const next = add(catalog, copy(prior, old, '1.0.1'))
  catalog.packages.delete(old)
  const updates = { source: next }
  assert.ok(reviewUpdate(catalog, { root, updates }, prior).warnings.includes('indirect-change'))
  assert.throws(() => reviewUpdate(catalog, { root, updates, pin: true }, prior), /Candidate design/)
})

test('a different identity for the same selected release fails and a changed dependency invalidates a review', async (t) => {
  const { catalog, root, updates } = await setup(t)
  const before = reviewUpdate(catalog, { root, updates })
  const changed = structuredClone(catalog)
  const next = changed.packages.get(updates.source)
  next.manifest.description = 'Another description'
  next.sha256 = sha(pretty(next.manifest))
  assert.notEqual(before.review, reviewUpdate(changed, { root, updates }, catalog).review)
  const fork = structuredClone(catalog)
  fork.packages.get('forge/queue@1.0.0').signer = 'e'.repeat(64)
  // Tampered selections in a pinned child cannot be resolved.
  assert.throws(() => reviewUpdate(fork, { root, updates }, catalog), /Candidate design/)
  const candidate = copy(catalog, 'forge/git@1.0.0', '1.0.1')
  const newer = add(catalog, candidate)
  const minimal = { ...root, nodes: { repo: { use: 'forge/git@1.0.0' } }, provides: {}, exports: {} }
  const request = { root: minimal, updates: { repo: newer } }
  const altered = structuredClone(catalog)
  const capability = altered.packages.get('forge/revision@1.0.0')
  capability.sha256 = digest('other')
  assert.throws(() => reviewUpdate(altered, request, catalog), /identity conflict/)
  // A drift common to both views still invalidates an earlier digest.
  assert.notEqual(reviewUpdate(catalog, request).review, reviewUpdate(altered, request).review)
})

test('reject unrelated, empty, ambiguous, downgraded or incompatible updates without disclosing inputs', async (t) => {
  const { catalog, root, updates } = await setup(t)
  for (const invalid of [
    null,
    {},
    [],
    { other: updates.source },
    { source: root.nodes.source.use },
    { source: 'studio/portfolio@^2.0.0' },
    { source: 'forge/other@2.0.0' },
    { source: 'studio/portfolio@2.0.0' },
    { source: 'studio/portfolio@0.9.9' },
    { source: [updates.source] },
  ])
    assert.throws(() => reviewUpdate(catalog, { root, updates: invalid }))
  for (const extra of [{ approve: 'yes' }, { inputs: {} }, { policy: 'path' }, { save: 'somewhere' }])
    assert.throws(() => reviewUpdate(catalog, { root, updates, ...extra }))
  for (const field of [{ moves: { source: 'old' } }, { metadata: { 'orgkit.dependencies': {} } }])
    assert.throws(() => reviewUpdate(catalog, { root: { ...root, ...field }, updates }))
  const changed = copy(catalog, updates.source, '1.3.0')
  delete changed.provides.queue
  delete changed.exports.queue
  assert.throws(
    () => reviewUpdate(catalog, { root, updates: { source: add(catalog, changed) } }),
    /Candidate design/,
  )
  root.nodes.source.inputs.project = 'private-value'.repeat(20)
  assert.throws(
    () => reviewUpdate(catalog, { root, updates }),
    (e) => /Current design/.test(e.message) && !e.message.includes('private-value'),
  )
  const component = await read('examples/projects/catalog/git.json')
  assert.throws(() => reviewUpdate(catalog, { root: component, updates }))
})
