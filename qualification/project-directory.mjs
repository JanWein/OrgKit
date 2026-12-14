// SPDX-License-Identifier: MIT
// A controlled sender and recipient. Only --online enables public registry reads.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { designBlueprint, harnessGraph, makeDraft } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { intake } from '../core/intake.js'
import { read } from '../core/io.js'
import { search } from '../core/market.js'
import { openCatalog, publicFingerprint } from '../core/registry.js'
import { packBlueprint, packPart, unpackBlueprint, unpackPart } from '../core/transfer.js'

const { values } = parseArgs({
  options: { online: { type: 'boolean' }, python: { type: 'boolean' } },
})
const sample = fileURLToPath(new URL('../examples/project-directory/sample/', import.meta.url))
const indexes = join(sample, values.online ? 'online-indexes.json' : 'indexes.json')
const anchors = join(sample, values.online ? 'online.json' : 'sources.json')
const trust = join(sample, 'policy.json')
const keys = join(sample, 'keys.json')
const namespaces = ['departments', 'forge', 'organisations']
const variant = 'engineering-gitea-ci-matrix'
const root = 'organisations/' + variant + '@1.0.0'
const area = 'departments/' + variant + '@1.0.0'
const project = 'forge/' + variant + '@1.1.0'
const desk = 'forge/desk-gitea-issues-matrix@1.1.0'

// Trust the reviewed sample's local files. A discovered listing cannot choose
// a new server, a different key or the set of permitted release digests.
async function discover() {
  const { sources, providers } = await read(trust)
  const { publishers } = await read(anchors)
  const config = await read(indexes)
  const paths = await read(keys)
  assert.deepEqual(providers, {})
  assert.deepEqual(Object.keys(config.indexes).sort(), namespaces)
  assert.deepEqual(Object.keys(publishers).sort(), namespaces)
  const fingerprints = {}
  for (const ns of namespaces) {
    const listing = await read(join(sample, ns, 'listing.json'))
    const location = values.online ? listing.data.location : ns
    if (values.online) assert.equal(new URL(location).protocol, 'https:')
    const field = values.online ? 'url' : 'file'
    assert.deepEqual(config.indexes[ns], { [field]: location + '/listing.json' })
    assert.equal(publishers[ns].location, location)
    assert.equal(publishers[ns].tokenEnv, undefined)
    const key = publicFingerprint(await readFile(join(sample, paths[ns])))
    assert.equal(sources[ns].fingerprint, key)
    assert.equal(publishers[ns].fingerprint, key)
    fingerprints[ns] = key
  }
  assert.equal(new Set(Object.values(fingerprints)).size, 3)
  const result = await search(indexes, variant)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(
    result.matches.map((m) => m.name + '@' + m.version),
    [area, project, root],
  )
  for (const match of result.matches) {
    assert(!match.conflictingKeys && !match.conflictingDigests)
    assert.equal(match.publisher.fingerprint, fingerprints[match.publisher.namespace])
  }
  return { fingerprints, sources }
}

async function collect(destination, expected) {
  // A desk can be selected in its own right even though it needs a parent.
  const selection = { catalogOnly: true, roots: [root, desk], destination, indexes, anchors }
  const preview = await intake(selection)
  assert.deepEqual(preview.indexErrors, [])
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.ready, true)
  assert.equal(preview.executed, false)
  assert.equal(preview.providerGrantsAdded, 0)
  assert.equal(preview.interfaces.find((p) => p.ref === desk).requires.head.ref, 'forge/revision@1.0.0')
  assert.equal(preview.releases.length, 12)
  for (const { name, sha256, signer } of preview.releases) {
    const approved = expected[name.split('/')[0]]
    assert.equal(signer, approved.fingerprint)
    assert.equal(sha256, approved.snapshot[name])
  }
  const received = await intake({ ...selection, review: preview.review })
  assert.equal(received.review, preview.review)
  assert.deepEqual((await read(received.output)).providers, {})
  return received.output
}

function verifyPython(archive, transfer, fingerprints) {
  const verifier = fileURLToPath(new URL('../examples/interop/transfer.py', import.meta.url))
  const report = JSON.parse(
    execFileSync(
      process.env.ORGKIT_EVIDENCE_PYTHON || 'python',
      ['-B', verifier, ...(transfer.part ? ['--part'] : []), archive, transfer.sha256, keys],
      { windowsHide: true, timeout: 60000, encoding: 'utf8' },
    ),
  )
  assert.equal(report.sha256, transfer.sha256)
  assert.equal(report.root, transfer.root)
  assert.deepEqual(report.parentPorts, transfer.parentPorts)
  assert.deepEqual(report.fingerprints, fingerprints)
  assert.deepEqual(report.releases, Object.fromEntries(transfer.releases.map((r) => [r.ref, r.sha256])))
  assert.deepEqual(report.adapters, [])
  assert.equal(report.executed, false)
}

