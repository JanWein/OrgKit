// SPDX-License-Identifier: MIT
// Copyright (c) 2026 OrgKit contributors
// Adapted from the OrgKit project-lab example for forge/commit-status@1.0.0.
// The operator owns the absolute report path. Use durableApply for werkstatt/bericht.
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs'
import { isAbsolute } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const storage = 'bericht.sqlite'
const limit = 4096
const creator = 'local-ci'
const context = 'project/verify'

function requireValid(value) {
  if (!value) throw Error()
}

function observe({ project, commit }) {
  const file = process.env.ORGKIT_SECRET_REPORT
  if (!file || !isAbsolute(file)) return 'unverified'
  if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(file)) return 'unverified'
  try {
    const stat = lstatSync(file, { bigint: true })
    if (!stat.isFile() || stat.size > limit) return 'unverified'
    // Reject links and special files. Check the opened file too in case a
    // writer replaced it between inspection and open. Read one extra byte.
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
    const fd = openSync(file, flags)
    const bytes = Buffer.alloc(limit + 1)
    let size
    try {
      const opened = fstatSync(fd, { bigint: true })
      if (
        !opened.isFile() ||
        opened.dev !== stat.dev ||
        opened.ino !== stat.ino ||
        opened.size !== stat.size
      )
        return 'unverified'
      size = readSync(fd, bytes)
      if (size !== Number(stat.size)) return 'unverified'
    } finally {
      closeSync(fd)
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
    const report = JSON.parse(text)
    // Every JSON member requires a literal colon, even for escaped keys.
    // Exactly five separators and five distinct required fields exclude
    // duplicates. None of the permitted strings can contain a literal colon.
    if (
      text.split(':').length === 6 &&
      report !== null &&
      typeof report === 'object' &&
      !Array.isArray(report) &&
      Object.keys(report).length === 5 &&
      report.project === project &&
      report.commit === commit &&
      report.context === context &&
      report.creator === creator &&
      ['pending', 'failure', 'success'].includes(report.state)
    )
      return report.state
    return 'unverified'
  } catch (error) {
    return error.code === 'ENOENT' ? 'missing' : 'unverified'
  }
}

function result({ project, revision, state }) {
  return { project, commit: revision, creator, context, state }
}

function apply(db, request) {
  const { operationId } = request
  const head = request.dependencies.head
  requireValid(Object.keys(head).length === 2)
  const { project, commit } = head
  requireValid(typeof operationId === 'string' && /^[a-f0-9-]{36}$/.test(operationId))
  requireValid(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  requireValid(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
  const lookup = db.prepare('SELECT * FROM checks WHERE operation=?')
  db.exec('BEGIN IMMEDIATE')
  let row = lookup.get(operationId)
  if (row) {
    // Replay the original response after a lost acknowledgment without
    // consulting a newer report or moving the current observation backwards.
    requireValid(row.project === project && row.revision === commit)
  } else {
    const state = observe({ project, commit })
    const passed = db.prepare('SELECT 1 FROM checks WHERE project=? AND revision=? AND emitted=1')
    const emit = state === 'success' && !passed.get(project, commit)
    db.prepare('INSERT INTO checks(operation,project,revision,state,emitted) VALUES(?,?,?,?,?)').run(
      operationId,
      project,
      commit,
      state,
      Number(emit),
    )
    row = lookup.get(operationId)
  }
  db.exec('COMMIT')
  return {
    outputs: { result: result(row) },
    events: row.emitted ? [{ port: 'result', event: 'passed', data: { project, commit } }] : [],
    summary: row.state,
  }
}

function main(request) {
  requireValid(request.apiVersion === 'orgkit/provider-v1' && request.package === 'werkstatt/bericht')
  if (request.op === 'destroy') {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(storage + suffix, { force: true })
    return {}
  }
  if (request.op === 'status' && !existsSync(storage)) return { healthy: false }
  const db = new DatabaseSync(storage, { readOnly: request.op !== 'apply' })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    if (request.op === 'apply') {
      db.exec(
        `CREATE TABLE IF NOT EXISTS checks(
          seq INTEGER PRIMARY KEY, operation TEXT UNIQUE NOT NULL, project TEXT NOT NULL,
          revision TEXT NOT NULL, state TEXT NOT NULL, emitted INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS one_pass ON checks(project,revision) WHERE emitted=1;`,
      )
      return apply(db, request)
    }
    const latest = db.prepare('SELECT * FROM checks ORDER BY seq DESC LIMIT 1').get()
    requireValid(latest)
    if (request.op === 'status') return { healthy: latest.state !== 'unverified', summary: latest.state }
    requireValid(
      request.op === 'invoke' &&
        request.port === 'result' &&
        request.action === 'current' &&
        request.input &&
        typeof request.input === 'object' &&
        !Array.isArray(request.input) &&
        Object.keys(request.input).length === 0,
    )
    return { output: result(latest) }
  } finally {
    db.close()
  }
}

try {
  const reply = main(JSON.parse(readFileSync(0, 'utf8')))
  process.stdout.write(JSON.stringify({ ok: true, ...reply }))
} catch {
  process.stdout.write(JSON.stringify({ ok: false, error: 'Check the local request and storage' }))
}
