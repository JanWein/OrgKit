// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { adapterFiles } from '../core/adapter-files.js'
import { treeDigest } from '../core/artifacts.js'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, sha, write } from '../core/io.js'
import { keygen, publish } from '../core/registry.js'
import { scratch } from './support.js'

const tracker = 'forge/tickets'
const history = 'records/ticket-history@1.0.0'

async function setup(t, base) {
  const path = (name) => resolve(base, name)
  const checkout = path('git')
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: checkout,
      windowsHide: true,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: checkout,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  await mkdir(checkout)
  git('init', '--quiet', '--template=', '--initial-branch=main')
  await writeFile(path('checkout.path'), checkout)
  function commit(message) {
    git(
      '-c',
      'user.name=OrgKit',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '--allow-empty',
      '-qm',
      message,
    )
    return { project: 'engineering', commit: git('rev-parse', 'HEAD') }
  }

  const sources = {}
  const releases = {}
  for (const ns of ['forge', 'records']) {
    const { publicKey, privateKey } = await keygen(path(ns))
    const location = path('registry-' + ns)
    sources[ns] = { publicKey, location }
    const manifests =
      ns === 'records'
        ? [await read('examples/ticket-history/history.json')]
        : await Promise.all(
            ['revision', 'queue', 'channel', 'git', 'channel-log', 'tickets'].map((name) =>
              read('examples/projects/catalog/' + name + '.json'),
            ),
          )
    if (ns === 'forge') {
      const old = manifests.find((m) => m.name === tracker)
      manifests.push({ ...old, version: '1.1.0', provides: { ...old.provides, history } })
    }
    for (const m of manifests) {
      const { sha256 } = await publish(m, location, privateKey)
      releases[m.name + '@' + m.version] = sha256
    }
  }
  const file = resolve('examples/projects/provider.mjs')
  const sha256 = sha(await readFile(file))
  const inventoryRoot = path('history')
  await mkdir(inventoryRoot)
  const files = await adapterFiles('node', {
    name: tracker,
    actions: { queue: ['open', 'recent'], history: [] },
    events: { queue: ['created'], history: [] },
  })
  files['handlers.mjs'] = await readFile('examples/ticket-history/handlers.mjs')
  for (const [name, bytes] of Object.entries(files)) await writeFile(resolve(inventoryRoot, name), bytes)
  const grant = (name, read, write) => ({
    runner: 'node',
    file,
    sha256,
    packages: [name],
    releases: [releases[name + '@1.0.0']],
    durableApply: [name],
    readOnly: [read],
    actions: write ? [read, write] : [read],
  })
  const providers = {
    'forge/git': {
      ...grant('forge/git', 'forge/revision#current'),
      secretFiles: { REPOSITORY: 'checkout.path' },
    },
    [tracker]: grant(tracker, 'forge/queue#recent', 'forge/queue#open'),
    'forge/channel-log': grant('forge/channel-log', 'forge/channel#recent', 'forge/channel#post'),
  }
  await write(path('original.json'), { sources, providers })
  Object.assign(providers[tracker], {
    file: resolve(inventoryRoot, 'adapter.mjs'),
    sha256: sha(files['adapter.mjs']),
    inventoryRoot,
    inventory: await treeDigest(inventoryRoot),
    releases: [releases[tracker + '@1.1.0']],
    migrate: [history],
  })
  await write(path('upgraded.json'), { sources, providers })

  const next = await read('examples/ticket-history/engineering.json')
  const original = structuredClone(next)
  original.nodes.tracker.use = tracker + '@1.0.0'
  function identity(permissions, actions = []) {
    const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
    process.env[tokenEnv] = randomBytes(32).toString('hex')
    t.after(() => {
      delete process.env[tokenEnv]
    })
    return { tokenEnv, projects: { demo: { permissions, actions } } }
  }
  const identities = {
    planner: identity(['plan']),
    operator: identity(
      ['deploy', 'history', 'deliveries', 'reconcile'],
      ['tracker.queue.open', 'tracker.queue.recent', 'team.channel.post', 'team.channel.recent'],
    ),
  }
  async function launch(root, run) {
    const policy = root === original ? 'original.json' : 'upgraded.json'
    const config = path('hub.json')
    await write(path('root.json'), root)
    await write(config, {
      apiVersion: 'orgkit/hub-v1',
      storage: 'control',
      identities,
      projects: {
        demo: {
          policy,
          root: 'root.json',
          trustedLocal: true,
          dualControl: true,
          protectDeliveries: true,
          routes: {
            'repo.head.changed->tracker.queue.open': 'review',
            'tracker.queue.created->team.channel.post': 'review',
          },
        },
      },
    })
    const server = await hub(config)
    try {
      const url = 'http://127.0.0.1:' + server.address().port
      const planner = client(url, 'demo', identities.planner.tokenEnv)
      const operator = client(url, 'demo', identities.operator.tokenEnv)
      const propose = () => planner('plan', { root, propose: true, upgrade: root === next })
      const apply = ({ review }) => operator('apply', { review })
      const recent = async (id, port) =>
        (await operator('invoke', { id, port, action: 'recent', input: {} })).output
      await run({ operator, propose, apply, recent })
    } finally {
      await new Promise((done) => server.close(done))
    }
  }
  return { original, next, commit, launch }
}

