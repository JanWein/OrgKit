// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { designBlueprint, updateGraph } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { pretty, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { designs } from '../examples/projects/portfolio-design.mjs'
import { portfolioRelease } from '../examples/projects/portfolio-release.mjs'
import { scratch } from './support.js'

const teams = [{ id: 'alpha', project: 'Alpha' }]
const desk = 'forge/live-desk@1.0.0'
const revision = 'forge/revision@1.0.0'
const queue = 'forge/queue@1.0.0'
const channel = 'forge/channel@1.0.0'
const part = (catalog, root) => designBlueprint(catalog, { root, part: true })
const pins = (manifest) => manifest.metadata['orgkit.dependencies'].selections

// Use the portfolio's real contracts and components with an ephemeral local
// signing key. Authoring starts with no provider grants or adapter files.
async function setup(t) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const keys = await keygen(file('forge'))
  const policy = file('policy.json')
  const sources = { forge: { location: 'registry', publicKey: 'forge.pub' } }
  await write(policy, { sources, providers: {} })
  const sign = (manifest) => publish(manifest, file('registry'), keys.privateKey)
  const drafts = designs(teams)
  for (const draft of drafts) if (draft.kind !== 'Blueprint') await sign(draft)
  const root = drafts.find((draft) => draft.name === 'forge/live-desk')
  return { base, file, sign, root, policy, catalog: await openCatalog(policy) }
}

test('part design reproduces the signed live desk and its four original pins byte for byte', async (t) => {
  const base = await scratch(t)
  await portfolioRelease(base, teams)
  const catalog = await openCatalog(resolve(base, 'policy.json'))
  const signed = catalog.packages.get(desk)
  // Recreate the author's catalog at the point just before signing the desk.
  for (const [ref, record] of catalog.packages)
    if (record.manifest.kind === 'Blueprint') catalog.packages.delete(ref)
  const root = designs(teams).find((draft) => draft.name === 'forge/live-desk')
  const result = part(catalog, root)
  assert.equal(result.scope, 'design')
  assert.equal(result.published, false)
  assert.equal(result.dependencies, 4)
  assert.deepEqual(Object.keys(pins(result.manifest)), [
    queue,
    channel,
    'forge/gitea-issues@1.0.0',
    'forge/matrix@1.0.0',
  ])
  assert.equal(pretty(result.manifest), pretty(signed.manifest))
  assert.equal(result.review, signed.sha256)
  const { sha256, signer } = catalog.packages.get(revision)
  assert.deepEqual(result.parentPorts, { head: { request: revision, ref: revision, sha256, signer } })
  assert.deepEqual(result.resources.find((r) => r.id === 'tracker').bindings.head, {
    id: '$parent',
    port: 'head',
    contract: revision,
  })
  assert.deepEqual(result.resources.find((r) => r.id === 'team').bindings.queue, {
    id: 'tracker',
    port: 'queue',
    contract: queue,
  })
  assert.equal(result.checklist, undefined)
  assert.equal(result.manifest.parentPorts, undefined)
  assert.throws(() => designBlueprint(catalog, { root }), /binding head/)
  assert.throws(() => updateGraph(catalog, result.manifest), /binding head/)
  await assert.rejects(compose(catalog, result.manifest), /missing binding head/)
})

