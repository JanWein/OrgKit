// SPDX-License-Identifier: MIT
// Each author receives data and public keys only. Executable packages remain
// in the operator catalog and are never selected for blueprint transfers.
import assert from 'node:assert/strict'
import { createPublicKey } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { cli } from './checks.mjs'
import { file, read, sha } from './json.mjs'

const ref = ({ name, version }) => name + '@' + version
const git = 'forge/git@1.0.0'
const desk = 'partner/desk@1.0.0'
const exclusive = { flag: 'wx', mode: 0o600 }
const save = async (path, data) => {
  await writeFile(path, JSON.stringify(data), exclusive)
  return path
}

async function localPolicy(path) {
  const { sources, providers } = await read(path)
  assert.deepEqual(providers, {})
  for (const source of Object.values(sources)) {
    assert.ok(!source.tokenEnv && !source.location.includes('://'))
    source.location = resolve(dirname(path), source.location)
    source.publicKey = resolve(dirname(path), source.publicKey)
  }
  return { sources, providers }
}

// Extend a private copy of the signed subset. Do not write to the original
// registry or copy arbitrary neighboring files into the published tree.
async function partnerRegistry(source, location) {
  const { packages } = await read(join(source.location, 'index.json'))
  const selected = packages.filter((e) =>
    ['partner/channel@1.0.0', 'partner/driver@1.0.0'].includes(ref(e)),
  )
  assert.equal(selected.length, 2)
  await mkdir(location, { mode: 0o700 })
  const snapshot = {}
  for (const entry of selected) {
    assert.match(entry.sha256, /^[0-9a-f]{64}$/)
    assert.equal(entry.sha256, source.snapshot[ref(entry)])
    const name = entry.sha256 + '.json'
    const data = await file(join(source.location, name))
    assert.equal(sha(data), entry.sha256)
    await writeFile(join(location, name), data, exclusive)
    snapshot[ref(entry)] = entry.sha256
  }
  await save(join(location, 'index.json'), { apiVersion: 'orgkit/v1', packages: selected })
  source.snapshot = snapshot
  source.location = location
}

function parent(name, node, child) {
  return {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: name + '/engineering',
    title: 'Engineering',
    version: '1.0.0',
    nodes: { [node]: { use: ref(child) } },
    provides: child.provides,
    exports: Object.fromEntries(['head', 'queue', 'channel'].map((port) => [port, node + '.' + port])),
  }
}

function checkReleases(report, expected, signers) {
  assert.deepEqual(report.adapters, [])
  assert.equal(report.providerGrantsAdded, 0)
  assert.deepEqual(
    report.releases.map((r) => r.ref),
    [...expected.keys()].sort(),
  )
  assert.equal(new Set(report.releases.map((r) => r.signer)).size, signers)
  for (const { ref, kind, sha256, signer } of report.releases) {
    assert.notEqual(kind, 'Adapter')
    assert.deepEqual({ sha256, signer }, expected.get(ref))
  }
}

