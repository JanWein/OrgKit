// Each instance owns a separate database. A changed aggregate creates one new revision.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, rmSync } from 'node:fs'
const file = 'history.sqlite'
function handle(req) {
  if (req.apiVersion !== 'orgkit/provider-v1' || req.package !== 'office/sqlite-history') throw Error()
  if (req.op === 'destroy') {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true })
    return {}
  }
  if (req.op === 'status' && !existsSync(file)) return { healthy: false }
  const db = new DatabaseSync(file, { readOnly: req.op !== 'apply' })
  try {
    if (req.op === 'status') {
      return {
        healthy:
          db.prepare('PRAGMA quick_check').get().quick_check === 'ok' &&
          !!db.prepare('SELECT revision FROM snapshots LIMIT 1').get(),
      }
    }
    if (req.op === 'invoke' && req.port === 'history' && req.action === 'recent') {
      const { limit } = req.input
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw Error()
      const rows = db.prepare('SELECT * FROM snapshots ORDER BY revision DESC LIMIT ?').all(limit)
      return {
        output: rows.map(({ revision, recorded, report }) => ({
          revision,
          recorded,
          report: JSON.parse(report),
        })),
      }
    }
    if (req.op !== 'apply') throw Error()
    db.exec('BEGIN IMMEDIATE')
    db.exec(
      'CREATE TABLE IF NOT EXISTS snapshots (revision INTEGER PRIMARY KEY, recorded TEXT NOT NULL, report TEXT NOT NULL)',
    )
    const prior = db
      .prepare('SELECT revision, report FROM snapshots ORDER BY revision DESC LIMIT 1')
      .get()
    const value = JSON.stringify(req.dependencies.report)
    let history = prior?.revision
    if (prior?.report !== value)
      history = db
        .prepare('INSERT INTO snapshots(recorded,report) VALUES(?,?)')
        .run(new Date().toISOString(), value).lastInsertRowid
    db.exec('COMMIT')
    return { outputs: { history }, summary: 'Revision ' + history }
  } finally {
    db.close()
  }
}
try {
  console.log(JSON.stringify({ ok: true, ...handle(JSON.parse(readFileSync(0, 'utf8'))) }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Could not access report history' }))
}
