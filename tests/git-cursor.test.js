// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { executeLocal } from '../core/execute.js'
import { read } from '../core/io.js'
import { validateManifest } from '../core/schema.js'
import { scratch } from './support.js'

const file = resolve('examples/git-cursor/provider.mjs')
const current = { op: 'invoke', port: 'head', action: 'current', input: {} }
const status = { op: 'status' }
const project = 'Billing'
const head = (commit) => ({ project, commit })
const apply = (prior) => ({
  op: 'apply',
  operationId: randomUUID(),
  priorOperationId: prior?.operationId ?? null,
  previousVersion: prior ? '1.0.0' : null,
  inputs: { project },
  dependencies: {},
})

// Each synthetic branch names a test observation. Import even the long history
// in one process. Changing HEAD in the fixture never needs a checkout or reset.
function commit(branch, mark, ...parents) {
  const message = String(mark)
  return [
    'commit refs/heads/' + branch,
    'mark :' + mark,
    'committer OrgKit <test@example.invalid> 1700000000 +0000',
    'data ' + message.length,
    message,
    ...parents.map((p, i) => (i ? 'merge :' : 'from :') + p),
    '',
    '',
  ].join('\n')
}

// start and side fork at base. Only next lies between start and the merge
// on main's first-parent chain. A general ancestry check also accepts side.
const graph =
  commit('base', 1) +
  commit('start', 2, 1) +
  commit('side', 3, 1) +
  commit('next', 4, 2) +
  commit('main', 5, 4, 3)

