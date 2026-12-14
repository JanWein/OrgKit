// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { bindPart } from '../core/bind-part.js'
import { designBlueprint } from '../core/closure.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { packPart } from '../core/transfer.js'
import { scratch } from './support.js'

const folder = resolve('examples/project-directory')
const desk = 'forge/triage@1.1.0'
const git = 'forge/git@1.0.0'
const revision = 'forge/revision@1.0.0'
const queue = 'forge/queue@1.0.0'

async function setup(t) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const trust = await read(resolve(folder, 'sample/policy.json'))
  const forge = trust.sources.forge
  forge.location = resolve(folder, 'sample/forge')
  forge.publicKey = resolve(folder, 'sample/forge.pub')
  const policy = file('policy.json')
  await write(policy, { sources: { forge }, providers: {} })
  const root = await read(resolve(folder, 'parent.json'))
  const parent = file('parent.json')
  await write(parent, root)
  const path = file('part.json')
  const args = [policy, desk, path]
  const offer = await packPart(...args)
  const sent = await packPart(...args, [], offer.review)
  const target = file('author')
  return {
    file,
    policy,
    root,
    parent,
    path,
    target,
    sent,
    bind: [policy, path, parent, target, sent.sha256],
  }
}

test('the part binding review covers the selected parent, workflows, every copy and exact Git resource', async (t) => {
  const { root, bind, parent, target, sent } = await setup(t)
  const chosen = [...bind, [git]]
  const proposal = await bindPart(...chosen)
  assert.deepEqual(proposal.bindings, [
    { id: 'desk', port: 'head', source: 'repo.head', contract: revision },
  ])
  assert.equal(proposal.providerGrantsAdded, 0)
  assert.equal(proposal.executed, false)
  assert.equal(proposal.releases.length, 7)
  assert(!JSON.stringify(proposal).includes('werkstatt'))
  await assert.rejects(bindPart(...chosen, sent.review), /review changed/)
  root.nodes.repo.inputs.project = 'private-change'
  await write(parent, root)
  await assert.rejects(bindPart(...chosen, proposal.review), /review changed/)
  root.nodes.backup = structuredClone(root.nodes.desk)
  await write(parent, root)
  const copy = await bindPart(...chosen)
  assert.equal(copy.resources, 5)
  assert.deepEqual(
    copy.bindings.map((b) => b.id),
    ['backup', 'desk'],
  )
  assert.equal(copy.approvals, 2)
  root.workflows.notify.approval = false
  await write(parent, root)
  await assert.rejects(bindPart(...chosen, copy.review), /review changed/)
  const changed = await bindPart(...chosen)
  assert.equal(changed.approvals, 1)
  await assert.rejects(stat(target), { code: 'ENOENT' })
  const received = await bindPart(...chosen, changed.review)
  assert.equal(sha(await readFile(received.draft)), changed.draftSha256)
  const local = await openCatalog(received.output)
  assert.deepEqual(local.policy.providers, {})
  assert.equal(local.packages.size, 7)
  assert.equal(designBlueprint(local, { root: await read(received.draft) }).review, changed.draftSha256)
  await assert.rejects(bindPart(...chosen, changed.review), /EEXIST/)
})

test('no binding is written with missing, unused, executable or newly revoked releases', async (t) => {
  const { bind, policy, target, root, parent } = await setup(t)
  const verified = await bindPart(...bind, [git])
  for (const [extra, pattern] of [
    [[], /No compatible release/],
    [[git, git], /Duplicate/],
    [[git, desk], /Already included/],
    [[git, 'forge/git-cursor@1.0.0'], /not used/],
    [[git, 'forge/project-adapter@1.0.0'], /Cannot add adapters/],
  ])
    await assert.rejects(bindPart(...bind, extra), pattern)
  const modified = structuredClone(root)
  modified.nodes.desk.bindings.head = 'repo.missing'
  await write(parent, modified)
  await assert.rejects(bindPart(...bind, [git]), /unknown port/)
  await write(parent, root)
  const config = await read(policy)
  const forge = config.sources.forge
  for (const ref of [desk, revision, git]) {
    forge.revoked = [forge.snapshot[ref]]
    await write(policy, config)
    await assert.rejects(bindPart(...bind, [git], verified.review), /Revoked/)
  }
  await assert.rejects(stat(target), { code: 'ENOENT' })
})

test('the real parent must satisfy the exact reviewed contract even if the part allows newer versions', async (t) => {
  const { file, policy, target, parent } = await setup(t)
  const trust = await read(policy)
  const { privateKey, publicKey } = await keygen(file('vendor'))
  const location = file('vendor')
  trust.sources.vendor = { location, publicKey }
  await write(policy, trust)
  const source = await openCatalog(resolve(folder, 'sample/policy.json'))
  const sign = (m) => publish(m, location, privateKey)
  for (const version of ['1.0.0', '1.1.0']) {
    await sign({ ...source.packages.get(revision).manifest, name: 'vendor/revision', version })
    await sign({
      ...source.packages.get(git).manifest,
      name: 'vendor/git',
      version,
      provides: { head: 'vendor/revision@' + version },
    })
  }
  const requires = { head: 'vendor/revision@^1.0.0' }
  await sign({
    ...source.packages.get('forge/tickets@1.0.0').manifest,
    name: 'vendor/tickets',
    requires,
  })
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'vendor/part',
    version: '1.0.0',
    title: 'Desk',
    kind: 'Blueprint',
    requires,
    nodes: { tracker: { use: 'vendor/tickets@1.0.0', bindings: { head: '$parent.head' } } },
    provides: { queue },
    exports: { queue: 'tracker.queue' },
  }
  const plan = designBlueprint(await openCatalog(policy), { root, part: true })
  await sign(plan.manifest)
  const part = 'vendor/part@1.0.0'
  const args = [policy, part, file('ranged.json'), ['head=vendor/revision@1.0.0']]
  const checked = await packPart(...args)
  const offer = await packPart(...args, checked.review)
  const bind = [policy, args[2], parent, target, offer.sha256]
  const project = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'author/pair',
    title: 'Pair',
    version: '1.0.0',
    nodes: { repo: { use: 'vendor/git@1.1.0' }, desk: { use: part, bindings: { head: 'repo.head' } } },
    provides: { queue },
    exports: { queue: 'desk.queue' },
  }
  await write(parent, project)
  await assert.rejects(
    bindPart(...bind, ['vendor/git@1.1.0', 'vendor/revision@1.1.0']),
    /Parent contract changed/,
  )
  project.nodes.repo.use = 'vendor/git@1.0.0'
  await write(parent, project)
  const match = await bindPart(...bind, ['vendor/git@1.0.0'])
  assert.equal(match.bindings[0].contract, 'vendor/revision@1.0.0')
  assert.equal(match.resources, 2)
  assert.equal(match.approvals, 0)
  await assert.rejects(stat(target), { code: 'ENOENT' })
})
