// Local forge/tickets 1.1. The first four tables are shared with the 1.0 adapter.
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const file = 'project.sqlite'
const check = (condition) => {
  if (!condition) throw Error('Invalid ticket request or history')
}
const exact = (value, ...keys) =>
  value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key))
const deliveryId = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
const signature = ({ project, commit }) => project + '@' + commit

function revision(head) {
  check(exact(head, 'project', 'commit'))
  check(typeof head.project === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(head.project))
  check(typeof head.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head.commit))
  return head
}

function store(write, action) {
  const db = new DatabaseSync(file, { readOnly: !write })
  try {
    db.exec('PRAGMA busy_timeout=5000')
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    const result = action(db)
    db.exec('COMMIT')
    return result
  } finally {
    // Closing also rolls back the transaction on validation or storage failures.
    db.close()
  }
}

function initialize(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY, operation TEXT, data TEXT);
    CREATE TABLE IF NOT EXISTS observed(key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, data TEXT);
    CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY, request TEXT, data TEXT, emitted INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, migration TEXT, data TEXT);
  `)
  check(!db.prepare('SELECT 1 FROM attempts LIMIT 1').get())
  const old = db.prepare('SELECT operation, data FROM state WHERE id=1').get()
  if (!old) return
  const result = JSON.parse(old.data)
  const { opened } = result.outputs.queue
  check(Number.isSafeInteger(opened) && opened >= 0)
  if (!old.operation || result.outputs.history) return
  // Preserve the last 1.0 response. Later opens were not pending at that apply.
  const { pending } = db
    .prepare(
      'SELECT count(*) AS pending FROM (SELECT emitted FROM receipts ORDER BY rowid LIMIT ?) WHERE emitted=0',
    )
    .get(opened)
  result.outputs.history = { pending }
  db.prepare('INSERT OR IGNORE INTO operations VALUES(?,NULL,?)').run(
    old.operation,
    JSON.stringify(result),
  )
}

function receipt(row) {
  const input = revision(JSON.parse(row.request))
  const ticket = JSON.parse(row.data)
  check(exact(ticket, 'project', 'commit', 'number'))
  check(ticket.project === input.project && ticket.commit === input.commit)
  check(Number.isSafeInteger(ticket.number) && ticket.number > 0)
  check(deliveryId(row.id) && (row.emitted === 0 || row.emitted === 1))
  return ticket
}

function insert(db, delivery, input, number, emitted = false) {
  const ticket = { project: input.project, commit: input.commit, number }
  db.prepare('INSERT INTO receipts VALUES(?,?,?,?)').run(
    delivery,
    JSON.stringify(input),
    JSON.stringify(ticket),
    Number(emitted),
  )
  return ticket
}

function historyPort(request) {
  check(request.port === 'history' && request.contract === 'records/ticket-history@1.0.0')
}

function validate(history) {
  check(exact(history, 'observed', 'tickets'))
  const { observed, tickets } = history
  check(Array.isArray(observed) && observed.length >= 1 && observed.length <= 1024)
  check(Array.isArray(tickets) && tickets.length <= 1024)
  const commits = new Set()
  let last = ''
  for (const head of observed) {
    const { project, commit } = revision(head)
    check(project === observed[0].project && commit > last)
    commits.add(commit)
    last = commit
  }
  const deliveries = new Set()
  let pending = false
  for (const [index, ticket] of tickets.entries()) {
    check(exact(ticket, 'number', 'project', 'commit', 'delivery', 'emitted'))
    const { number, project, commit, delivery, emitted } = ticket
    check(number === index + 1 && project === observed[0].project && commits.has(commit))
    check(deliveryId(delivery) && !deliveries.has(delivery))
    check(typeof emitted === 'boolean' && !(pending && emitted))
    deliveries.add(delivery)
    pending = !emitted
  }
}

function exportHistory(db) {
  // Fetch one beyond each limit so an oversized transfer fails instead of truncating.
  const observed = db
    .prepare('SELECT key FROM observed ORDER BY key LIMIT 1025')
    .all()
    .map(({ key }) => {
      const [project, commit] = key.split('@')
      check(signature({ project, commit }) === key)
      return { project, commit }
    })
  const tickets = db
    .prepare('SELECT * FROM receipts ORDER BY rowid LIMIT 1025')
    .all()
    .map((row) => {
      const { number, project, commit } = receipt(row)
      return { number, project, commit, delivery: row.id, emitted: row.emitted === 1 }
    })
  const history = { observed, tickets }
  validate(history)
  return history
}

export function snapshot(request) {
  historyPort(request)
  return store(false, (db) => {
    check(db.prepare('SELECT 1 FROM state WHERE id=1').get())
    check(!db.prepare('SELECT 1 FROM attempts LIMIT 1').get())
    return { snapshot: exportHistory(db) }
  })
}

function importHistory(db, history) {
  check(
    !db
      .prepare(
        `SELECT 1 FROM state UNION ALL SELECT 1 FROM observed
         UNION ALL SELECT 1 FROM receipts UNION ALL SELECT 1 FROM operations LIMIT 1`,
      )
      .get(),
  )
  const observe = db.prepare('INSERT INTO observed VALUES(?)')
  for (const item of history.observed) observe.run(signature(item))
  for (const { number, project, commit, delivery, emitted } of history.tickets)
    insert(db, delivery, { project, commit }, number, emitted)
  // The runtime verifies the exact JSON encoding, including object key order.
  check(JSON.stringify(exportHistory(db)) === JSON.stringify(history))
}

function reconcile(db, head, canAnnounce) {
  const prefix = head.project + '@'
  const { first, last } = db.prepare('SELECT min(key) AS first, max(key) AS last FROM observed').get()
  if (first !== null) check(first.startsWith(prefix) && last.startsWith(prefix))
  db.prepare('INSERT OR IGNORE INTO observed VALUES(?)').run(signature(head))
  const rows = db.prepare('SELECT * FROM receipts WHERE emitted=0 ORDER BY rowid LIMIT 100').all()
  // The Hub can lose the response after commit. Keep pending tickets intact
  // until the operation journal can replay the entire batch.
  check(!rows.length || canAnnounce)
  const events = []
  for (const row of rows) {
    const ticket = receipt(row)
    const text =
      ticket.project + ' · Review ticket #' + ticket.number + ' opened for commit ' + ticket.commit + '.'
    events.push({ port: 'queue', event: 'created', data: { ...ticket, text } })
    db.prepare('UPDATE receipts SET emitted=1 WHERE id=?').run(row.id)
  }
  return events
}

export function apply(request) {
  const { operationId, migration } = request
  const head = revision(request.dependencies.head)
  if (operationId !== undefined) check(typeof operationId === 'string' && operationId.length > 0)
  let pin = null
  if (migration !== undefined) {
    check(operationId && exact(migration, 'port', 'contract', 'snapshot'))
    historyPort(migration)
    validate(migration.snapshot)
    check(migration.snapshot.observed.some((item) => signature(item) === signature(head)))
    pin = createHash('sha256').update(JSON.stringify(migration.snapshot)).digest('hex')
  }
  return store(true, (db) => {
    initialize(db)
    if (operationId) {
      const prior = db.prepare('SELECT migration, data FROM operations WHERE id=?').get(operationId)
      if (prior) {
        check(prior.migration === pin)
        return JSON.parse(prior.data)
      }
    }
    // Import and read back before the next normal apply can publish pending events.
    if (migration) importHistory(db, migration.snapshot)
    const canAnnounce = request.version !== '1.1.0' || !!operationId
    const events = migration ? [] : reconcile(db, head, canAnnounce)
    const { opened } = db.prepare('SELECT count(*) AS opened FROM receipts').get()
    const { pending } = db.prepare('SELECT count(*) AS pending FROM receipts WHERE emitted=0').get()
    const outputs = { queue: { opened }, history: { pending } }
    const data = JSON.stringify({ outputs, events })
    if (operationId) db.prepare('INSERT INTO operations VALUES(?,?,?)').run(operationId, pin, data)
    db.prepare('INSERT OR REPLACE INTO state VALUES(1,?,?)').run(operationId ?? null, data)
    return { outputs, events }
  })
}

export function invoke({ port, action, input, delivery }) {
  check(port === 'queue' && (action === 'recent' || action === 'open'))
  return store(action === 'open', (db) => {
    check(db.prepare('SELECT 1 FROM state WHERE id=1').get())
    if (action === 'recent') {
      check(exact(input))
      return db.prepare('SELECT * FROM receipts ORDER BY rowid DESC LIMIT 20').all().map(receipt)
    }
    check(deliveryId(delivery))
    const key = signature(revision(input))
    const prior = db.prepare('SELECT * FROM receipts WHERE id=?').get(delivery)
    if (prior) {
      const ticket = receipt(prior)
      check(signature(ticket) === key)
      return ticket
    }
    check(db.prepare('SELECT 1 FROM observed WHERE key=?').get(key))
    const { number } = db.prepare('SELECT count(*)+1 AS number FROM receipts').get()
    return insert(db, delivery, input, number)
  })
}

export function status() {
  try {
    return store(false, (db) => ({
      healthy:
        !!db.prepare('SELECT 1 FROM state WHERE id=1').get() &&
        db.prepare('PRAGMA quick_check').get().quick_check === 'ok',
    }))
  } catch {
    return { healthy: false }
  }
}

export function destroy() {
  // Disconnect only. The operator owns the database and receipts.
  return {}
}
