import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { statSync } from 'node:fs'
import { ensure, parse, MAX_BYTES, digest } from './io.js'
import { conform } from './schema.js'
import { enqueue } from './workflows.js'

function database(directory) {
  const db = new DatabaseSync(resolve(directory, 'events.sqlite'))
  db.exec(
    'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT, envelope TEXT NOT NULL); CREATE TABLE IF NOT EXISTS stream(id TEXT PRIMARY KEY);',
  )
  return db
}

// Each batch is checked as a whole before being appended. Providers cannot
// choose the event source, timestamp, contract, subject or transport metadata.
export function validateBatch(catalog, resource, batch) {
  ensure(Array.isArray(batch) && batch.length <= 100, 'Expected at most 100 events')
  return batch.map(({ port, event, data }) => {
    const ref = resource.provides[port]
    const record = catalog.packages.get(ref)
    const cap = record?.manifest
    ensure(
      record &&
        record.sha256 === resource.contracts[ref] &&
        typeof event === 'string' &&
        Object.hasOwn(cap.events || {}, event),
      'Undeclared event or changed contract',
    )
    conform(cap.events[event], data, 'Event ' + event)
    const alias = resource.aliases?.find((a) => a.target === port)
    return {
      specversion: '1.0',
      time: new Date().toISOString(),
      id: randomUUID(),
      type: 'orgkit.' + cap.name.replace('/', '.') + '.' + event + '.v' + cap.version.split('.')[0],
      datacontenttype: 'application/json',
      dataschema: 'urn:orgkit:capability:' + encodeURIComponent(ref) + ':' + event,
      subject: alias ? alias.id + '.' + alias.port : resource.id + '.' + port,
      data,
    }
  })
}

// Each incarnation has its own stream ID. On paired restore neither a stale
// queue nor a queue newer than the reader journal may silently win.
export function checkSourceReceipts(directory, resources) {
  const sources = resources.filter((r) => r.checkpoint || r.checkpointPlan)
  if (!sources.length) return
  let db
  try {
    const file = resolve(directory, 'events.sqlite')
    // A new source can stop before it opens its first event transaction.
    if (
      !statSync(file, { throwIfNoEntry: false }) &&
      sources.every((r) => r.checkpointPlan && r.priorOperationId === null)
    )
      return
    db = new DatabaseSync(file, { readOnly: true })
    db.exec('PRAGMA busy_timeout=5000; BEGIN')
    const ledger = db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='source_heads'")
      .get()
    const find =
      ledger &&
      db.prepare(
        'SELECT operation, fingerprint FROM source_heads LEFT JOIN applied_events USING(operation) WHERE stream=?',
      )
    for (const r of sources) {
      const row = find?.get(r.sourceStream)
      if (
        r.checkpointPlan &&
        row &&
        r.operationId === row.operation &&
        row.fingerprint &&
        row.fingerprint === r.nextReceipt
      )
        continue
      const expected = r.checkpoint ? r.checkpoint.operationId : r.priorOperationId
      if (expected === null && !row) continue
      ensure(
        row && row.operation === expected && row.fingerprint === r.sourceReceipt,
        'Mismatched receipt',
      )
    }
  } catch {
    throw new Error('Checkpoint receipt missing or changed. Restore the matching queue and stores.')
  } finally {
    db?.close()
  }
}

export const eventFingerprint = (resource, batch, rules = []) => digest([resource.key, batch, rules])

export function emit(directory, catalog, resource, batch, rules = [], operationId) {
  const rows = validateBatch(catalog, resource, batch)
  const db = database(directory)
  try {
    db.exec('BEGIN IMMEDIATE')
    if (operationId) {
      db.exec(
        'CREATE TABLE IF NOT EXISTS applied_events(operation TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)',
      )
      const fingerprint = eventFingerprint(resource, batch, rules)
      const prior = db
        .prepare('SELECT fingerprint FROM applied_events WHERE operation=?')
        .get(operationId)
      if (prior) {
        ensure(prior.fingerprint === fingerprint, 'Conflicting events on replay')
        if (resource.checkpointPlan)
          ensure(
            db.prepare('SELECT operation FROM source_heads WHERE stream=?').get(resource.sourceStream)
              ?.operation === operationId,
            'Checkpoint receipt changed on replay',
          )
        db.exec('COMMIT')
        return
      }
      if (resource.checkpointPlan) {
        db.exec(
          'CREATE TABLE IF NOT EXISTS source_heads(stream TEXT PRIMARY KEY, operation TEXT NOT NULL)',
        )
        const last = db
          .prepare('SELECT operation FROM source_heads WHERE stream=?')
          .get(resource.sourceStream)
        ensure(
          (last?.operation ?? null) === resource.priorOperationId,
          'Checkpoint receipt changed before delivery',
        )
        db.prepare('INSERT OR REPLACE INTO source_heads VALUES (?,?)').run(
          resource.sourceStream,
          operationId,
        )
      }
      db.prepare('INSERT INTO applied_events VALUES(?,?)').run(operationId, fingerprint)
    }
    let stream = db.prepare('SELECT id FROM stream LIMIT 1').get()?.id
    if (!stream) {
      stream = randomUUID()
      db.prepare('INSERT INTO stream VALUES (?)').run(stream)
    }
    const add = db.prepare('INSERT INTO events(envelope) VALUES (?)')
    for (const [i, row] of rows.entries()) {
      const event = { ...row, source: 'urn:orgkit:deployment:' + stream }
      add.run(JSON.stringify(event))
      const { port } = batch[i]
      const subjects = new Set([resource.id + '.' + port])
      for (const alias of resource.aliases || [])
        if (alias.target === port) subjects.add(alias.id + '.' + alias.port)
      enqueue(db, event, rules, subjects)
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}
export function events(directory, after = 0) {
  ensure(Number.isSafeInteger(after) && after >= 0, 'Invalid event cursor')
  const db = database(directory)
  try {
    const rows = db.prepare('SELECT * FROM events WHERE seq>? ORDER BY seq LIMIT 100').iterate(after)
    const result = { cursor: after, items: [] }
    let bytes = 0
    for (const row of rows) {
      bytes += Buffer.byteLength(row.envelope)
      if (bytes > 2 * MAX_BYTES && result.items.length) break
      result.items.push(parse(row.envelope))
      result.cursor = row.seq
    }
    return result
  } finally {
    db.close()
  }
}
