// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint, partGraph, updateGraph } from '../core/closure.js'
import { digest, pretty, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { reviewEditions } from '../core/review-editions.js'
import { packBlueprint, packPart } from '../core/transfer.js'
import { editions } from './edition-fixture.js'
import { scratch } from './support.js'

const head = 'forge/revision@1.0.0'
const pinsOf = (manifest) => manifest.metadata['orgkit.dependencies'].selections

test('full edition review resolves nested routes, exposes a removed approval and hides literals', async (t) => {
  const options = await editions(t)
  const { first, next, policy } = options
  const report = await reviewEditions(options, next, first)
  const { digest: approval, ...body } = report
  const { candidate, previous, changes } = report
  assert.equal(report.apiVersion, 'orgkit/edition-review-v1')
  assert.equal(approval, digest(body))
  assert.deepEqual(await reviewEditions(options, next, first), report)
  assert.equal(previous.root, 'desk/engineering@1.0.0')
  assert.equal(candidate.root, 'desk/engineering@1.1.0')
  assert.notEqual(candidate.policyDigest, previous.policyDigest)
  assert.equal(candidate.part, false)
  assert.equal(candidate.bytes, next.bytes.length)
  assert.equal(candidate.sha256, sha(next.bytes))
  assert.equal(candidate.releases.length, 8)
  assert.equal(candidate.resources.length, 3)
  assert.equal(candidate.exports.channel, 'desk/team.channel')
  assert.equal(changes.retained.length, 5)
  assert.deepEqual(
    changes.instances.map((r) => r.id),
    ['desk', 'desk/team'],
  )
  assert.deepEqual(changes.resources, [
    {
      id: 'desk/team',
      operation: 'change',
      before: { ref: 'forge/channel-log@1.0.0', provider: 'forge/channel-log' },
      after: { ref: 'forge/matrix@1.0.0', provider: 'forge/matrix' },
      fields: ['release', 'provider'],
    },
  ])
  assert.deepEqual(changes.warnings, ['approval-removed', 'automatic-action', 'provider-changed'])
  assert.equal(changes.workflows.length, 1)
  const [notice] = changes.workflows
  assert.deepEqual(notice.fields, ['approval'])
  assert.equal(notice.name, 'notify')
  assert.equal(notice.before.approval, true)
  assert.equal(notice.after.approval, false)
  assert.equal(notice.after.source, 'desk/tracker.queue.created')
  assert.equal(notice.after.target, 'desk/team.channel.post')
  assert.equal(notice.after.effect, 'write')
  assert.doesNotMatch(
    JSON.stringify(report),
    /private-edition|offline|issuer\.pub|metadata|mapping|signature/,
  )
  assert.ok(!JSON.stringify(report).includes(digest([{ project: 'private-edition-project' }, []])))
  const { manifest, sha256 } = await reviewEditions(options, next, first, approval)
  assert.equal(sha256, sha(pretty(manifest)))
  assert.equal(manifest.name, 'local/edition')
  assert.equal(manifest.version, '1.0.0')
  assert.deepEqual(manifest.nodes, { imported: { use: candidate.root } })
  assert.equal(manifest.exports.channel, 'imported.channel')
  assert.doesNotMatch(JSON.stringify(manifest), /private-edition/)
  const catalog = await openCatalog(policy)
  const graph = updateGraph(catalog, manifest)
  assert.equal(graph.resources.length, 3)
  for (const { ref, sha256, signer } of candidate.releases) {
    assert.deepEqual(pinsOf(manifest)[ref], { version: ref.split('@')[1], sha256, signer })
  }
  // The comparison digest identifies the exact pair, their direction and both policies.
  await assert.rejects(reviewEditions(options, first, next, approval), /review changed/)
  await assert.rejects(reviewEditions(options, next, undefined, approval), /review changed/)
  await assert.rejects(
    reviewEditions({ transferPolicy: options.transferPolicy }, next, first, approval),
    /review changed/,
  )
})

const channel = 'local/channel@1.0.0'
const common = { apiVersion: 'orgkit/v1', title: 'Team communication' }

async function compareChannels(t, publishEditions) {
  const base = await scratch(t)
  const { publicKey, privateKey } = await keygen(resolve(base, 'local'))
  const location = resolve(base, 'registry')
  const transferPolicy = resolve(base, 'policy.json')
  await write(transferPolicy, { sources: { local: { publicKey, location } }, providers: {} })
  async function release(root) {
    const manifest =
      root.kind === 'Blueprint'
        ? designBlueprint(await openCatalog(transferPolicy), { root }).manifest
        : root
    await publish(manifest, location, privateKey)
  }
  try {
    await release({ ...(await read('examples/projects/catalog/channel.json')), name: 'local/channel' })
    await release({
      ...common,
      kind: 'Component',
      name: 'local/chat',
      version: '1.0.0',
      provider: 'local/chat',
      inputs: {
        type: 'object',
        properties: { project: { type: 'string' } },
        additionalProperties: false,
      },
      provides: { chat: channel },
    })
    await publishEditions(release)
  } finally {
    await unlink(privateKey)
  }
  async function transfer(version) {
    const file = resolve(base, version + '.json')
    const args = [transferPolicy, 'local/org@' + version, file, []]
    const sent = await packBlueprint(...args, (await packBlueprint(...args)).review)
    return { bytes: await readFile(file), sha256: sent.sha256 }
  }
  const first = await transfer('1.0.0')
  const next = await transfer('1.1.0')
  return reviewEditions({ transferPolicy }, next, first)
}

test('a nested callable alias can move while the outer export and both channels stay put', async (t) => {
  const { previous, candidate, changes } = await compareChannels(t, async (release) => {
    for (const [version, notify] of [
      ['1.0.0', 'a.chat'],
      ['1.1.0', 'b.chat'],
    ]) {
      const blueprint = { ...common, kind: 'Blueprint', version }
      await release({
        ...blueprint,
        name: 'local/team',
        nodes: { a: { use: 'local/chat@1.0.0' }, b: { use: 'local/chat@1.0.0' } },
        provides: { primary: channel, notify: channel },
        exports: { primary: 'a.chat', notify },
      })
      await release({
        ...blueprint,
        name: 'local/org',
        nodes: { desk: { use: 'local/team@' + version } },
        provides: { channel },
        exports: { channel: 'desk.primary' },
      })
    }
  })
  assert.deepEqual(candidate.exports, previous.exports)
  assert.deepEqual(changes.resources, [])
  assert.deepEqual(changes.workflows, [])
  assert.deepEqual(changes.exports, [])
  assert.deepEqual(previous.aliases, { 'desk.primary': 'desk/a.chat', 'desk.notify': 'desk/a.chat' })
  assert.deepEqual(candidate.aliases, { 'desk.primary': 'desk/a.chat', 'desk.notify': 'desk/b.chat' })
  assert.deepEqual(changes.aliases, [
    { port: 'desk.notify', before: 'desk/a.chat', after: 'desk/b.chat' },
  ])
  assert.ok(changes.warnings.includes('route-changed'))
  assert.ok(changes.warnings.includes('export-changed'))
})

test('a forwarded default can redirect an unchanged automatic notification', async (t) => {
  const report = await compareChannels(t, async (release) => {
    await release({ ...(await read('examples/projects/catalog/queue.json')), name: 'local/queue' })
    await release({
      ...common,
      kind: 'Component',
      name: 'local/tracker',
      version: '1.0.0',
      provider: 'local/tracker',
      provides: { queue: 'local/queue@1.0.0' },
    })
    for (const [version, project] of [
      ['1.0.0', 'private-edition-one'],
      ['1.1.0', 'private-edition-two'],
    ])
      await release({
        ...common,
        kind: 'Blueprint',
        name: 'local/org',
        version,
        inputs: {
          type: 'object',
          properties: { project: { type: 'string', default: project } },
          additionalProperties: false,
        },
        nodes: {
          team: { use: 'local/chat@1.0.0', inputs: { project: { $input: 'project' } } },
          tracker: { use: 'local/tracker@1.0.0' },
        },
        provides: { channel },
        exports: { channel: 'team.chat' },
        workflows: { notify: { on: 'tracker.queue.created', invoke: 'team.chat.post' } },
      })
  })
  const { changes } = report
  assert.deepEqual(changes.workflows, [])
  assert.deepEqual(changes.interface, [{ section: 'inputs', key: 'project', operation: 'change' }])
  assert.deepEqual(
    changes.resources.map(({ id, fields }) => ({ id, fields })),
    [{ id: 'team', fields: ['inputs'] }],
  )
  assert.ok(changes.warnings.includes('automatic-action'))
  const json = JSON.stringify(report)
  assert.doesNotMatch(json, /private-edition/)
  for (const value of ['private-edition-one', 'private-edition-two']) {
    const fingerprint = digest({ default: value })
    const inputTrace = [{ project: { $input: 'project' } }, [['project', ['project', fingerprint]]]]
    assert.ok(!json.includes(fingerprint) && !json.includes(digest(inputTrace)))
  }
})

test('team parts retain the parent contract, with no supplied implementation or execution grant', async (t) => {
  const options = await editions(t)
  const { part, nextPart, next, policy } = options
  const single = await reviewEditions(options, part)
  assert.equal(single.candidate.part, true)
  assert.ok(!Object.hasOwn(single, 'previous') && !Object.hasOwn(single, 'changes'))
  const { candidate, changes, digest } = await reviewEditions(options, nextPart, part)
  assert.deepEqual(changes.warnings, ['provider-changed'])
  assert.equal(candidate.releases.length, 6)
  assert.equal(candidate.resources.length, 2)
  const contract = candidate.releases.find((r) => r.ref === head)
  assert.deepEqual(candidate.parentPorts, {
    head: { request: head, ref: head, signer: contract.signer, sha256: contract.sha256 },
  })
  assert.deepEqual(candidate.resources.find((r) => r.id === 'tracker').bindings.head, {
    id: '$parent',
    port: 'head',
    contract: head,
  })
  const { manifest, sha256 } = await reviewEditions(options, nextPart, part, digest)
  assert.equal(sha256, sha(pretty(manifest)))
  assert.deepEqual(manifest.requires, { head })
  assert.deepEqual(manifest.nodes, {
    imported: { use: 'desk/triage@1.1.0', bindings: { head: '$parent.head' } },
  })
  assert.deepEqual(partGraph(await openCatalog(policy), manifest).parentPorts, candidate.parentPorts)
  await assert.rejects(reviewEditions(options, next, part), /two complete blueprints/)
  await assert.rejects(reviewEditions(options, nextPart, next), /two complete blueprints/)
})

test('two verified archives still cannot redefine the same release under another key', async (t) => {
  const old = await editions(t)
  const current = await editions(t)
  const options = { transferPolicy: current.transferPolicy, previousTransferPolicy: old.transferPolicy }
  await assert.rejects(reviewEditions(options, current.first, old.first), /Release identity conflict/)
  const { changes } = await reviewEditions(options, current.next, old.first)
  assert.ok(changes.warnings.includes('signer-changed'))
})

test('adding executable content changes the review even for an identical blueprint', async (t) => {
  const options = await editions(t)
  const { first, base, policy } = options
  const adapter = 'forge/project-adapter@1.0.0'
  const archive = resolve(base, 'with-adapter.json')
  const args = [policy, 'desk/engineering@1.0.0', archive, [adapter]]
  const result = await packBlueprint(...args, (await packBlueprint(...args)).review)
  const transfer = { bytes: await readFile(archive), sha256: result.sha256 }
  const report = await reviewEditions(options, transfer, first)
  assert.deepEqual(report.candidate.adapters, [adapter])
  assert.deepEqual(report.changes.adapters, [{ ref: adapter, operation: 'add' }])
  assert.deepEqual(report.changes.warnings, ['adapter-changed'])
  assert.deepEqual(report.changes.resources, [])
  assert.doesNotMatch(JSON.stringify(report), /"content"|"signature"/)
  const { manifest } = await reviewEditions(options, transfer, first, report.digest)
  assert.ok(!Object.hasOwn(pinsOf(manifest), adapter))
})

test('one signed team can travel with different parent versions and a reviewed input change', async (t) => {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const { publicKey, privateKey } = await keygen(file('local'))
  const location = file('registry')
  const transferPolicy = file('policy.json')
  const options = { transferPolicy }
  await write(transferPolicy, { sources: { local: { publicKey, location } }, providers: {} })
  const release = (manifest) => publish(manifest, location, privateKey)
  const requires = { head: 'local/revision@^1.0.0' }
  const provides = { queue: 'local/queue@1.0.0' }
  const inputs = {
    type: 'object',
    properties: { project: { type: 'string', minLength: 1, maxLength: 48 } },
    required: ['project'],
    additionalProperties: false,
  }
  try {
    const revision = await read('examples/projects/catalog/revision.json')
    for (const version of ['1.0.0', '1.2.0']) {
      await release({ ...revision, name: 'local/revision', version })
    }
    await release({ ...(await read('examples/projects/catalog/queue.json')), name: 'local/queue' })
    await release({
      ...(await read('examples/projects/catalog/tickets.json')),
      name: 'local/tracker',
      provider: 'local/tracker',
      requires,
      provides,
      inputs,
    })
    const catalog = await openCatalog(transferPolicy)
    const root = {
      apiVersion: 'orgkit/v1',
      kind: 'Blueprint',
      name: 'local/edition',
      version: '1.0.0',
      title: 'private-edition-title',
      requires,
      provides,
      inputs,
      nodes: {
        tracker: {
          use: 'local/tracker@1.0.0',
          bindings: { head: '$parent.head' },
          inputs: { project: { $input: 'project' } },
        },
      },
      exports: { queue: 'tracker.queue' },
    }
    await release(designBlueprint(catalog, { root, part: true }).manifest)
    root.name = 'local/renamed'
    root.inputs.properties.project.default = 'private-edition-default'
    await release(designBlueprint(catalog, { root, part: true }).manifest)
  } finally {
    await unlink(privateKey)
  }
  async function send(name, version) {
    const archive = file(name + version + '.json')
    const args = [
      transferPolicy,
      'local/' + name + '@1.0.0',
      archive,
      ['head=local/revision@' + version],
    ]
    const sent = await packPart(...args, (await packPart(...args)).review)
    return { bytes: await readFile(archive), sha256: sent.sha256 }
  }
  const first = await send('edition', '1.0.0')
  const next = await send('edition', '1.2.0')
  const report = await reviewEditions(options, next, first)
  assert.equal(report.previous.root, report.candidate.root)
  assert.equal(report.previous.parentPorts.head.ref, 'local/revision@1.0.0')
  assert.equal(report.candidate.parentPorts.head.ref, 'local/revision@1.2.0')
  assert.deepEqual(report.candidate.parameters, ['project'])
  assert.deepEqual(report.changes.interface, [
    { section: 'parentPorts', key: 'head', operation: 'change' },
  ])
  assert.ok(report.changes.warnings.includes('contract-changed'))
  const { manifest } = await reviewEditions(options, next, first, report.digest)
  assert.equal(manifest.name, 'local/edition')
  assert.equal(manifest.version, '1.0.1')
  assert.deepEqual(manifest.requires, { head: 'local/revision@1.2.0' })
  assert.deepEqual(manifest.nodes.imported.inputs, { project: { $input: 'project' } })
  const renamed = await send('renamed', '1.2.0')
  const changed = await reviewEditions(options, renamed, next)
  assert.equal(changed.candidate.root, 'local/renamed@1.0.0')
  assert.deepEqual(changed.candidate.parameters, [])
  assert.deepEqual(changed.changes.interface, [
    { section: 'inputs', key: 'project', operation: 'change' },
  ])
  assert.ok(changed.changes.warnings.includes('interface-changed'))
  assert.doesNotMatch(JSON.stringify(changed), /private-edition|default/)
})
