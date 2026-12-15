// SPDX-License-Identifier: MIT
// acme/channel 1.1.0, Node.js 24. One SQLite store per resource.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const file = 'channel-node.sqlite'
const limit = 512
const visible = (s) => typeof s === 'string' && /^[!-~]{1,128}$/.test(s)
const deliveryId = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)

function check(condition) {
  if (!condition) throw Error('Invalid channel request or history')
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

function component(request, apply = false) {
  check(request?.package === 'acme/channel' && request.version === '1.1.0')
  check(apply || !Object.hasOwn(request, 'migration'))
}

function historyPort(request) {
  check(request.port === 'history' && request.contract === 'records/channel-history@1.0.0')
}

function projectName(project) {
  check(typeof project === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(project))
  return project
}

function text(project, { commit, number }) {
  check(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
  check(Number.isSafeInteger(number) && number > 0)
  return project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
}

function validate(history) {
  fields(history, 'project', 'notices')
  const project = projectName(history.project)
  check(Array.isArray(history.notices) && history.notices.length <= limit)
  const deliveries = new Set()
  const references = new Set()
  for (const notice of history.notices) {
    fields(notice, 'delivery', 'commit', 'number', 'reference')
    text(project, notice)
    check(deliveryId(notice.delivery) && !deliveries.has(notice.delivery))
    check(visible(notice.reference) && !references.has(notice.reference))
    deliveries.add(notice.delivery)
    references.add(notice.reference)
  }
  return history
}

function store(mode, action) {
  // The earlier log has no history port. Never silently replace it with an empty store.
  check(!existsSync('notices.sqlite') && (mode === 'apply' || existsSync(file)))
  const db = new DatabaseSync(file, { readOnly: mode === 'read' })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE')
    const result = action(db)
    db.exec('COMMIT')
    return result
  } finally {
    // Closing on error rolls back both the receipt data and the operation journal.
    db.close()
  }
}

function initialize(db, project) {
  if (db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) return
  db.exec(`
    CREATE TABLE channel(id INTEGER PRIMARY KEY CHECK(id=1), project TEXT NOT NULL);
    CREATE TABLE notices(
      sequence INTEGER PRIMARY KEY, delivery TEXT NOT NULL UNIQUE,
      revision TEXT NOT NULL, number INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE
    );
    CREATE TABLE operations(
      id TEXT PRIMARY KEY, migration TEXT, tickets INTEGER NOT NULL, messages INTEGER NOT NULL
    );
  `)
  db.prepare('INSERT INTO channel VALUES(1,?)').run(project)
}

function exportHistory(db) {
  const { project } = db.prepare('SELECT project FROM channel WHERE id=1').get()
  // Read one extra row to fail on oversized histories instead of silently truncating.
  const notices = db
    .prepare('SELECT * FROM notices ORDER BY sequence LIMIT ?')
    .all(limit + 1)
    .map(({ sequence, delivery, revision, number, reference }, index) => {
      check(sequence === index + 1)
      return { delivery, commit: revision, number, reference }
    })
  return validate({ project, notices })
}

export function snapshot(request) {
  component(request)
  historyPort(request)
  return store('read', (db) => ({ snapshot: exportHistory(db) }))
}

function append(db, { delivery, commit, number, reference }) {
  db.prepare('INSERT INTO notices(delivery,revision,number,reference) VALUES(?,?,?,?)').run(
    delivery,
    commit,
    number,
    reference,
  )
}

function importHistory(db, existing, incoming) {
  // A returning provider may have an exact prefix. Never overwrite or merge a fork.
  for (const notice of incoming.notices.slice(existing.notices.length)) append(db, notice)
  // Runtime readback compares the JSON bytes, including member order.
  check(JSON.stringify(exportHistory(db)) === JSON.stringify(incoming))
}

function result(tickets, messages) {
  return { outputs: { channel: { tickets, messages }, history: { retained: messages } }, events: [] }
}

export function apply(request) {
  component(request, true)
  fields(request.inputs, 'project')
  const project = projectName(request.inputs.project)
  fields(request.dependencies, 'queue')
  fields(request.dependencies.queue, 'opened')
  const tickets = request.dependencies.queue.opened
  check(Number.isSafeInteger(tickets) && tickets >= 0)
  const { operationId, migration, previousVersion } = request
  check(previousVersion == null || previousVersion === request.version)
  if (Object.hasOwn(request, 'operationId')) check(visible(operationId))
  let pin = null
  if (Object.hasOwn(request, 'migration')) {
    check(operationId)
    fields(migration, 'port', 'contract', 'snapshot')
    historyPort(migration)
    check(validate(migration.snapshot).project === project)
    pin = createHash('sha256').update(JSON.stringify(migration.snapshot)).digest('hex')
  }

  return store('apply', (db) => {
    initialize(db, project)
    const existing = exportHistory(db)
    check(existing.project === project)
    if (operationId) {
      const prior = db.prepare('SELECT * FROM operations WHERE id=?').get(operationId)
      if (prior) {
        check(prior.migration === pin)
        // The queue and message log can advance before an interrupted apply is retried.
        return result(prior.tickets, prior.messages)
      }
    }
    if (migration) importHistory(db, existing, migration.snapshot)
    const messages = (migration?.snapshot ?? existing).notices.length
    if (operationId)
      db.prepare('INSERT INTO operations VALUES(?,?,?,?)').run(operationId, pin, tickets, messages)
    return result(tickets, messages)
  })
}

export function invoke(request) {
  component(request)
  check(request.port === 'channel')
  if (request.action === 'recent') {
    fields(request.input)
    check(!Object.hasOwn(request, 'delivery'))
    return store('read', (db) => {
      const { project, notices } = exportHistory(db)
      return notices
        .slice(-20)
        .reverse()
        .map((notice) => ({
          text: text(project, notice),
          reference: notice.reference,
        }))
    })
  }
  const { input, delivery } = request
  check(request.action === 'post' && deliveryId(delivery))
  fields(input, 'project', 'commit', 'number', 'text')
  return store('write', (db) => {
    const { project, notices } = exportHistory(db)
    check(project === input.project && text(project, input) === input.text)
    const prior = notices.find((item) => item.delivery === delivery)
    if (prior) {
      check(prior.commit === input.commit && prior.number === input.number)
      return prior.reference
    }
    check(notices.length < limit)
    const reference = 'node-' + randomUUID()
    append(db, { delivery, commit: input.commit, number: input.number, reference })
    return reference
  })
}

export function status(request) {
  component(request)
  try {
    return store('read', (db) => {
      exportHistory(db)
      db.prepare('SELECT id,migration,tickets,messages FROM operations LIMIT 0').all()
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