test('preview resolution follows approved compatible versions without adding a parent dependency', async (t) => {
  const { root, catalog, sign, policy } = await setup(t)
  const request = 'forge/revision@^1.0.0'
  root.requires.head = request
  const tracker = catalog.packages.get(root.nodes.tracker.use).manifest
  await sign({ ...tracker, version: '1.1.0', requires: { head: request } })
  root.nodes.tracker.use = tracker.name + '@1.1.0'
  const first = part(await openCatalog(policy), root)
  assert.equal(first.parentPorts.head.ref, revision)
  const capability = catalog.packages.get(revision).manifest
  for (const version of ['1.2.0', '2.0.0', '1.10.0']) await sign({ ...capability, version })
  const updated = await openCatalog(policy)
  const latest = part(updated, root)
  const ref = 'forge/revision@1.10.0'
  const { sha256, signer } = updated.packages.get(ref)
  assert.deepEqual(latest.parentPorts.head, { request, ref, sha256, signer })
  assert.equal(latest.resources.find((r) => r.id === 'tracker').bindings.head.contract, ref)
  assert.equal(latest.review, first.review)
  assert.deepEqual(latest.manifest, first.manifest)
  assert(!Object.keys(pins(latest.manifest)).some((key) => key.startsWith('forge/revision@')))

  // Independently provided outputs still need their own pins.
  const local = part(updated, {
    ...root,
    nodes: { ...root.nodes, local: { use: 'forge/gitea@1.0.0' } },
  })
  assert.equal(local.parentPorts.head.ref, ref)
  assert.equal(pins(local.manifest)[revision].sha256, catalog.packages.get(revision).sha256)
  assert(!Object.hasOwn(pins(local.manifest), request))

  // The concrete Git component supplies version 1.0.0, even though the
  // designer saw 1.10.0 as the latest compatible contract.
  await sign(latest.manifest)
  const parent = {
    ...root,
    name: 'team/workspace',
    requires: {},
    nodes: { git: { use: 'forge/gitea@1.0.0' }, desk: { use: desk, bindings: { head: 'git.head' } } },
    provides: { queue },
    exports: { queue: 'desk.queue' },
  }
  const joined = designBlueprint(await openCatalog(policy), { root: parent })
  assert.equal(joined.resources.find((r) => r.id === 'desk/tracker').bindings.head.contract, revision)

  // Approve only the older catalog snapshot. The newer release is still on
  // disk but must not be suggested as a parent binding.
  const limited = await read(policy)
  limited.sources.forge.snapshot = Object.fromEntries(
    [...updated.packages].filter(([key]) => key !== ref).map(([key, record]) => [key, record.sha256]),
  )
  await write(policy, limited)
  const restricted = part(await openCatalog(policy), { ...latest.manifest, name: 'team/restricted' })
  assert.equal(restricted.parentPorts.head.ref, 'forge/revision@1.2.0')
})

test('a signed nested part forwards a renamed slot and composes only with its actual parent binding', async (t) => {
  const { catalog, policy, sign, root, file } = await setup(t)
  await sign(part(catalog, root).manifest)
  const layer = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    version: '1.0.0',
    title: 'Review',
    name: 'forge/review',
    requires: { source: revision },
    nodes: { desk: { use: desk, bindings: { head: '$parent.source' } } },
    provides: { queue },
    exports: { queue: 'desk.queue' },
  }
  const nested = part(await openCatalog(policy), layer)
  assert.deepEqual(nested.resources.find((r) => r.id === 'desk/tracker').bindings.head, {
    id: '$parent',
    port: 'source',
    contract: revision,
  })
  assert(!Object.hasOwn(pins(nested.manifest), revision))
  await sign(nested.manifest)
  const parent = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    version: '1.0.0',
    title: 'Project',
    name: 'team/project',
    nodes: {
      git: { use: 'forge/gitea@1.0.0' },
      review: { use: 'forge/review@1.0.0', bindings: { source: 'git.head' } },
    },
    provides: { queue },
    exports: { queue: 'review.queue' },
  }
  const bundled = await openCatalog(policy)
  const ready = designBlueprint(bundled, { root: parent })
  assert.equal(ready.parentPorts, undefined)
  assert.equal(pins(ready.manifest)[revision].version, '1.0.0')
  await assert.rejects(compose(bundled, ready.manifest), /Provider denied/)
  const code = 'throw Error("composition must never run the adapter")'
  await writeFile(file('unused.mjs'), code)
  for (const name of ['forge/gitea', 'forge/gitea-issues', 'forge/matrix'])
    bundled.policy.providers[name] = {
      runner: 'node',
      file: 'unused.mjs',
      sha256: sha(code),
      packages: [name],
      flows: [revision, queue],
    }
  const plan = await compose(bundled, ready.manifest)
  assert.equal(plan.blueprintSha256, ready.review)
  const tracker = plan.steps.find((step) => step.id === 'review/desk/tracker')
  assert.deepEqual(tracker.bindings.head, { id: 'git', port: 'head', contract: revision })
  assert.deepEqual(plan.outputs.queue, { id: tracker.id, port: 'queue', contract: queue })
  await assert.rejects(compose(bundled, nested.manifest), /missing binding source/)
  delete parent.nodes.review.bindings
  assert.throws(() => designBlueprint(bundled, { root: parent }), /binding source/)
})

