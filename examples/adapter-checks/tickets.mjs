// SPDX-License-Identifier: MIT
// Node.js 24 handlers for acme/tickets. Each resource owns its working directory.
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const file = 'tickets.sqlite'
class InvalidRequest extends Error {}

function check(condition) {
  if (!condition) throw new InvalidRequest('Invalid ticket request')
}

function component(request) {
  check(
    request?.package === 'acme/tickets' &&
      request.version === '1.0.0' &&
      !Object.hasOwn(request, 'migration'),
  )
}

function fields(value, ...keys) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
  )
}

function revision(value) {
  fields(value, 'project', 'commit')
  const { project, commit } = value
  check(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  check(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
  return { project, commit }
}

function store(mode, action) {
  try {
    if (mode === 'write' && !existsSync(file)) throw Error()
    const db = new DatabaseSync(file, { readOnly: mode === 'read' })
    try {
      db.exec('PRAGMA busy_timeout=5000')
      db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE')
      const result = action(db)
      db.exec('COMMIT')
      return result
    } finally {
      // Closing rolls back an unfinished transaction, including event flags.
      db.close()
    }
  } catch (error) {
    if (error instanceof InvalidRequest) throw error
    throw Error('Ticket store unavailable')
  }
}

function ticket({ project, revision, number }) {
  return { project, commit: revision, number }
}

export function apply(request) {
  component(request)
  if (Object.hasOwn(request, 'inputs')) fields(request.inputs)
  fields(request.dependencies, 'head')
  const { project, commit } = revision(request.dependencies.head)
  const { operationId } = request
  if (Object.hasOwn(request, 'operationId')) check(typeof operationId === 'string' && operationId)

  return store('create', (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, result TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS observed(project TEXT, revision TEXT, PRIMARY KEY(project, revision));
      CREATE TABLE IF NOT EXISTS tickets(
        number INTEGER PRIMARY KEY, delivery TEXT UNIQUE NOT NULL, project TEXT NOT NULL,
        revision TEXT NOT NULL, emitted INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS pending ON tickets(number) WHERE emitted=0;
    `)
    // A replay can arrive after Git has advanced. It must not observe the
    // newer revision or consume the events waiting for the next operation.
    if (operationId) {
      const prior = db.prepare('SELECT result FROM operations WHERE id=?').get(operationId)
      if (prior) return JSON.parse(prior.result)
    }
    db.prepare('INSERT OR IGNORE INTO observed VALUES(?, ?)').run(project, commit)
    const { opened } = db.prepare('SELECT count(*) AS opened FROM tickets').get()
    const pending = db
      .prepare('SELECT project, revision, number FROM tickets WHERE emitted=0 ORDER BY number LIMIT 100')
      .all()
    const mark = db.prepare('UPDATE tickets SET emitted=1 WHERE number=?')
    const events = pending.map((row) => {
      const data = ticket(row)
      data.text = `${data.project} · Review ticket #${data.number} opened for commit ${data.commit}.`
      mark.run(data.number)
      return { port: 'queue', event: 'created', data }
    })
    const result = { outputs: { queue: { opened } }, events }
    if (operationId)
      db.prepare('INSERT INTO operations VALUES(?, ?)').run(operationId, JSON.stringify(result))
    return result
  })
}

export function invoke(request) {
  component(request)
  check(request.port === 'queue')
  if (request.action === 'recent') {
    fields(request.input)
    return store('read', (db) =>
      db
        .prepare('SELECT project, revision, number FROM tickets ORDER BY number DESC LIMIT 20')
        .all()
        .map(ticket),
    )
  }
  check(request.action === 'open')
  const { delivery } = request
  check(typeof delivery === 'string' && /^[a-f0-9]{64}$/.test(delivery))
  const { project, commit } = revision(request.input)
  return store('write', (db) => {
    const prior = db
      .prepare('SELECT project, revision, number FROM tickets WHERE delivery=?')
      .get(delivery)
    if (prior) {
      check(prior.project === project && prior.revision === commit)
      return ticket(prior)
    }
    check(db.prepare('SELECT 1 FROM observed WHERE project=? AND revision=?').get(project, commit))
    const row = db
      .prepare('INSERT INTO tickets(delivery,project,revision) VALUES(?,?,?)')
      .run(delivery, project, commit)
    return { project, commit, number: row.lastInsertRowid }
  })
}

export function status(request) {
  component(request)
  try {
    return store('read', (db) => {
      const observed = db.prepare('SELECT 1 FROM observed LIMIT 1').get()
      const checks = db.prepare('PRAGMA quick_check').all()
      return { healthy: Boolean(observed) && checks.length === 1 && checks[0].quick_check === 'ok' }
    })
  } catch {
    return { healthy: false }
  }
}

export function destroy(request) {
  component(request)
  // Disconnect while retaining tickets, delivery receipts and operation history.
  return {}
}
