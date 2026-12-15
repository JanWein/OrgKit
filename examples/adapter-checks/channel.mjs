// SPDX-License-Identifier: MIT
// Node.js 24 handlers for acme/channel. Each resource has a local SQLite store.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const file = 'notices.sqlite'

function check(condition) {
  if (!condition) throw Error('Invalid channel request')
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

function component(request) {
  check(
    request?.package === 'acme/channel' &&
      request.version === '1.0.0' &&
      !Object.hasOwn(request, 'migration'),
  )
}

function store(mode, action) {
  check(mode === 'create' || existsSync(file))
  const db = new DatabaseSync(file, { readOnly: mode === 'read' })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    // Serialize the project check, delivery lookup and insert. A failed
    // transaction rolls back when its connection is closed.
    db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE')
    const result = action(db)
    db.exec('COMMIT')
    return result
  } finally {
    db.close()
  }
}

export function apply(request) {
  component(request)
  if (Object.hasOwn(request, 'inputs')) fields(request.inputs)
  fields(request.dependencies, 'queue')
  fields(request.dependencies.queue, 'opened')
  const tickets = request.dependencies.queue.opened
  check(Number.isSafeInteger(tickets) && tickets >= 0)
  const { operationId } = request
  if (Object.hasOwn(request, 'operationId')) check(typeof operationId === 'string' && operationId)

  return store('create', (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS operations(
        id TEXT PRIMARY KEY, tickets INTEGER NOT NULL, messages INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notices(
        sequence INTEGER PRIMARY KEY, delivery TEXT NOT NULL UNIQUE,
        project TEXT NOT NULL, text TEXT NOT NULL, reference TEXT NOT NULL UNIQUE
      );
    `)
    const prior =
      operationId && db.prepare('SELECT tickets,messages FROM operations WHERE id=?').get(operationId)
    const channel = prior ?? {
      tickets,
      messages: db.prepare('SELECT count(*) AS n FROM notices').get().n,
    }
    if (operationId && !prior)
      db.prepare('INSERT INTO operations VALUES(?,?,?)').run(operationId, tickets, channel.messages)
    return { outputs: { channel }, events: [] }
  })
}

// This example implements the reviewed Git ticket notice format.
function notice(input) {
  fields(input, 'project', 'commit', 'number', 'text')
  const { project, commit, number, text } = input
  check(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  check(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
  check(Number.isSafeInteger(number) && number > 0)
  check(text === project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.')
  return { project, text }
}

export function invoke(request) {
  component(request)
  check(request.port === 'channel')
  if (request.action === 'recent') {
    fields(request.input)
    check(!Object.hasOwn(request, 'delivery'))
    return store('read', (db) =>
      db.prepare('SELECT text,reference FROM notices ORDER BY sequence DESC LIMIT 20').all(),
    )
  }
  const { delivery } = request
  check(request.action === 'post' && typeof delivery === 'string' && /^[a-f0-9]{64}$/.test(delivery))
  const { project, text } = notice(request.input)
  return store('write', (db) => {
    // The dependency gives only a count. Bind the first accepted project.
    const first = db.prepare('SELECT project FROM notices ORDER BY sequence LIMIT 1').get()
    check(!first || first.project === project)
    const prior = db.prepare('SELECT text,reference FROM notices WHERE delivery=?').get(delivery)
    if (prior) {
      check(prior.text === text)
      return prior.reference
    }
    const reference = 'node-' + randomUUID()
    db.prepare('INSERT INTO notices(delivery,project,text,reference) VALUES(?,?,?,?)').run(
      delivery,
      project,
      text,
      reference,
    )
    return reference
  })
}

export function status(request) {
  component(request)
  try {
    return store('read', (db) => {
      db.prepare('SELECT sequence,delivery,project,text,reference FROM notices LIMIT 0').all()
      db.prepare('SELECT id,tickets,messages FROM operations LIMIT 0').all()
      const rows = db.prepare('PRAGMA quick_check').all()
      return { healthy: rows.length === 1 && rows[0].quick_check === 'ok' }
    })
  } catch {
    return { healthy: false }
  }
}

export function destroy(request) {
  component(request)
  // Disconnect while retaining notices, receipts and applied counters.
  return {}
}
