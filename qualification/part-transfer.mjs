// SPDX-License-Identifier: MIT
// A team shares its ticket desk. A project author supplies Git and signs the
// assembled project. Only a separate local operator grants execution rights.
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bindPart } from '../core/bind-part.js'
import { designBlueprint, makeDraft } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { read, sha, write } from '../core/io.js'
import { checkReview } from '../core/pins.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { packBlueprint, packPart, unpackBlueprint, unpackPart } from '../core/transfer.js'
import { testedCommit, withHub } from '../examples/project-transfer/operator.mjs'

const runtime = fileURLToPath(new URL('../', import.meta.url))
const sample = join(runtime, 'examples/project-directory/sample')
const desk = 'forge/triage@1.1.0'
const git = 'forge/git@1.0.0'
const project = 'agency/review@1.0.0'
const base = await mkdtemp(join(tmpdir(), 'parts-'))
const path = (...segments) => join(base, ...segments)
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  TMPDIR: base,
  TEMP: base,
  TMP: base,
}
const context = { runtime, recipient: base, env }

async function receiveDesk() {
  const policy = join(sample, 'policy.json')
  const archive = path('desk.json')
  const offer = await packPart(policy, desk, archive)
  assert.equal(offer.parentPorts.head.ref, 'forge/revision@1.0.0')
  assert.equal(offer.releases.length, 6)
  assert.deepEqual(offer.adapters, [])
  const transfer = await packPart(policy, desk, archive, [], offer.review)
  const { forge } = (await read(policy)).sources
  // Only the approved key and digests travel out of band. There is no live
  // publisher registry at the receiver's configured address.
  await copyFile(join(sample, forge.publicKey), path('forge.pub'))
  const allowed = [
    desk,
    git,
    'forge/revision@1.0.0',
    'forge/queue@1.0.0',
    'forge/channel@1.0.0',
    'forge/tickets@1.0.0',
    'forge/channel-log@1.0.0',
  ]
  const snapshot = Object.fromEntries(allowed.map((ref) => [ref, forge.snapshot[ref]]))
  const trust = { sources: { forge: { ...forge, snapshot, location: 'offline' } }, providers: {} }
  await write(path('trust.json'), trust)
  const args = [path('trust.json'), archive, path('part'), transfer.sha256]
  const preview = await unpackPart(...args)
  assert.deepEqual(preview.parentPorts, offer.parentPorts)
  const { output } = await unpackPart(...args, preview.review)
  const imported = await openCatalog(output)
  assert.deepEqual(imported.policy.providers, {})
  assert.equal(imported.packages.size, 6)
  assert(!imported.packages.has(git))

  // Only the project author needs a registry to select a Git reader. Both
  // the original desk import and the downstream project import stay offline.
  const author = path('author.json')
  trust.sources.forge.location = join(sample, forge.location)
  await write(author, trust)
  const parent = join(runtime, 'examples/project-directory/parent.json')
  const bind = [author, archive, parent, path('author'), transfer.sha256, [git]]
  const plan = await bindPart(...bind)
  assert.equal(plan.part, desk)
  assert.equal(plan.resources, 3)
  assert.equal(plan.approvals, 2)
  assert.equal(plan.providerGrantsAdded, 0)
  const approved = await bindPart(...bind, plan.review)
  return approved.output
}

async function shareProject(policy) {
  const catalog = await openCatalog(policy)
  assert.equal(catalog.packages.size, 7)
  assert.deepEqual(catalog.policy.providers, {})
  const draft = path('author', 'draft.json')
  const root = await read(draft)
  assert.equal(root.nodes.desk.use, desk)
  assert.equal(root.nodes.repo.use, git)
  const wrong = structuredClone(root)
  // Even a valid, signed channel cannot serve as the required revision.
  wrong.nodes.other = structuredClone(root.nodes.desk)
  wrong.nodes.desk.bindings.head = 'other.channel'
  assert.throws(() => designBlueprint(catalog, { root: wrong }), /incompatible binding head/)
  const design = designBlueprint(catalog, { root })
  assert.deepEqual(design.manifest, root)
  assert.equal(design.resources.length, 3)
  assert.deepEqual(
    design.workflows.map((w) => w.approval),
    [true, true],
  )
  await assert.rejects(compose(catalog, design.manifest), /Provider denied/)
  checkReview(design.manifest, design.review)
  const { publicKey, privateKey } = await keygen(path('agency'))
  const entry = await publish(root, path('agency'), privateKey)
  assert.equal(entry.sha256, sha(await readFile(draft)))
  const authority = { publicKey, location: path('agency'), snapshot: { [project]: entry.sha256 } }
  const release = await read(policy)
  release.sources.agency = authority
  await write(policy, release)
  const archive = path('project.json')
  const args = [policy, project, archive]
  const offer = await packBlueprint(...args)
  assert.equal(new Set(offer.releases.map((r) => r.signer)).size, 2)
  assert.equal(offer.releases.length, 8)
  const sent = await packBlueprint(...args, [], offer.review)
  const trust = await read(path('trust.json'))
  trust.sources.agency = { ...authority, location: 'offline' }
  await write(path('operator.json'), trust)
  const receive = [path('operator.json'), archive, path('operations'), sent.sha256]
  const preview = await unpackBlueprint(...receive)
  assert.deepEqual(preview.releases, offer.releases)
  const { output } = await unpackBlueprint(...receive, preview.review)
  const received = (await openCatalog(output)).packages.get(project)
  assert.equal(received.sha256, entry.sha256)
  assert.deepEqual(received.manifest, root)
  return output
}

