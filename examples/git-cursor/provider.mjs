// SPDX-License-Identifier: MIT
// One private SQLite database per reader. Git is only queried, never checked out.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const file = 'cursor.sqlite'
const limit = 1024
const uuid = (id) =>
  typeof id === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
const oid = (id) => typeof id === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const exact = (obj, ...fields) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === fields.length &&
  fields.every((k) => Object.hasOwn(obj, k))

class CursorError extends Error {}
function check(condition, message = 'Invalid Git cursor request') {
  if (!condition) throw new CursorError(message)
}

function directory(path) {
  const resolved = realpathSync.native(path)
  const stat = statSync(resolved, { bigint: true })
  check(stat.isDirectory(), 'Expected a Git directory')
  return [resolved, String(stat.dev), String(stat.ino)]
}

function checkout(observe) {
  const path = process.env.ORGKIT_SECRET_REPOSITORY
  check(path && isAbsolute(path), 'An absolute Git checkout path is required')
  const root = directory(path)
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.commitGraph=false', ...args], {
      cwd: root[0],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_NO_REPLACE_OBJECTS: '1',
        GIT_GRAFT_FILE: '/dev/null',
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0',
      },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 3500,
      maxBuffer: 128 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).replace(/\r?\n$/, '')
  // Capture the tip once. Replaying a held observation never resolves a newer tip.
  const rows = git(
    'rev-parse',
    '--path-format=absolute',
    '--show-toplevel',
    '--absolute-git-dir',
    '--git-common-dir',
    '--is-shallow-repository',
    ...(observe ? ['--verify', 'HEAD^{commit}'] : []),
  ).split(/\r?\n/)
  const [worktree, gitDir, common, shallow, tip] = rows
  check(
    rows.length === (observe ? 5 : 4) && realpathSync.native(worktree) === root[0],
    'Select the root of a local Git checkout',
  )
  check(shallow === 'false', 'A complete, non-shallow Git history is required')
  check(!existsSync(join(common, 'info', 'grafts')), 'Git ancestry grafts are unsupported')
  check(
    !git('for-each-ref', '--count=1', '--format=%(refname)', 'refs/replace/'),
    'Git replacement refs are unsupported',
  )
  if (observe) check(oid(tip), 'Expected a Git commit')
  const identity = hash([root, directory(gitDir), directory(common)])
  function next(cursor) {
    if (!cursor || tip === cursor) return { commit: tip, pending: 0 }
    // Include the cursor itself in the bound. A merge's second parent cannot
    // prove continuity of the first-parent stream.
    const chain = git('rev-list', '--first-parent', '--max-count=' + (limit + 1), tip, '--').split(
      /\r?\n/,
    )
    const pending = chain.indexOf(cursor)
    check(
      chain[0] === tip && chain.every(oid) && pending > 0 && pending <= limit,
      'Git cursor is outside the last 1024 first-parent commits. Check for rewrites or missing history.',
    )
    return { commit: chain[pending - 1], pending }
  }
  return { identity, next }
}

function apply(db, req, prior, repo) {
  const {
    operationId,
    priorOperationId,
    previousVersion,
    inputs: { project },
  } = req
  const request = hash([operationId, priorOperationId, previousVersion, project])
  if (prior?.operation === operationId) {
    check(request === prior.request, 'Git cursor replay request changed')
    return JSON.parse(prior.result)
  }
  check(
    priorOperationId === (prior?.operation ?? null),
    'Git cursor checkpoint mismatch. Restore paired stores.',
  )
  const old = prior && JSON.parse(prior.result).outputs.head
  check(!prior || (old.project === project && oid(old.commit)), 'Git cursor project or state changed')
  const { commit } = repo.next(old?.commit)
  const head = { project, commit }
  const result = {
    outputs: { head },
    events: commit === old?.commit ? [] : [{ port: 'head', event: 'changed', data: head }],
  }
  db.prepare('INSERT OR REPLACE INTO cursor VALUES(1,?,?,?,?,?)').run(
    req.id,
    repo.identity,
    operationId,
    request,
    JSON.stringify(result),
  )
  return result
}

function main(req) {
  const { op, priorOperationId, operationId } = req
  check(
    req.apiVersion === 'orgkit/provider-v1' &&
      req.package === 'forge/git-cursor' &&
      req.version === '1.0.0' &&
      typeof req.id === 'string' &&
      /^[a-z][a-z0-9-]{0,47}(\/[a-z][a-z0-9-]{0,47}){0,23}$/.test(req.id),
  )
  if (op === 'destroy') {
    // Teardown can be offline. Never delete another reader's checkpoint.
    if (existsSync(file) && statSync(file).size) {
      const db = new DatabaseSync(file)
      try {
        const row = db.prepare('SELECT resource FROM cursor WHERE slot=1').get()
        check(row?.resource === req.id, 'Git cursor resource changed')
      } finally {
        db.close()
      }
    }
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true })
    return {}
  }
  if (op === 'apply') {
    check(
      uuid(operationId) &&
        (priorOperationId === null || uuid(priorOperationId)) &&
        operationId !== priorOperationId,
      'Git cursor requires a durable operation ID and a prior operation ID or initial null',
    )
    check(
      exact(
        req,
        'apiVersion',
        'id',
        'package',
        'version',
        'op',
        'operationId',
        'priorOperationId',
        'previousVersion',
        'inputs',
        'dependencies',
      ) && req.previousVersion === (priorOperationId === null ? null : req.version),
    )
    check(
      exact(req.inputs, 'project') &&
        typeof req.inputs.project === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(req.inputs.project) &&
        exact(req.dependencies),
    )
  } else if (op === 'invoke') check(req.port === 'head' && req.action === 'current' && exact(req.input))
  else check(op === 'status')
  if (!existsSync(file)) {
    if (op === 'status') return { healthy: false }
    check(op === 'apply' && priorOperationId === null, 'Missing Git cursor. Restore paired stores.')
  }
  const db = new DatabaseSync(file, { readOnly: op !== 'apply' })
  try {
    if (op === 'apply') {
      db.exec('BEGIN IMMEDIATE')
      db.exec(
        'CREATE TABLE IF NOT EXISTS cursor(slot INTEGER PRIMARY KEY CHECK(slot=1), resource TEXT NOT NULL, repository TEXT NOT NULL, operation TEXT NOT NULL, request TEXT NOT NULL, result TEXT NOT NULL)',
      )
    }
    const prior = db.prepare('SELECT * FROM cursor WHERE slot=1').get()
    const repo = checkout(op === 'status' || (op === 'apply' && operationId !== prior?.operation))
    check(
      !prior || (prior.resource === req.id && prior.repository === repo.identity),
      'Git cursor repository or resource changed',
    )
    if (op === 'apply') {
      const result = apply(db, req, prior, repo)
      db.exec('COMMIT')
      return result
    }
    check(prior, 'Missing Git cursor')
    const head = JSON.parse(prior.result).outputs.head
    if (op === 'invoke') return { output: head }
    const { pending } = repo.next(head.commit)
    return {
      healthy: !pending,
      summary: pending === 1 ? '1 commit pending' : pending + ' commits pending',
    }
  } finally {
    db.close()
  }
}

try {
  console.log(JSON.stringify({ ok: true, ...main(JSON.parse(readFileSync(0, 'utf8'))) }))
} catch (error) {
  const message =
    error instanceof CursorError
      ? error.message
      : 'Check Git checkout, local history and cursor database'
  console.log(JSON.stringify({ ok: false, error: message }))
}