async function share(home, sender, fingerprints) {
  const archive = join(home, 'organisation.json')
  const proposal = await packBlueprint(sender, root, archive)
  const transfer = await packBlueprint(sender, root, archive, [], proposal.review)
  assert.equal(transfer.releases.length, 12)
  assert.deepEqual(transfer.adapters, [])
  if (values.python) verifyPython(archive, transfer, fingerprints)
  const destination = join(home, 'receiver')
  const args = [trust, archive, destination, transfer.sha256]
  const preview = await unpackBlueprint(...args)
  assert.deepEqual(preview.releases, transfer.releases)
  const files = await readdir(home)
  await assert.rejects(
    unpackBlueprint(trust, archive, join(home, 'different'), transfer.sha256, preview.review),
    /import review changed/,
  )
  assert.deepEqual(await readdir(home), files)
  const installed = await unpackBlueprint(...args, preview.review)
  assert.equal(installed.providerGrantsAdded, 0)
  return openCatalog(installed.output)
}

async function verifyDesks(home) {
  const local = await openCatalog(trust)
  const desks = [...local.packages].filter(
    ([, { manifest }]) => manifest.kind === 'Blueprint' && manifest.requires?.head,
  )
  assert.equal(desks.length, 4)
  for (const [i, [ref]] of desks.entries()) {
    const file = join(home, 'desk-' + i + '.orgkit.json')
    const preview = await packPart(trust, ref, file)
    const transfer = await packPart(trust, ref, file, [], preview.review)
    const filename = ref.split('/')[1].split('@')[0] + '.orgkit.json'
    const bundled = join(sample, '..', 'parts', filename)
    assert.deepEqual(await readFile(file), await readFile(bundled))
    assert.equal(transfer.releases.length, 6)
    assert.equal(transfer.parentPorts.head.ref, 'forge/revision@1.0.0')
    const args = [trust, file, join(home, 'received-' + i), transfer.sha256]
    const proposed = await unpackPart(...args)
    assert.deepEqual(proposed.parentPorts, transfer.parentPorts)
    const { output } = await unpackPart(...args, proposed.review)
    const forwarded = await packPart(output, ref, join(home, 'forwarded-' + i))
    assert.equal(forwarded.sha256, transfer.sha256)
    if (values.python) verifyPython(file, transfer, { forge: transfer.parentPorts.head.signer })
  }
  return desks.length
}

async function reuse(catalog) {
  assert.deepEqual(catalog.policy.providers, {})
  const { manifest } = makeDraft(catalog, root, 'partner/workspace@1.0.0')
  const plan = designBlueprint(catalog, { root: manifest })
  assert.deepEqual(plan.manifest, manifest)
  assert.deepEqual(plan.parameters, ['project'])
  const forwarding = { project: { $input: 'project' } }
  for (const [parent, child] of [
    [manifest, root],
    [root, area],
    [area, project],
  ]) {
    const blueprint = typeof parent === 'string' ? catalog.packages.get(parent).manifest : parent
    assert.deepEqual(blueprint.nodes.imported, { use: child, inputs: forwarding })
  }
  assert.deepEqual(catalog.packages.get(project).manifest.nodes.repo.inputs, forwarding)
  const prefix = 'imported/imported/imported/'
  assert.deepEqual(
    plan.resources.map((item) => item.id).sort(),
    ['check', 'desk/team', 'desk/tracker', 'repo'].map((path) => prefix + path),
  )
  assert.deepEqual(plan.workflows.map((item) => item.name).sort(), [
    prefix + 'notify',
    prefix + 'review',
  ])
  assert(plan.workflows.every((item) => item.approval === true))
  assert.throws(() => harnessGraph(catalog, manifest, {}), /project/)
  const input = { project: 'Partner-IT' }
  harnessGraph(catalog, manifest, input)
  await assert.rejects(compose(catalog, manifest, input), /Provider denied/)
  return plan
}

const home = await mkdtemp(join(tmpdir(), 'orgkit-directory-'))
try {
  const { sources, fingerprints } = await discover()
  const sender = await collect(join(home, 'sender'), sources)
  const catalog = await share(home, sender, fingerprints)
  const plan = await reuse(catalog)
  console.log(
    JSON.stringify({
      source: values.online ? 'HTTPS' : 'local',
      root,
      releases: catalog.packages.size,
      signers: namespaces.length,
      parameters: plan.parameters,
      resources: plan.resources.length,
      approvals: plan.workflows.length,
      offlineParts: await verifyDesks(home),
      pythonVerified: !!values.python,
      staleReviewRejected: true,
      providerGrants: 0,
      executed: false,
    }),
  )
} finally {
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