export async function channelLayers({ root, catalog, key }) {
  assert.ok([root, catalog, key].every(isAbsolute))
  const dir = join(root, 'layers')
  await mkdir(dir, { mode: 0o700 })
  const path = (name) => join(dir, name)
  const {
    sources: { forge, partner },
  } = await localPolicy(catalog)
  const sources = { forge, partner }
  const original = cli('catalog', '--policy', catalog)
  const expected = new Map()
  function include(id) {
    const { signer, sha256 } = original.find((r) => ref(r.manifest) === id)
    const source = sources[id.split('/')[0]]
    assert.equal(signer, source.fingerprint)
    assert.equal(sha256, source.snapshot[id])
    expected.set(id, { signer, sha256 })
  }
  for (const name of ['revision', 'queue', 'channel', 'tickets']) include('forge/' + name + '@1.0.0')
  include('partner/channel@1.0.0')
  await partnerRegistry(partner, path('partner'))

  const team = await read(new URL('./desk.json', import.meta.url))
  team.name = 'partner/desk'
  team.nodes.tracker.use = 'forge/tickets@1.0.0'
  team.nodes.team.use = 'partner/channel@1.0.0'
  assert.equal(ref(team), desk)
  const project = await read(new URL('./project.json', import.meta.url))
  project.nodes.desk.use = desk
  assert.equal(ref(project), 'workspace/engineering@1.0.0')
  assert.equal(project.nodes.repo.inputs.project, 'engineering')
  const division = parent('division', 'project', project)
  const company = parent('company', 'division', division)
  const counts = []
  let policy = catalog
  let blueprint
  let teamDigest
  for (const input of [team, project, division, company]) {
    const id = ref(input)
    const issuer = input.name.split('/')[0]
    const part = input === team ? ['--part'] : []
    let draft = await save(path(issuer + '-draft.json'), input)
    if (input === project) {
      // Start with the received desk. The project author adds only the
      // approved Git reader to the six imported entries.
      include(git)
      const binding = await localPolicy(policy)
      binding.sources.forge.location = forge.location
      binding.sources.forge.snapshot[git] = expected.get(git).sha256
      const args = [
        'bind-part',
        path('partner.transfer.json'),
        draft,
        path('bound'),
        '--policy',
        await save(path('project-input.json'), binding),
        '--sha256',
        teamDigest,
        '--include',
        git,
      ]
      const review = cli(...args)
      assert.equal(review.part, desk)
      assert.equal(review.parent, id)
      assert.deepEqual(review.bindings, [
        { id: 'desk', port: 'head', source: 'repo.head', contract: 'forge/revision@1.0.0' },
      ])
      assert.equal(review.resources, 3)
      assert.equal(review.approvals, 2)
      assert.equal(review.providerGrantsAdded, 0)
      assert.equal(review.executed, false)
      const bound = cli(...args, '--review', review.review)
      policy = bound.output
      draft = bound.draft
      assert.equal(sha(await file(draft)), review.draftSha256)
    }

    const prepared = path(issuer + '-release.json')
    const plan = cli('design', draft, ...part, '--policy', policy, '--save', prepared)
    assert.equal(plan.scope, 'design')
    assert.equal(plan.published, false)
    assert.equal(plan.resources.length, input === team ? 2 : 3)
    assert.deepEqual(
      plan.workflows.map((w) => w.approval),
      input === team ? [] : [true, true],
    )
    assert.equal(plan.review, sha(await file(prepared)))
    let secret = key
    if (input !== team) {
      const pair = cli('keygen', path(issuer + '-signer'))
      secret = pair.privateKey
      const publicKey = createPublicKey(await file(pair.publicKey))
      sources[issuer] = {
        location: path(issuer),
        publicKey: pair.publicKey,
        fingerprint: sha(publicKey.export({ type: 'spki', format: 'der' })),
        snapshot: {},
      }
    }
    const source = sources[issuer]
    try {
      const signed = cli('publish', prepared, source.location, '--key', secret, '--review', plan.review)
      assert.equal(ref(signed), id)
      assert.equal(signed.sha256, plan.review)
      source.snapshot[id] = signed.sha256
      expected.set(id, { signer: source.fingerprint, sha256: signed.sha256 })
    } finally {
      if (input !== team) await unlink(secret)
    }

    const author = await localPolicy(policy)
    author.sources[issuer] = source
    const published = await save(path(issuer + '-author.json'), author)
    const archive = path(issuer + '.transfer.json')
    const pack = ['pack-blueprint', id, archive, ...part, '--policy', published]
    const offer = cli(...pack)
    assert.equal(offer.root, id)
    assert.equal(offer.releases.length, [6, 8, 9, 10][counts.length])
    checkReleases(offer, expected, counts.length + 2)
    if (input === team) {
      assert.equal(offer.parentPorts.head.ref, 'forge/revision@1.0.0')
      teamDigest = offer.sha256
    }
    const sent = cli(...pack, '--review', offer.review)
    assert.equal(sent.exported, true)
    assert.equal(sha(await file(archive)), offer.sha256)

    const trust = structuredClone(sources)
    for (const item of Object.values(trust)) item.location = 'offline'
    const approval = await save(path(issuer + '-trust.json'), { sources: trust, providers: {} })
    const unpack = [
      'unpack-blueprint',
      archive,
      path('received-' + issuer),
      ...part,
      '--policy',
      approval,
      '--sha256',
      offer.sha256,
    ]
    const preview = cli(...unpack)
    assert.equal(preview.root, id)
    assert.deepEqual(preview.releases, offer.releases)
    checkReleases(preview, expected, counts.length + 2)
    const received = cli(...unpack, '--review', preview.review)
    policy = received.output
    const imported = await localPolicy(policy)
    const actual = cli('catalog', '--policy', policy)
    assert.equal(actual.length, expected.size)
    for (const { manifest, signer, sha256 } of actual) {
      assert.deepEqual({ signer, sha256 }, expected.get(ref(manifest)))
      assert.notEqual(manifest.kind, 'Adapter')
    }
    const location = imported.sources[issuer].location
    assert.equal(sha(await file(join(location, plan.review + '.json'))), plan.review)
    blueprint = actual.find((r) => ref(r.manifest) === id).manifest
    assert.deepEqual(blueprint, plan.manifest)
    counts.push(actual.length)
  }

  const output = await save(path('operator.json'), { sources, providers: {} })
  const operational = cli('catalog', '--policy', output)
  for (const [id, pin] of expected) {
    const { signer, sha256 } = operational.find((r) => ref(r.manifest) === id)
    assert.deepEqual({ signer, sha256 }, pin)
  }
  for (const id of ['forge/project-adapter@1.0.0', 'forge/channel-log@1.0.0', 'partner/driver@1.0.0']) {
    const current = operational.find((r) => ref(r.manifest) === id)
    assert.ok(current)
    assert.deepEqual(
      current,
      original.find((r) => ref(r.manifest) === id),
    )
  }
  return {
    blueprint,
    catalog: output,
    counts,
    signers: new Set([...expected.values()].map((e) => e.signer)).size,
  }
}