async function configure(policy) {
  const catalog = await openCatalog(policy)
  assert.deepEqual(catalog.policy.providers, {})
  const { manifest } = makeDraft(catalog, project, 'partner/workspace@1.0.0')
  await assert.rejects(compose(catalog, manifest), /Provider denied/)
  await write(path('workspace.json'), manifest)
  const local = await read(policy)
  const adapter = join(runtime, 'examples/projects/provider.mjs')
  const sha256 = sha(await readFile(adapter))
  for (const [name, readOp, writeOp] of [
    ['forge/git', 'revision#current'],
    ['forge/tickets', 'queue#recent', 'queue#open'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
  ]) {
    const item = catalog.packages.get(name + '@1.0.0')
    const readOnly = ['forge/' + readOp]
    local.providers[name] = {
      runner: 'node',
      file: adapter,
      sha256,
      packages: [name],
      releases: [item.sha256],
      durableApply: [name],
      readOnly,
      actions: writeOp ? [...readOnly, 'forge/' + writeOp] : readOnly,
      flows: Object.values(item.manifest.requires || {}),
      ...(name === 'forge/git' && { secretFiles: { REPOSITORY: path('repo.path') } }),
    }
  }
  const active = join(dirname(policy), 'approved.json')
  await write(active, local)
  function account(tokenEnv, permissions, actions = []) {
    return {
      tokenEnv,
      projects: { review: { permissions: ['catalog', 'plan', ...permissions], actions } },
    }
  }
  await write(path('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      review: {
        policy: active,
        root: 'workspace.json',
        trustedLocal: true,
        dualControl: true,
        protectDeliveries: true,
        routes: {
          'imported/repo.head.changed->imported/desk.queue.open': 'review',
          'imported/desk.queue.created->imported/desk.channel.post': 'review',
        },
      },
    },
    identities: {
      planner: account('PLANNER', []),
      operator: account(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status'],
        [
          'imported.queue.recent',
          'imported.channel.recent',
          'imported/desk.queue.open',
          'imported/desk.channel.post',
        ],
      ),
    },
  })
}

async function waiting(call, planner, name, commit) {
  const jobs = (await call('deliverypage', { status: 'waiting' })).items
  assert.equal(jobs.length, 1)
  const [{ id, name: rule, input }] = jobs
  assert.equal(rule, 'imported/' + name)
  assert.equal(input.commit, commit)
  await call('decide', { id, decision: 'approve' }, planner, 403)
  assert.deepEqual(await call('dispatch'), [])
  return id
}

async function approve(call, id) {
  await call('decide', { id, decision: 'approve' })
  assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
  await call('reconcile')
}

const recent = async (call, port) =>
  (await call('invoke', { id: 'imported', port, action: 'recent', input: {} })).output

try {
  const authorPolicy = await receiveDesk()
  const operatorPolicy = await shareProject(authorPolicy)
  await configure(operatorPolicy)
  const commit = await testedCommit(context)
  const ticket = { project: 'werkstatt', commit, number: 1 }
  const notice = await withHub(context, 'hub.json', async ({ api, planner }) => {
    const call = api('review')
    const { root } = await call('workspace', {}, planner)
    const { review } = await call('plan', { root, propose: true }, planner)
    const result = await call('apply', { review })
    assert.equal(result.outputs.head.commit, commit)
    const pending = await waiting(call, planner, 'review', commit)
    assert.deepEqual(await recent(call, 'queue'), [])
    await approve(call, pending)
    assert.deepEqual(await recent(call, 'queue'), [ticket])
    return waiting(call, planner, 'notify', commit)
  })
  await withHub(context, 'hub.json', async ({ api, planner }) => {
    const call = api('review')
    assert.equal(await waiting(call, planner, 'notify', commit), notice)
    assert.deepEqual(await recent(call, 'queue'), [ticket])
    assert.deepEqual(await recent(call, 'channel'), [])
    await approve(call, notice)
    const [message] = await recent(call, 'channel')
    assert.equal(message.text, 'werkstatt · Review ticket #1 opened for commit ' + commit + '.')
    const next = await testedCommit(context, { previous: commit })
    assert.notEqual(next, commit)
    await call('reconcile')
    const id = await waiting(call, planner, 'review', next)
    await call('decide', { id, decision: 'reject' })
    await call('reconcile')
    assert.deepEqual(await call('dispatch'), [])
    assert.deepEqual(await recent(call, 'queue'), [ticket])
    assert.deepEqual(await recent(call, 'channel'), [message])
    const status = await call('status')
    assert.equal(status.length, 3)
    assert(status.every((r) => r.healthy))
  })
  console.log(
    JSON.stringify({
      desk,
      project,
      signers: 2,
      approvals: 2,
      waitingAcrossRestart: true,
      rejected: 1,
      tickets: 1,
      notices: 1,
    }),
  )
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
