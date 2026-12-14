// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { blueprintClosure, makeDraft } from '../core/closure.js'
import { pretty, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { reviewUpdate, stagedUpdate } from '../core/update.js'
import {
  buildEditions,
  editionDraft,
  editionTemplates,
} from '../examples/project-directory/editions.mjs'
import { reusableTemplates } from '../examples/projects/templates.mjs'
import { scratch } from './support.js'

const variant = { layout: 'engineering', source: 'gitea-ci', channel: 'matrix' }
const label = 'engineering-gitea-ci-matrix'
const deskName = 'forge/desk-gitea-issues-matrix'
const sample = resolve('examples/project-directory/sample/policy.json')
const run = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['examples/project-directory/editions.mjs', ...args], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: 'pipe',
    }),
  )

test('checked desk and project add aliases without changing the existing definitions or routes', async () => {
  const initial = await reusableTemplates(variant)
  assert.equal(pretty(await editionTemplates(variant, 0)), pretty(initial))
  for (const stage of [1, 2]) {
    const expected = structuredClone(initial)
    const { desk, root } = expected
    root.version = desk.version = stage === 1 ? '1.2.0' : '1.3.0'
    root.nodes.desk.use = deskName + '@' + desk.version
    desk.provides.tickets = root.provides.tickets = 'forge/queue@1.0.0'
    desk.exports.tickets = 'tracker.queue'
    root.exports.tickets = 'desk.tickets'
    if (stage === 2) {
      desk.provides.notices = root.provides.notices = 'forge/channel@1.0.0'
      desk.exports.notices = 'team.channel'
      root.exports.notices = 'desk.notices'
    }
    assert.deepEqual(await editionTemplates(variant, stage), expected)
  }
  for (const stage of [-1, 3, 0.5, '1', null])
    await assert.rejects(editionTemplates(variant, stage), /Choose edition/)
  for (const change of [{ layout: 'project' }, { channel: 'channel-log' }, { source: 'gitea' }])
    await assert.rejects(editionTemplates({ ...variant, ...change }, 0), /Expected the engineering/)
})

test('three offline editions keep the same eight leaves and signer identities through two upgrades', async (t) => {
  const directory = resolve(await scratch(t), 'demo editions')
  const { policy, sha256 } = run(directory)
  assert.equal(policy, resolve(directory, 'policy.json'))
  assert.equal(sha(await readFile(policy)), sha256)
  await assert.rejects(buildEditions(directory), { code: 'EEXIST' })
  const catalog = await openCatalog(policy)
  const original = await openCatalog(sample)
  const { sources, providers } = catalog.policy
  assert.deepEqual(providers, {})
  assert.equal(catalog.packages.size, 20)
  assert.equal(new Set(Object.values(sources).map((s) => s.fingerprint)).size, 3)
  assert.deepEqual((await readdir(directory)).sort(), [
    'departments',
    'departments.pub',
    'forge',
    'forge.pub',
    'organisations',
    'organisations.pub',
    'policy.json',
  ])
  const leaves = []
  for (const [id, entry] of catalog.packages) {
    const ns = id.split('/')[0]
    assert.equal(entry.signer, sources[ns].fingerprint)
    assert.equal(entry.sha256, sources[ns].snapshot[id])
    if (entry.manifest.kind !== 'Blueprint') {
      assert.equal(entry.sha256, original.packages.get(id).sha256)
      leaves.push(id)
    }
  }
  assert.equal(leaves.length, 8)
  for (const [ns, source] of Object.entries(sources)) {
    const files = await readdir(resolve(directory, ns))
    assert.deepEqual(
      files.sort(),
      ['index.json', ...Object.values(source.snapshot).map((h) => h + '.json')].sort(),
    )
  }
  let recipient
  for (const stage of [0, 1, 2]) {
    const org = 'organisations/' + label + '@1.' + stage + '.0'
    const department = 'departments/' + label + '@1.' + stage + '.0'
    const project = 'forge/' + label + '@1.' + (stage + 1) + '.0'
    const desk = deskName + '@1.' + (stage + 1) + '.0'
    assert.deepEqual(
      blueprintClosure(catalog, org),
      new Set([...leaves, desk, project, department, org]),
    )
    for (const [parent, child] of [
      [org, department],
      [department, project],
    ]) {
      const { manifest } = catalog.packages.get(parent)
      assert.deepEqual(manifest.nodes.imported, {
        use: child,
        inputs: { project: { $input: 'project' } },
      })
      assert.deepEqual(manifest.provides, catalog.packages.get(child).manifest.provides)
      for (const port of Object.keys(manifest.provides))
        assert.equal(manifest.exports[port], 'imported.' + port)
    }
    if (!recipient) {
      recipient = makeDraft(catalog, org, 'agency/rollout@1.0.0').manifest
      continue
    }
    const update = reviewUpdate(catalog, { root: recipient, updates: { imported: org }, pin: true })
    assert.deepEqual(update.before, { resources: 4, workflows: 2 })
    assert.deepEqual(update.after, update.before)
    assert.deepEqual(update.retained.map((r) => r.ref).sort(), leaves.sort())
    assert.deepEqual(update.resources, [])
    assert.deepEqual(update.workflows, [])
    assert.equal(update.executed, false)
    recipient = stagedUpdate(recipient, update)
    assert.equal(sha(pretty(recipient)), update.pinned.sha256)
  }
})

