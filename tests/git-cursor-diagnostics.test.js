// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { scratch } from './support.js'

const provider = resolve('examples/git-cursor/provider.mjs')
const project = 'private-project'
const id = 'private-team/private-reader'
const current = { op: 'invoke', port: 'head', action: 'current', input: {} }

async function setup(t) {
  const base = await scratch(t)
  const repo = resolve(base, 'private-repository')
  const store = resolve(base, 'private-store')
  await mkdir(repo)
  await mkdir(store)
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: base,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, windowsHide: true, encoding: 'utf8', env }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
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
    return { project, commit: git('rev-parse', 'HEAD') }
  }

  // Exercise the standalone wire response, including stderr. Only the child
  // loses its Git search path. The parent still has a real checkout and SQLite.
  const secret = randomUUID()
  const first = {
    op: 'apply',
    inputs: { project },
    dependencies: {},
    operationId: randomUUID(),
    priorOperationId: null,
    previousVersion: null,
  }
  const next = {
    ...first,
    operationId: randomUUID(),
    priorOperationId: first.operationId,
    previousVersion: '1.0.0',
  }
  function call(body, path = env.PATH) {
    const request = {
      apiVersion: 'orgkit/provider-v1',
      id,
      package: 'forge/git-cursor',
      version: '1.0.0',
      ...body,
    }
    const child = spawnSync(process.execPath, [provider], {
      cwd: store,
      windowsHide: true,
      encoding: 'utf8',
      env: { ...env, PATH: path, ORGKIT_SECRET_REPOSITORY: repo, ORGKIT_SECRET_TOKEN: secret },
      input: JSON.stringify(request),
    })
    assert.equal(child.status, 0)
    const result = JSON.parse(child.stdout)
    if ('error' in result) {
      assert.deepEqual(Object.keys(result).sort(), ['error', 'ok'])
      assert.equal(result.ok, false)
      const diagnostic = result.error + child.stderr
      for (const value of [base, provider, id, project, secret, first.operationId, next.operationId])
        assert(!diagnostic.includes(value), 'Private data in Git cursor diagnostic')
      assert.doesNotMatch(diagnostic, /private-|orgkit-test-|ORGKIT_SECRET|[a-f0-9]{40}/i)
    } else assert.equal(result.ok, true)
    return result
  }
  const before = commit('private-first')
  assert.deepEqual(call(first).outputs.head, before)
  const after = commit('private-second')
  return { base, repo, file: resolve(store, 'cursor.sqlite'), before, after, call, next }
}

test('the Git cursor distinguishes a missing checkout from a missing executable without leaking private data', async (t) => {
  const { base, repo, before, after, call, next } = await setup(t)
  const away = resolve(base, 'offline')
  await rename(repo, away)
  try {
    assert.match(call(next).error, /Git checkout is unavailable/)
  } finally {
    await rename(away, repo)
  }
  assert.match(call(next, '').error, /Git executable unavailable/)
  assert.deepEqual(call(current).output, before)
  assert.deepEqual(call(next).outputs.head, after)
})

test('a busy SQLite checkpoint permits same-operation retry and damaged bytes are never replaced', async (t) => {
  const { file, before, after, call, next } = await setup(t)
  const db = new DatabaseSync(file)
  try {
    db.exec('BEGIN IMMEDIATE')
    assert.match(call(next).error, /Git cursor database busy/)
    db.exec('ROLLBACK')
  } finally {
    db.close()
  }
  assert.deepEqual(call(current).output, before)
  const result = call(next)
  assert.deepEqual(result.outputs.head, after)
  assert.deepEqual(result.events, [{ port: 'head', event: 'changed', data: after }])
  assert.deepEqual(call(next), result)
  const damaged = Buffer.from('private-invalid-sqlite-page'.repeat(12))
  await writeFile(file, damaged)
  assert.match(call(current).error, /Git cursor database damaged/)
  assert.match(call(next).error, /Git cursor database damaged/)
  assert.deepEqual(await readFile(file), damaged)
})

test('status rejects a nonnumeric recovery counter without reflecting stored bytes', async (t) => {
  const { file, call, before, next } = await setup(t)
  const db = new DatabaseSync(file)
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS read_stats(slot INTEGER PRIMARY KEY, recoveries INTEGER NOT NULL)',
    )
    db.exec("INSERT OR REPLACE INTO read_stats VALUES(1,'private-bad-data')")
  } finally {
    db.close()
  }
  assert.match(call({ op: 'status' }).error, /Git cursor database damaged/)
  assert.match(call(next).error, /Git cursor database damaged/)
  assert.deepEqual(call(current).output, before)
  const verify = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(
      verify.prepare('SELECT recoveries FROM read_stats').get().recoveries,
      'private-bad-data',
    )
  } finally {
    verify.close()
  }
})