async function fixture(t, history = graph) {
  const base = await scratch(t)
  const repo = resolve(base, 'private checkout')
  const store = resolve(base, 'state')
  await mkdir(repo)
  await mkdir(store)
  const git = (args, input) =>
    execFileSync('git', args, {
      cwd: repo,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
      input,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: base,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  git(['init', '--quiet', '--template=', '--initial-branch=start'])
  git(['fast-import', '--quiet'], history)
  const point = (branch) => git(['symbolic-ref', 'HEAD', 'refs/heads/' + branch])
  const sha = (branch) => git(['rev-parse', '--verify', branch + '^{commit}'])
  const call = (request, path = repo) =>
    executeLocal(
      { runner: 'node', file, paths: { REPOSITORY: path } },
      {
        apiVersion: 'orgkit/provider-v1',
        package: 'forge/git-cursor',
        version: '1.0.0',
        id: 'engineering/repo',
        ...request,
      },
      store,
    )
  return { base, repo, store, git, point, sha, call }
}

function observed(result, commit, changed = true) {
  assert.deepEqual(result.outputs, { head: head(commit) })
  assert.deepEqual(
    result.events,
    changed ? [{ port: 'head', event: 'changed', data: head(commit) }] : [],
  )
}

test('the Git cursor observes the starting tip and then one first-parent commit per operation', async (t) => {
  const component = await read('examples/git-cursor/git.json')
  validateManifest(component)
  assert.equal(component.name, 'forge/git-cursor')
  assert.equal(component.provider, component.name)
  assert.equal(component.version, '1.0.0')
  assert.deepEqual(component.provides, { head: 'forge/revision@1.0.0' })
  const { call, sha, point, repo, git } = await fixture(t)
  const initial = sha('start'),
    intermediate = sha('next'),
    latest = sha('main')
  assert.equal((await call(status)).healthy, false)
  const first = apply()
  const response = await call(first)
  observed(response, initial)
  assert.equal((await call(status)).healthy, true)
  point('main')
  const draft = resolve(repo, 'draft.txt')
  await writeFile(draft, 'staged')
  git(['add', '--', 'draft.txt'])
  await writeFile(draft, 'unsaved')
  const lag = await call(status)
  assert.equal(lag.healthy, false)
  assert.match(lag.summary, /\b2\b/)
  assert.doesNotMatch(JSON.stringify(lag), /private checkout|[a-f0-9]{40}/)
  assert.deepEqual((await call(current)).output, head(initial))
  assert.deepEqual(await call(first), response)
  const second = apply(first)
  const replay = await call(second)
  observed(replay, intermediate)
  assert.deepEqual(await call(second), replay)
  const third = apply(second)
  observed(await call(third), latest)
  observed(await call(apply(third)), latest, false)
  assert.equal((await call(status)).healthy, true)
  assert.deepEqual((await call(current)).output, head(latest))
  assert.equal(git(['symbolic-ref', 'HEAD']), 'refs/heads/main')
  assert.equal(sha('HEAD'), latest)
  assert.equal(git(['show', ':draft.txt']), 'staged')
  assert.equal(await readFile(draft, 'utf8'), 'unsaved')
})

test('replays bind the checkpoint to the request and original checkout and fail closed on missing state', async (t) => {
  const { base, repo, store, call, sha, point } = await fixture(t)
  const first = apply()
  await assert.rejects(call({ ...first, priorOperationId: undefined }), /operation/i)
  await assert.rejects(call({ ...first, operationId: undefined }), /operation/i)
  await assert.rejects(call({ ...first, override: true }), /invalid/i)
  const result = await call(first)
  const next = apply(first)
  point('main')
  const copy = resolve(base, 'other')
  await cp(repo, copy, { recursive: true })
  await assert.rejects(call(first, copy), /repository/i)
  await assert.rejects(call(next, copy), /repository/i)
  await assert.rejects(call(current, copy), /repository/i)
  await assert.rejects(call({ ...next, id: 'other/repo' }), /resource/i)
  await assert.rejects(call({ op: 'destroy', id: 'other/repo' }), /resource/i)
  await assert.rejects(call({ ...first, inputs: { project: 'Stock' } }), /replay/i)
  await assert.rejects(call({ ...next, inputs: { project: 'Stock' } }), /project/i)
  await assert.rejects(call({ ...first, previousVersion: '1.0.0' }))
  await assert.rejects(call({ ...next, priorOperationId: randomUUID() }), /checkpoint/i)
  await assert.rejects(call(apply()), /checkpoint/i)
  assert.deepEqual(await call(first), result)
  observed(await call(next), sha('next'))
  await assert.rejects(call({ ...next, priorOperationId: randomUUID() }), /replay/i)
  await assert.rejects(call(first), /checkpoint/i)
  const unrelated = resolve(store, 'other.txt')
  await writeFile(unrelated, 'keep')
  await call({ op: 'destroy' })
  await call({ op: 'destroy' })
  assert.equal(await readFile(unrelated, 'utf8'), 'keep')
  assert.equal((await call(status)).healthy, false)
  await assert.rejects(call(apply(next)), /missing/i)
  await assert.rejects(call(current), /missing/i)
  assert.equal(sha('HEAD'), sha('main'))
})

test('the Git cursor rejects a rewind, a fork and an apparent ancestor through a second parent', async (t) => {
  const { point, call, sha } = await fixture(t)
  point('side')
  const first = apply()
  const result = await call(first)
  observed(result, sha('side'))
  const next = apply(first)
  for (const ref of ['base', 'next', 'main']) {
    point(ref)
    await assert.rejects(call(next), /first-parent/)
  }
  point('side')
  assert.deepEqual(await call(first), result)
  observed(await call(next), sha('side'), false)
})

test('a shallow boundary, graft or replacement cannot redefine the observed ancestry', async (t) => {
  const { call, repo, git, sha, point } = await fixture(t)
  const first = apply()
  observed(await call(first), sha('start'))
  point('main')
  const next = apply(first)
  const base = sha('base')
  // Even a boundary older than the cursor must not pass as a complete clone.
  await mkdir(resolve(repo, '.git/info'), { recursive: true })
  for (const [name, reason] of [
    ['shallow', /shallow/i],
    ['info/grafts', /graft/i],
  ]) {
    const path = resolve(repo, '.git', name)
    await writeFile(path, base + '\n')
    await assert.rejects(call(next), reason)
    await unlink(path)
  }
  const main = sha('main')
  git(['replace', main, sha('next')])
  await assert.rejects(call(next), /replacement/i)
  git(['replace', '-d', main])
  observed(await call(next), sha('next'))
})

test('unseen history beyond 1024 commits cannot silently advance or truncate the Git cursor', async (t) => {
  let history = commit('start', 1) + commit('next', 2, 1)
  for (let i = 3; i <= 1025; i++) history += commit('limit', i, i - 1)
  history += commit('overflow', 1026, 1025)
  const { point, call, sha } = await fixture(t, history)
  const first = apply()
  observed(await call(first), sha('start'))
  const next = apply(first)
  point('overflow')
  await assert.rejects(call(next), /1024/)
  point('limit')
  observed(await call(next), sha('next'))
})