test('separate publishers can draft each original release from just its signed prerequisites', async (t) => {
  const base = await scratch(t)
  const original = await openCatalog(sample)
  const policy = resolve(base, 'author.json')
  const doc = structuredClone(original.policy)
  for (const source of Object.values(doc.sources)) {
    source.location = resolve(dirname(sample), source.location)
    source.publicKey = resolve(dirname(sample), source.publicKey)
    source.snapshot = {}
  }
  const org = 'organisations/' + label + '@1.0.0'
  const add = (id) => {
    doc.sources[id.split('/')[0]].snapshot[id] = original.packages.get(id).sha256
  }
  for (const [layer, id] of [
    ['desk', deskName + '@1.1.0'],
    ['project', 'forge/' + label + '@1.1.0'],
    ['departments', 'departments/' + label + '@1.0.0'],
    ['organisations', org],
  ]) {
    if (layer === 'desk') {
      for (const name of ['revision', 'queue', 'channel', 'gitea-issues', 'matrix'])
        add('forge/' + name + '@1.0.0')
    } else if (layer === 'project') {
      for (const dependency of blueprintClosure(original, id))
        if (original.packages.get(dependency).manifest.kind !== 'Blueprint') add(dependency)
    }
    const sources = Object.fromEntries(
      Object.entries(doc.sources).filter(([, s]) => Object.keys(s.snapshot).length),
    )
    await write(policy, { sources, providers: {} })
    const upstream = await openCatalog(policy)
    const draft = await editionDraft(upstream, 0, layer)
    assert.equal(draft.published, false)
    assert.equal(draft.review, original.packages.get(id).sha256)
    if (layer === 'desk') {
      assert.equal(draft.parentPorts.head.ref, 'forge/revision@1.0.0')
      await assert.rejects(editionDraft(upstream, 0, 'project'), /prerequisite/)
    } else {
      assert.equal(draft.resources.length, 4)
      assert.equal(draft.workflows.length, 2)
      assert(draft.workflows.every((w) => w.approval === true))
    }
    if (layer === 'organisations') {
      const target = resolve(base, 'review.json')
      const args = ['draft', layer, '0', policy, target]
      assert.deepEqual(run(...args), { ref: id, review: draft.review, published: false })
      assert.throws(() => run(...args), /EEXIST/)
      assert.equal(sha(await readFile(target)), draft.review)
    }
    add(id)
  }
  await assert.rejects(editionDraft(original, 0, 'desk'), /already published/)
  await assert.rejects(editionDraft(original, 0, 'unknown'), /Choose desk/)
})

test('a signed project that bypasses review cannot become an edition prerequisite', async (t) => {
  const base = await scratch(t)
  const { privateKey } = await keygen(resolve(base, 'forge'))
  const folder = resolve(base, 'forge')
  const policy = resolve(base, 'policy.json')
  await write(policy, {
    sources: { forge: { location: 'forge', publicKey: 'forge.pub' } },
    providers: {},
  })
  const original = await openCatalog(sample)
  for (const id of blueprintClosure(original, 'organisations/' + label + '@1.0.0')) {
    const { manifest } = original.packages.get(id)
    if (manifest.kind !== 'Blueprint') await publish(manifest, folder, privateKey)
  }
  const desk = await editionDraft(await openCatalog(policy), 1, 'desk')
  await publish(desk.manifest, folder, privateKey)
  const project = await editionDraft(await openCatalog(policy), 1, 'project')
  const nextDesk = await editionDraft(await openCatalog(policy), 2, 'desk')
  await publish(nextDesk.manifest, folder, privateKey)
  const alternate = await editionDraft(await openCatalog(policy), 2, 'project')
  const rule = alternate.manifest.workflows.review
  alternate.manifest.workflows.review = Object.fromEntries(Object.entries(rule).reverse())
  assert.deepEqual(rule, alternate.manifest.workflows.review)
  assert.notEqual(JSON.stringify(rule), JSON.stringify(alternate.manifest.workflows.review))
  await publish(alternate.manifest, folder, privateKey)
  await assert.rejects(
    editionDraft(await openCatalog(policy), 2, 'departments'),
    /unexpected edition prerequisite forge/,
  )
  project.manifest.workflows.notify.approval = false
  await publish(project.manifest, folder, privateKey)
  const received = await openCatalog(policy)
  await assert.rejects(
    editionDraft(received, 1, 'departments'),
    /unexpected edition prerequisite forge\/engineering/,
  )
})
