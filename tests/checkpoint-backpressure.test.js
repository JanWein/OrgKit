// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { routeBindings } from '../core/delivery.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { activateRoutes, jobs } from '../core/workflows.js'
import { scratch } from './support.js'

// Interrupt the consumer on its first reconciliation, after the runtime has
// journaled its request. Record every attempt, including the failed one.
const consumer = String.raw`
import { appendFileSync, readFileSync } from 'node:fs'
const request = JSON.parse(readFileSync(0, 'utf8'))
const file = new URL('./calls', import.meta.url)
appendFileSync(file, JSON.stringify(request) + '\n')
if (readFileSync(file, 'utf8').trim().split('\n').length === 2)
  console.log(JSON.stringify({ ok: false, error: 'Consumer interrupted' }))
else console.log(JSON.stringify({ ok: true, outputs: { queue: { opened: 0 } } }))
`

test('rejecting a review cannot advance a held source under a pending consumer operation', async (t) => {
  const base = await scratch(t)
  const path = (name) => resolve(base, name)
  const state = path('state')
  const repo = path('git')
  await mkdir(state)
  await mkdir(repo)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: repo,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: base,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
  const commit = (name) => {
    git(
      '-c',
      'user.name=OrgKit',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--no-gpg-sign',
      '--allow-empty',
      '-qm',
      name,
    )
    return { project: 'Billing', commit: git('rev-parse', 'HEAD') }
  }
  const first = commit('A')
  const location = path('registry')
  const { publicKey, privateKey } = await keygen(path('forge'))
  for (const file of [
    'git-cursor/git',
    'projects/catalog/revision',
    'projects/catalog/queue',
    'projects/catalog/tickets',
  ]) {
    await publish(await read('examples/' + file + '.json'), location, privateKey)
  }
  await writeFile(path('repo.path'), repo)
  await writeFile(path('consumer.mjs'), consumer)
  const provider = resolve('examples/git-cursor/provider.mjs')
  const source = 'forge/git-cursor'
  const target = 'forge/tickets'
  await write(path('policy.json'), {
    sources: { forge: { location, publicKey } },
    providers: {
      [source]: {
        runner: 'node',
        file: provider,
        sha256: sha(await readFile(provider)),
        packages: [source],
        secretFiles: { REPOSITORY: 'repo.path' },
        durableApply: [source],
        checkpointSources: [source],
      },
      [target]: {
        runner: 'node',
        file: 'consumer.mjs',
        sha256: sha(consumer),
        packages: [target],
        durableApply: [target],
        actions: ['forge/queue#open'],
      },
    },
  })
  const catalog = await openCatalog(path('policy.json'))
  const action = 'tracker.queue.open'
  const plan = await compose(catalog, {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/billing',
    version: '1.0.0',
    title: 'Billing',
    nodes: {
      repo: { use: source + '@1.0.0', inputs: { project: first.project } },
      tracker: { use: target + '@1.0.0', bindings: { head: 'repo.head' } },
    },
    workflows: { review: { on: 'repo.head.changed', invoke: action, approval: true } },
    provides: { head: 'forge/revision@1.0.0' },
    exports: { head: 'repo.head' },
  })
  const rules = plan.workflows
  const scope = { actions: [action] }
  const engine = () => runtime(catalog, state, rules)
  const reconcile = () => engine().apply(plan, { reconcile: true })
  const calls = async () => (await readFile(path('calls'), 'utf8')).trim().split('\n').map(JSON.parse)
  activateRoutes(state, routeBindings(plan, catalog))
  const queue = jobs(state)
  try {
    const { review } = await engine().plan(plan)
    await engine().apply(plan, { review })
    const [job] = queue.list(scope, rules)
    assert.equal(job.status, 'waiting')
    assert.deepEqual(job.input, first)
    const second = commit('B')
    await assert.rejects(reconcile(), /Consumer interrupted/)
    const [original, interrupted] = await calls()
    assert.deepEqual(interrupted.dependencies.head, first)
    assert.match(interrupted.operationId, /^[a-f0-9-]{36}$/)
    assert.notEqual(interrupted.operationId, original.operationId)
    const journal = await read(resolve(state, 'state.json'))
    const pending = journal.resources.find((r) => r.id === 'tracker')
    assert.equal(pending.phase, 'pending')
    assert.equal(pending.operationId, interrupted.operationId)

    queue.decide(job.id, 'reject', 'operator', scope, rules)
    assert.deepEqual((await reconcile()).outputs.head, first)
    assert.deepEqual((await calls())[2], interrupted)
    assert.deepEqual(queue.counts(), { rejected: 1 })

    assert.deepEqual((await reconcile()).outputs.head, second)
    const advanced = (await calls())[3]
    assert.notEqual(advanced.operationId, interrupted.operationId)
    assert.deepEqual(advanced.dependencies.head, second)
    assert.deepEqual(queue.counts(), { rejected: 1, waiting: 1 })
    assert.deepEqual(queue.list(scope, rules)[0].input, second)
    assert.deepEqual(
      (await engine().events()).items.map((e) => e.data),
      [first, second],
    )
  } finally {
    queue.close()
  }
})
