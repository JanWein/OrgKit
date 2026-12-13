import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { ensure, parse, digest } from './io.js'

export function allowRoutes(rules, routes = {}) {
  for (const rule of rules) {
    const grant = routes[rule.on + '->' + rule.invoke]
    ensure(
      grant === 'automatic' || (grant === 'review' && rule.approval === true),
      'Workflow route denied or approval required: ' + rule.name,
    )
  }
}

function schema(db) {
  db.exec(`PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS jobs(
     id TEXT PRIMARY KEY, created TEXT, name TEXT, signature TEXT, event TEXT, target TEXT, input TEXT,
     status TEXT, attempts INTEGER, due INTEGER, error TEXT, approver TEXT);
   CREATE INDEX IF NOT EXISTS jobs_status_due ON jobs(status,due);`)
}

// Called inside the same transaction that stores the CloudEvent.
export function enqueue(db, event, rules, subjects = new Set([event.subject])) {
  if (!rules.length) return
  schema(db)
  for (const rule of rules) {
    const [node, port, op] = rule.on.split('.')
    if (
      !subjects.has(node + '.' + port) ||
      event.dataschema !==
        'urn:orgkit:capability:' + encodeURIComponent(rule.endpoints[0].contract) + ':' + op
    )
      continue
    if (!Object.entries(rule.when || {}).every(([key, v]) => event.data?.[key] === v)) continue
    const input = rule.map
      ? Object.fromEntries(
          Object.entries(rule.map).map(([field, key]) => {
            ensure(event.data && Object.hasOwn(event.data, key), 'Missing workflow field ' + key)
            return [field, event.data[key]]
          }),
        )
      : event.data
    const id = digest([event.source, event.id, rule.name])
    db.prepare("INSERT OR IGNORE INTO jobs VALUES(?,?,?,?,?,?,?,?,0,0,'','')").run(
      id,
      event.time,
      rule.name,
      digest(rule),
      event.id,
      rule.invoke,
      JSON.stringify(input),
      rule.approval ? 'waiting' : 'pending',
    )
  }
}

export function jobs(dir) {
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  schema(db)
  const get = (id) => db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
  return {
    close: () => db.close(),
    counts() {
      return Object.fromEntries(
        db
          .prepare('SELECT status,COUNT(*) AS n FROM jobs GROUP BY status')
          .all()
          .map((row) => [row.status, row.n]),
      )
    },
    list(scope, rules) {
      const endpoints = new Map(rules.map((r) => [digest(r), r.endpoints[1]]))
      return db
        .prepare(
          "SELECT * FROM jobs WHERE target IN (SELECT value FROM json_each(?)) ORDER BY CASE status WHEN 'waiting' THEN 0 WHEN 'failed' THEN 1 WHEN 'pending' THEN 2 WHEN 'running' THEN 2 ELSE 3 END, rowid DESC LIMIT 100",
        )
        .all(JSON.stringify(scope.actions))
        .map((row) => ({
          ...row,
          input: parse(row.input),
          destination: endpoints.get(row.signature)?.destination,
          obsolete: !endpoints.has(row.signature),
        }))
    },
    decide(id, decision, actor, scope, rules) {
      const row = get(id)
      ensure(row && scope.actions.includes(row.target), 'Job or action denied')
      ensure(
        decision === 'reject' || rules.some((r) => digest(r) === row.signature),
        'Workflow changed. Reject obsolete delivery.',
      )
      ensure(
        (decision === 'retry' && row.status === 'failed') ||
          (['approve', 'reject'].includes(decision) && ['waiting', 'failed'].includes(row.status)),
        'Invalid delivery decision',
      )
      if (decision === 'approve') ensure(row.status === 'waiting', 'Use retry for failed jobs')
      db.prepare('UPDATE jobs SET status=?,approver=?,due=0,error=? WHERE id=?').run(
        decision === 'reject' ? 'rejected' : 'pending',
        actor,
        '',
        id,
      )
      return { id, status: get(id).status }
    },
    async deliver(rules, engine, audit, scope) {
      const ready = db
        .prepare(
          "SELECT * FROM jobs WHERE status IN ('pending','running') AND due<=? AND (? OR target IN (SELECT value FROM json_each(?))) ORDER BY due,rowid LIMIT 20",
        )
        .all(Date.now(), scope ? 0 : 1, JSON.stringify(scope?.actions || []))
      const results = []
      for (const job of ready) {
        const rule = rules.find((r) => digest(r) === job.signature)
        if (!rule) {
          db.prepare("UPDATE jobs SET status='failed',error='Workflow changed' WHERE id=?").run(job.id)
          continue
        }
        const attempts = job.attempts + 1
        db.prepare("UPDATE jobs SET status='running',attempts=? WHERE id=?").run(attempts, job.id)
        const [id, port, action] = job.target.split('.')
        try {
          await engine.invoke(id, port, action, parse(job.input), job.id)
          db.prepare("UPDATE jobs SET status='done',error='' WHERE id=?").run(job.id)
        } catch {
          const retry = attempts < (rule.attempts ?? 3)
          db.prepare('UPDATE jobs SET status=?,due=?,error=? WHERE id=?').run(
            retry ? 'pending' : 'failed',
            Date.now() + 1000 * 2 ** Math.min(10, attempts),
            'Action failed or permission denied',
            job.id,
          )
        }
        const status = get(job.id).status
        audit(job.id, status)
        results.push({ id: job.id, status })
      }
      return results
    },
  }
}
