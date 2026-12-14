// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint, partGraph } from '../core/closure.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { packPart, unpackBlueprint, unpackPart } from '../core/transfer.js'
import { scratch } from './support.js'

const sample = resolve('examples/project-directory/sample')
const policy = resolve(sample, 'policy.json')
const revision = 'forge/revision@1.0.0'
const desk = 'forge/triage@1.1.0'

async function send(file, root = desk, source = policy, contracts = []) {
  const args = [source, root, file, contracts]
  const preview = await packPart(...args)
  await assert.rejects(stat(file), { code: 'ENOENT' })
  const result = await packPart(...args, preview.review)
  assert.equal(sha(await readFile(file)), preview.sha256)
  assert.deepEqual(result, { ...preview, exported: true })
  return result
}

test('all four desks travel without their parent, then forward byte for byte without registry access', async (t) => {
  const base = await scratch(t)
  const sender = await openCatalog(policy)
  const desks = [...sender.packages.keys()].filter(
    (ref) =>
      sender.packages.get(ref).manifest.kind === 'Blueprint' &&
      sender.packages.get(ref).manifest.requires?.head,
  )
  assert.equal(desks.length, 4)
  const offline = resolve(base, 'approved.json')
  const source = sender.policy.sources.forge
  await write(offline, {
    sources: {
      forge: { ...source, publicKey: resolve(sample, source.publicKey), location: 'no-registry' },
    },
    providers: {},
  })
  for (const [i, ref] of desks.entries()) {
    const file = resolve(base, 'part-' + i)
    const out = resolve(base, 'new-' + i)
    const sent = await send(file, ref)
    assert.equal(sent.part, true)
    assert.equal(sent.providerGrantsAdded, 0)
    assert.deepEqual(sent.adapters, [])
    const before = partGraph(sender, sender.packages.get(ref).manifest)
    assert.deepEqual(sent.parentPorts, before.parentPorts)
    assert.equal(sent.parentPorts.head.ref, revision)
    assert.deepEqual(
      sent.releases.map((r) => r.ref),
      [...before.refs, revision].sort(),
    )
    assert(!sent.releases.some((r) => r.kind === 'Adapter' || r.ref.startsWith('forge/git@')))
    const args = [offline, file, out, sent.sha256]
    const preview = await unpackPart(...args)
    assert.deepEqual(preview.parentPorts, sent.parentPorts)
    await assert.rejects(
      unpackPart(offline, file, out + '2', sent.sha256, preview.review),
      /review changed/,
    )
    await assert.rejects(stat(out + '2'), { code: 'ENOENT' })
    const { output } = await unpackPart(...args, preview.review)
    const local = await openCatalog(output)
    assert.equal(local.packages.size, 6)
    assert.deepEqual(local.policy.providers, {})
    assert.deepEqual(local.packages.get(ref), sender.packages.get(ref))
    assert.deepEqual(partGraph(local, local.packages.get(ref).manifest).resources, before.resources)
    const next = await send(resolve(base, 'again-' + i), ref, output, ['head=' + revision])
    assert.equal(next.sha256, sent.sha256)
  }
})

test('part import rejects substituted ports, missing contracts, adapters and unrelated signed records even with a new archive digest', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'input')
  const target = resolve(base, 'must-not-exist')
  const sent = await send(file)
  const original = await read(file)
  const catalog = await openCatalog(policy)
  const ref = (r) => r.entry.name + '@' + r.entry.version
  const extra = (name) => (doc) => {
    doc.records.push(catalog.proofs.get(name))
    doc.records.sort((a, b) => (ref(a) < ref(b) ? -1 : 1))
  }
  for (const mutate of [
    (doc) => (doc.contracts[0].ref = 'forge/queue@1.0.0'),
    (doc) => (doc.contracts[0].port = 'source'),
    (doc) => doc.contracts.push(doc.contracts[0]),
    (doc) => (doc.contracts = []),
    (doc) => (doc.records = doc.records.filter((r) => ref(r) !== revision)),
    (doc) =>
      (doc.records.find((r) => ref(r) === revision).entry.signature = doc.records.find(
        (r) => ref(r) === desk,
      ).entry.signature),
    (doc) => (doc.adapters = []),
    extra('forge/project-adapter@1.0.0'),
    extra('forge/git@1.0.0'),
  ]) {
    const changed = structuredClone(original)
    mutate(changed)
    const bytes = Buffer.from(JSON.stringify(changed) + '\n')
    assert.notEqual(sha(bytes), sent.sha256)
    await writeFile(file, bytes)
    await assert.rejects(unpackPart(policy, file, target, sha(bytes)))
    await assert.rejects(stat(target), { code: 'ENOENT' })
  }
  const bytes = Buffer.from(
    JSON.stringify({
      apiVersion: 'orgkit/transfer-v1',
      root: original.root,
      adapters: [],
      records: original.records,
    }) + '\n',
  )
  await writeFile(file, bytes)
  await assert.rejects(unpackBlueprint(policy, file, target, sha(bytes)), /binding head/)
})