async function waiting(operator, target, input) {
  const jobs = (await operator('deliveries')).filter((j) => j.status === 'waiting')
  assert.equal(jobs.length, 1)
  const [job] = jobs
  assert.equal(job.target, target)
  assert.deepEqual(job.input, input)
  assert.equal(job.obsolete, false)
  return job.id
}

async function approve(operator, id) {
  await operator('decide', { id, decision: 'approve' })
  assert.deepEqual(await operator('dispatch', {}), [{ id, status: 'done' }])
}

test('a protected in-place ticket upgrade preserves the waiting notice and the original SQLite receipts', async (t) => {
  const base = await scratch(t)
  const { original, next, launch, commit } = await setup(t, base)
  const project = resolve(base, 'control/project-demo')
  const state = () => read(resolve(project, 'state.json'))
  const first = commit('First')
  const ticket = { ...first, number: 1 }
  const notice = ({ project, commit, number }) =>
    project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
  let pending
  await launch(original, async ({ operator, propose, apply }) => {
    assert.equal((await apply(await propose())).revision, 1)
    await approve(operator, await waiting(operator, 'tracker.queue.open', first))
    await operator('reconcile', {})
    pending = await waiting(operator, 'team.channel.post', { ...ticket, text: notice(ticket) })
  })
  const before = await state()
  const old = before.resources.find((r) => r.id === 'tracker')
  assert.equal(old.version, '1.0.0')
  const database = resolve(project, 'resources', old.key, 'project.sqlite')
  const bytes = await readFile(database)
  await launch(next, async ({ operator, propose, apply }) => {
    const proposal = await propose()
    const [review] = await operator('proposals')
    assert.equal(review.review, proposal.review)
    assert.deepEqual(review.deliveryImpact, [
      {
        name: 'notify',
        target: 'team.channel.post',
        change: 'changed',
        counts: { waiting: 1 },
        attempted: 0,
      },
    ])
    await assert.rejects(apply(proposal), /Resolve or reject outstanding deliveries/)
    const log = await operator('history')
    assert.equal(log.revisions.length, 1)
    assert.ok(!log.paused)
    assert.deepEqual(await state(), before)
    assert.deepEqual(await readFile(database), bytes)
  })
  await launch(original, async ({ operator }) => {
    assert.equal(
      await waiting(operator, 'team.channel.post', { ...ticket, text: notice(ticket) }),
      pending,
    )
    await approve(operator, pending)
  })
  const messages = [{ text: notice(ticket), reference: 'local-' + pending }]
  const tickets = [ticket]
  await launch(next, async ({ operator, propose, apply, recent }) => {
    const proposal = await propose()
    assert.equal(proposal.changes.find((item) => item.id === 'tracker').operation, 'update')
    assert.equal((await apply(proposal)).revision, 2)
    const changed = (await state()).resources.find((r) => r.id === 'tracker')
    assert.equal(changed.key, old.key)
    assert.equal(changed.version, '1.1.0')
    assert.deepEqual(await recent('tracker', 'queue'), tickets)
    assert.deepEqual(await recent('team', 'channel'), messages)
    const second = commit('Second')
    await operator('reconcile', {})
    await approve(operator, await waiting(operator, 'tracker.queue.open', second))
    await operator('reconcile', {})
    const opened = { ...second, number: 2 }
    tickets.unshift(opened)
    const text = notice(opened)
    const id = await waiting(operator, 'team.channel.post', { ...opened, text })
    await approve(operator, id)
    messages.unshift({ text, reference: 'local-' + id })
  })
  await launch(next, async ({ operator, recent }) => {
    await operator('reconcile', {})
    assert.deepEqual(await operator('dispatch', {}), [])
    const jobs = await operator('deliveries')
    assert.equal(jobs.length, 4)
    assert(jobs.every((job) => job.status === 'done' && job.attempts === 1))
    assert.deepEqual(await recent('tracker', 'queue'), tickets)
    assert.deepEqual(await recent('team', 'channel'), messages)
  })
})