test('open slots cannot bypass graph checks, release pins or the boundary with evidence planning', async (t) => {
  const { catalog, root } = await setup(t)
  for (const invalid of [
    { part: 'yes' },
    { part: true, includeChecks: true },
    { part: true, harnessOffset: 0 },
    { part: true, includeChecks: true, harnessOffset: 0 },
  ])
    assert.throws(() => designBlueprint(catalog, { root, ...invalid }))
  const standalone = {
    ...root,
    nodes: { git: { use: 'forge/gitea@1.0.0' } },
    provides: { head: revision },
    exports: { head: 'git.head' },
  }
  delete standalone.requires
  assert.doesNotThrow(() => designBlueprint(catalog, { root: standalone }))
  assert.throws(() => part(catalog, standalone))
  assert.throws(() => part(catalog, { ...standalone, requires: {} }))
  const invalid = (change, message) => {
    const draft = structuredClone(root)
    change(draft)
    assert.throws(() => part(catalog, draft), message)
  }
  invalid((r) => (r.requires.head = 'forge/missing@1.0.0'), /compatible release/)
  invalid((r) => (r.requires.head = 'forge/gitea@1.0.0'), /Capability/)
  invalid((r) => (r.requires.head = channel), /incompatible binding/)
  invalid((r) => (r.nodes.tracker.bindings.head = '$parent.unknown'), /unknown port/)
  invalid((r) => (r.nodes.tracker.bindings.head = 'team.channel'), /cycle/)
  const { manifest } = part(catalog, root)
  const extra = structuredClone(manifest)
  const { signer, sha256 } = catalog.packages.get(revision)
  pins(extra)[revision] = { version: '1.0.0', signer, sha256 }
  assert.throws(() => part(catalog, extra), /Unused blueprint dependency pin/)
  for (const field of ['sha256', 'signer']) {
    const changed = structuredClone(manifest)
    pins(changed)[queue][field] = '0'.repeat(64)
    assert.throws(() => part(catalog, changed), /reviewed version, digest or signer/)
  }
})

test('design --part saves only the reviewed manifest and accepts no execution options', async (t) => {
  const { base, file, root, catalog, policy } = await setup(t)
  const cli = resolve('bin/orgkit.js')
  const input = file('desk.json')
  const saved = file('reviewed.json')
  await write(input, root)
  const run = (...args) =>
    promisify(execFile)(process.execPath, [cli, ...args], { cwd: base, windowsHide: true })
  const args = ['design', input, '--part', '--policy', policy, '--save', saved]
  await assert.rejects(run('design', input, '--policy', policy, '--save', saved), /binding head/)
  await assert.rejects(run('design', input, '--part'), /Use design/)
  await assert.rejects(run(...args, '--input', 'values.json'), /Use design/)
  await assert.rejects(run(...args, '--part'), /Use design/)
  await assert.rejects(run('catalog', '--part'), /Use --part/)
  await writeFile(input, '{"\\u006eame":"ambiguous",' + JSON.stringify(root).slice(1))
  await assert.rejects(run(...args), /Duplicate key in blueprint part/)
  await write(input, root)
  await assert.rejects(access(saved), { code: 'ENOENT' })
  const result = JSON.parse((await run(...args)).stdout)
  assert.deepEqual(result, part(catalog, root))
  const bytes = await readFile(saved)
  assert.equal(bytes.toString(), pretty(result.manifest))
  assert.equal(sha(bytes), result.review)
  await assert.rejects(run(...args), /EEXIST|already exists/i)
  assert.deepEqual(await readFile(saved), bytes)
})