test('approval rechecks the parent contract signer, digest, snapshot, policy lifetime and withdrawal', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'desk.json')
  const received = resolve(base, 'received')
  const sent = await send(file)
  const trust = resolve(base, 'trust.json')
  const approved = await read(policy)
  const source = approved.sources.forge
  source.publicKey = resolve(sample, source.publicKey)
  source.location = 'offline'
  await write(trust, approved)
  const args = [trust, file, received, sent.sha256]
  const preview = await unpackPart(...args)
  const attempt = () => unpackPart(...args, preview.review)
  for (const [changes, reason] of [
    [{ revoked: [source.snapshot[revision]] }, /Revoked/],
    [{ expires: '2020-01-01T00:00:00.000Z' }, /xpired/],
    [{ snapshot: { ...source.snapshot, [revision]: '1'.repeat(64) } }, /snapshot/i],
    [{ publicKey: (await keygen(resolve(base, 'replacement'))).publicKey }, /fingerprint/],
    [{ location: 'changed' }, /review changed/],
  ]) {
    await write(trust, {
      ...approved,
      sources: { ...approved.sources, forge: { ...source, ...changes } },
    })
    await assert.rejects(attempt(), reason)
    await assert.rejects(stat(received), { code: 'ENOENT' })
  }
})

test('a range needs an explicit compatible contract and approval covers each parent choice', async (t) => {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const config = await read(policy)
  const forge = config.sources.forge
  const sources = {
    forge: { ...forge, publicKey: resolve(sample, forge.publicKey), location: resolve(sample, 'forge') },
  }
  for (const ns of ['contracts', 'work']) {
    const { publicKey } = await keygen(file(ns))
    sources[ns] = { publicKey, location: file(ns) }
  }
  const contract = await read(resolve('examples/projects/catalog/revision.json'))
  for (const version of ['1.0.0', '1.2.0'])
    await publish(
      { ...contract, name: 'contracts/revision', version },
      file('contracts'),
      file('contracts.key'),
    )
  const requires = { head: 'contracts/revision@^1.0.0', related: 'forge/queue@1.0.0' }
  const component = await read(resolve('examples/projects/catalog/tickets.json'))
  await publish({ ...component, name: 'work/tracker', requires }, file('work'), file('work.key'))
  const trust = file('policy.json')
  await write(trust, { sources, providers: {} })
  const draft = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'work/desk',
    title: 'Desk',
    version: '1.0.0',
    requires,
    nodes: {
      tracker: {
        use: 'work/tracker@1.0.0',
        bindings: { head: '$parent.head', related: '$parent.related' },
      },
    },
    provides: component.provides,
    exports: { queue: 'tracker.queue' },
  }
  const plan = designBlueprint(await openCatalog(trust), { root: draft, part: true })
  await publish(plan.manifest, file('work'), file('work.key'))
  const args = [trust, 'work/desk@1.0.0', file('desk.json')]
  await assert.rejects(packPart(...args), /--contract head/)
  const earlier = 'head=contracts/revision@1.0.0'
  const later = 'head=contracts/revision@1.2.0'
  for (const choices of [
    ['head=contracts/revision@2.0.0'],
    ['other=' + revision],
    ['head=' + revision],
    [earlier, later],
    ['head=contracts/revision@^1.0.0'],
  ])
    await assert.rejects(packPart(...args, choices))
  const preview = await packPart(...args, [earlier])
  assert.equal(preview.parentPorts.head.ref, 'contracts/revision@1.0.0')
  await assert.rejects(packPart(...args, [later], preview.review), /review changed/)
  await assert.rejects(stat(args[2]), { code: 'ENOENT' })
  const sent = await packPart(...args, ['related=forge/queue@1.0.0', earlier], preview.review)
  assert.deepEqual(
    sent.releases.map((r) => r.ref),
    ['contracts/revision@1.0.0', 'forge/queue@1.0.0', 'work/desk@1.0.0', 'work/tracker@1.0.0'],
  )
  const unpack = [trust, args[2], file('received'), sent.sha256]
  const receipt = await unpackPart(...unpack)
  assert.deepEqual(receipt.parentPorts, preview.parentPorts)
  const { output } = await unpackPart(...unpack, receipt.review)
  const recipient = await openCatalog(output)
  assert.deepEqual(partGraph(recipient, plan.manifest).parentPorts, preview.parentPorts)
  assert.equal(new Set(sent.releases.map((r) => r.signer)).size, 3)
})
