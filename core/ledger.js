import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { digest, ensure, parse } from './io.js'

// One control-plane writer, independent revision sequences and hash chains per project.
export function ledger(path) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS revisions(
    project TEXT, n INTEGER, at TEXT, actor TEXT, title TEXT, version TEXT, body TEXT, fingerprint TEXT,
    PRIMARY KEY(project,n));
  CREATE TABLE IF NOT EXISTS audit(
    project TEXT, n INTEGER, at TEXT, actor TEXT, operation TEXT, outcome TEXT, duration INTEGER, target TEXT, previous TEXT, hash TEXT,
    PRIMARY KEY(project,n));
  CREATE TABLE IF NOT EXISTS paused(project TEXT PRIMARY KEY, reason TEXT);
  CREATE TABLE IF NOT EXISTS interrupted(project TEXT PRIMARY KEY, body TEXT NOT NULL, fingerprint TEXT NOT NULL);`)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw e
    }
  }
  function recovery(project) {
    // Older stores may have a pause reason without a recorded intent.
    const row = db
      .prepare('SELECT body,fingerprint FROM interrupted JOIN paused USING(project) WHERE project=?')
      .get(project)
    if (!row) return
    const record = parse(row.body)
    const { project: owner, summary, originalTransfers, ...desired } = record
    ensure(
      digest(record) === row.fingerprint &&
        owner === project &&
        summary.revision === (latest(project)?.n || 0),
      'Stored recovery record changed',
    )
    return { summary, originalTransfers, desired: summary.operation === 'apply' ? desired : undefined }
  }
  function latest(project, n) {
    const row =
      n === undefined
        ? db.prepare('SELECT * FROM revisions WHERE project=? ORDER BY n DESC LIMIT 1').get(project)
        : db.prepare('SELECT * FROM revisions WHERE project=? AND n=?').get(project, n)
    if (!row) return
    const body = parse(row.body)
    ensure(digest(body) === row.fingerprint, 'Stored revision changed')
    return { ...row, body }
  }
  function audit(project, actor, operation, outcome, duration = 0, target = '') {
    const last = db
      .prepare('SELECT n,hash FROM audit WHERE project=? ORDER BY n DESC LIMIT 1')
      .get(project)
    const row = {
      project,
      n: (last?.n || 0) + 1,
      at: new Date().toISOString(),
      actor,
      operation,
      outcome,
      duration,
      target,
      previous: last?.hash || '',
    }
    db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?,?,?,?,?)').run(...Object.values(row), digest(row))
  }
  return {
    latest,
    recovery,
    audit,
    close: () => db.close(),
    paused: (project) => db.prepare('SELECT reason FROM paused WHERE project=?').get(project)?.reason,
    pause(project, reason, { revision, desired, originalTransfers }) {
      // Capture the exact authorized design before touching routes or providers.
      // No live provider values, review token or authorization survives here.
      const summary = {
        id: randomUUID(),
        at: new Date().toISOString(),
        revision,
        operation: desired ? 'apply' : 'destroy',
        transfers: originalTransfers.length,
      }
      // Keep draft nesting at the same depth as the ordinary revision body.
      const record = { project, summary, originalTransfers, ...desired }
      const body = JSON.stringify(record)
      const fingerprint = digest(parse(body))
      transaction(() => {
        ensure((latest(project)?.n || 0) === revision, 'Deployment revision changed')
        db.prepare('INSERT OR REPLACE INTO paused VALUES(?,?)').run(project, reason)
        db.prepare('INSERT OR REPLACE INTO interrupted VALUES(?,?,?)').run(project, body, fingerprint)
      })
      return summary
    },
    save(project, actor, body, recordSuccess) {
      const n = (latest(project)?.n || 0) + 1
      transaction(() => {
        db.prepare('INSERT INTO revisions VALUES(?,?,?,?,?,?,?,?)').run(
          project,
          n,
          new Date().toISOString(),
          actor,
          body?.root.title || 'Decommissioned',
          body?.root.version || '',
          JSON.stringify(body),
          digest(body),
        )
        db.prepare('DELETE FROM paused WHERE project=?').run(project)
        db.prepare('DELETE FROM interrupted WHERE project=?').run(project)
        // A failed success audit must leave the interrupted attempt available.
        recordSuccess?.()
      })
      return n
    },
    history(project) {
      return db
        .prepare(
          'SELECT n,at,actor,title,version,fingerprint FROM revisions WHERE project=? ORDER BY n DESC LIMIT 100',
        )
        .all(project)
    },
    trail(project, after = 0) {
      ensure(Number.isSafeInteger(after) && after >= 0, 'Invalid audit cursor')
      let previous = after
        ? db.prepare('SELECT hash FROM audit WHERE project=? AND n=?').get(project, after)?.hash
        : ''
      ensure(previous !== undefined, 'Invalid audit cursor')
      const rows = db
        .prepare('SELECT * FROM audit WHERE project=? AND n>? ORDER BY n LIMIT 100')
        .all(project, after)
      for (const { hash, ...row } of rows) {
        ensure(row.previous === previous && digest(row) === hash, 'Audit integrity check failed')
        previous = hash
      }
      return { cursor: rows.at(-1)?.n ?? after, items: rows }
    },
    metrics(project) {
      return db
        .prepare(
          "SELECT operation,outcome,COUNT(*) AS count,SUM(duration) AS durationMs FROM audit WHERE project=? AND outcome != 'started' GROUP BY operation,outcome",
        )
        .all(project)
    },
  }
}
