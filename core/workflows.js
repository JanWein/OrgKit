import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ensure, parse, digest, MAX_BYTES } from './io.js'
import { PendingDelivery } from './delivery.js'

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
   CREATE INDEX IF NOT EXISTS jobs_status_due ON jobs(status,due);
   CREATE TABLE IF NOT EXISTS workflow_routes(name TEXT PRIMARY KEY, binding TEXT NOT NULL, epoch TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS delivery_checks(
     id TEXT PRIMARY KEY, approval TEXT, checks INTEGER DEFAULT 0,
     baseline INTEGER DEFAULT 0, started INTEGER DEFAULT 0);`)
}

const epochSignature = (rule, route) => digest([rule, route.epoch])

function storedRoutes(db) {
  return new Map(
    db
      .prepare('SELECT * FROM workflow_routes')
      .all()
      .map((r) => [r.name, r]),
  )
}

// The Hub can stop on either side of route activation. Jobs under the stored
// epochs can therefore belong to the last revision or the interrupted plan.
export function checkTransferRoutes(dir, rules, bindings, pendingRules) {
  const legacyPause = pendingRules === null
  if (!legacyPause && !rules.length && !pendingRules?.length) return
  const file = resolve(dir, 'events.sqlite')
  if (!statSync(file, { throwIfNoEntry: false })) return
  const db = new DatabaseSync(file)
  try {
    schema(db)
    const existing = storedRoutes(db)
    const retiring = new Set()
    if (legacyPause) {
      // Older Hubs saved no interrupted design. We can compare concrete bindings,
      // but cannot reconstruct which job signatures belong to this attempt.
      for (const [name, route] of existing) if (route.binding !== bindings.get(name)) retiring.add(name)
    } else {
      for (const rule of [...rules, ...(pendingRules ?? [])]) {
        const route = existing.get(rule.name)
        if (route && route.binding !== bindings.get(rule.name)) retiring.add(epochSignature(rule, route))
        // An upgraded project may still have pre-epoch jobs awaiting reconciliation.
        if (!existing.size) retiring.add(digest(rule))
      }
    }
    // With neither a saved intent nor route epochs, any unfinished job may be affected.
    const unbound = legacyPause && !existing.size
    if (!unbound && !retiring.size) return
    const column = legacyPause ? 'name' : 'signature'
    const unresolved = db
      .prepare(
        `SELECT 1 FROM jobs WHERE status NOT IN ('done','rejected')
         AND (? OR ${column} IN (SELECT value FROM json_each(?))) LIMIT 1`,
      )
      .get(unbound ? 1 : 0, JSON.stringify([...retiring]))
    ensure(
      !unresolved,
      'Resolve or reject outstanding deliveries on changing workflow routes before ' +
        (pendingRules === undefined ? 'transfer' : 'recovery'),
    )
  } finally {
    db.close()
  }
}

// Issue a new epoch when a route disappears or its concrete bindings change.
// This runs under the paused project writer before apply can emit any events.
export function activateRoutes(dir, bindings, { verify = false, firstRevision = [] } = {}) {
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    schema(db)
    db.exec('BEGIN IMMEDIATE')
    const existing = storedRoutes(db)
    // Before the first new event in a v1.4 deployment there is no route table.
    // Once initialized only an explicit apply may replace a binding.
    if (verify && existing.size) {
      ensure(
        existing.size === bindings.size &&
          [...bindings].every(([name, value]) => existing.get(name)?.binding === value),
        'Workflow binding changed. Review and apply the project again.',
      )
      db.exec('COMMIT')
      return
    }
    const put = db.prepare('INSERT OR REPLACE INTO workflow_routes VALUES(?,?,?)')
    for (const [name, binding] of bindings) {
      if (existing.get(name)?.binding !== binding) put.run(name, binding, randomUUID())
      existing.delete(name)
    }
    const remove = db.prepare('DELETE FROM workflow_routes WHERE name=?')
    for (const name of existing.keys()) remove.run(name)
    if (verify && firstRevision.length) {
      // Only a single deployed revision can identify the originating plan.
      // Keep pristine requests awaiting a fresh human decision. Never carry
      // forward an earlier approval, attempt, automatic action or changed rule.
      const bind = db.prepare(
        `UPDATE jobs SET signature=? WHERE name=? AND target=? AND signature=?
         AND status='waiting' AND attempts=0 AND approver='' AND error='' AND due=0
         AND NOT EXISTS (SELECT 1 FROM delivery_checks WHERE delivery_checks.id=jobs.id)`,
      )
      for (const rule of firstRevision) {
        if (rule.approval === true && bindings.has(rule.name))
          bind.run(signature(db, rule), rule.name, rule.invoke, digest(rule))
      }
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

// Old deliveries without an epoch cannot prove which resource they targeted.
function signature(db, rule) {
  const route = db.prepare('SELECT epoch FROM workflow_routes WHERE name=?').get(rule.name)
  return route && epochSignature(rule, route)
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
    const binding = signature(db, rule)
    ensure(binding, 'Workflow route is not active')
    db.prepare("INSERT OR IGNORE INTO jobs VALUES(?,?,?,?,?,?,?,?,0,?,'','')").run(
      id,
      event.time,
      rule.name,
      binding,
      event.id,
      rule.invoke,
      JSON.stringify(input),
      rule.approval ? 'waiting' : 'pending',
      rule.approval ? 0 : Date.now(),
    )
  }
}

const states = ['waiting', 'pending', 'running', 'checking', 'done', 'failed', 'rejected']
const selectJobs = `SELECT jobs.*, jobs.rowid AS cursor, COALESCE(c.checks,0) checks
  FROM jobs LEFT JOIN delivery_checks c ON c.id=jobs.id`

// Keep the maximum size of a page bounded even with large event payloads.
function portion(rows, limit) {
  const items = []
  let bytes = 0
  for (const row of rows) {
    bytes += Buffer.byteLength(row.input)
    if (items.length && (items.length >= limit || bytes > 2 * MAX_BYTES))
      return { items, next: items.at(-1).cursor }
    items.push(row)
  }
  return { items, next: null }
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    fn()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function jobs(dir, principal) {
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  schema(db)
  const get = (id) => db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
  const checks = db.prepare('SELECT * FROM delivery_checks WHERE id=?')
  const signatures = (rules) => new Map(rules.map((r) => [signature(db, r), r]))
  function present(rows, rules) {
    const current = signatures(rules)
    return rows.map(({ cursor, ...row }) => ({
      ...row,
      input: parse(row.input),
      destination: current.get(row.signature)?.endpoints[1].destination,
      obsolete: !current.has(row.signature),
    }))
  }
  function proof(job, actor) {
    const pin = principal?.(actor, job.target)
    return pin && digest([pin, job.id, job.signature, job.input])
  }
  function postpone(job, seconds) {
    const now = Date.now()
    const due = now + seconds * 1000
    transaction(db, () => {
      db.prepare(
        `INSERT INTO delivery_checks(id,checks,started) VALUES(?,1,?)
        ON CONFLICT(id) DO UPDATE SET checks=checks+1,started=CASE WHEN started=0 THEN excluded.started ELSE started END`,
      ).run(job.id, now)
      db.prepare("UPDATE jobs SET status='checking',due=?,error='' WHERE id=?").run(due, job.id)
    })
  }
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
      const rows = db
        .prepare(
          selectJobs +
            `
        WHERE target IN (SELECT value FROM json_each(?))
        ORDER BY CASE status WHEN 'waiting' THEN 0 WHEN 'failed' THEN 1 WHEN 'pending' THEN 2
          WHEN 'running' THEN 2 WHEN 'checking' THEN 2 ELSE 3 END, jobs.rowid DESC LIMIT 100`,
        )
        .iterate(JSON.stringify(scope.actions))
      return present(portion(rows, 100).items, rules)
    },
    page(scope, rules, request) {
      const { before = Number.MAX_SAFE_INTEGER, status } = request
      ensure(Number.isSafeInteger(before) && before > 0, 'Invalid delivery cursor')
      ensure(status === undefined || states.includes(status), 'Invalid delivery status')
      const filter = status === undefined ? '' : ' AND jobs.status=?'
      const rows = db
        .prepare(
          selectJobs +
            ' WHERE jobs.rowid < ? AND target IN (SELECT value FROM json_each(?))' +
            filter +
            ' ORDER BY jobs.rowid DESC LIMIT 26',
        )
        .iterate(before, JSON.stringify(scope.actions), ...(status ? [status] : []))
      const { items, next } = portion(rows, 25)
      return { items: present(items, rules), next }
    },
    decide(id, decision, actor, scope, rules) {
      const row = get(id)
      ensure(row && scope.actions.includes(row.target), 'Job or action denied')
      const reject = decision === 'reject'
      ensure(
        reject || signatures(rules).has(row.signature),
        'Workflow changed. Reject obsolete delivery.',
      )
      ensure(
        (decision === 'retry' && row.status === 'failed') ||
          (decision === 'approve' && row.status === 'waiting') ||
          (reject && !['done', 'rejected'].includes(row.status)),
        'Invalid delivery decision',
      )
      const approval = reject ? null : proof(row, actor)
      ensure(reject || approval, 'Delivery permission required')
      transaction(db, () => {
        db.prepare(
          `INSERT INTO delivery_checks(id,approval) VALUES(?,?)
          ON CONFLICT(id) DO UPDATE SET approval=excluded.approval, baseline=checks, started=0`,
        ).run(id, approval)
        db.prepare('UPDATE jobs SET status=?,approver=?,due=?,error=? WHERE id=?').run(
          reject ? 'rejected' : 'pending',
          actor,
          reject ? 0 : Date.now(),
          '',
          id,
        )
      })
      return { id, status: get(id).status }
    },
    async deliver(rules, engine, audit, scope) {
      const ready = db
        .prepare(
          `SELECT id FROM jobs
        WHERE status IN ('pending','running','checking') AND due<=?
          AND (? OR target IN (SELECT value FROM json_each(?))) ORDER BY due,rowid LIMIT 20`,
        )
        .all(Date.now(), scope ? 0 : 1, JSON.stringify(scope?.actions || []))
      const results = []
      const current = signatures(rules)
      const stop = db.prepare("UPDATE jobs SET status='failed',error=? WHERE id=?")
      for (const row of ready) {
        const job = get(row.id)
        const rule = current.get(job.signature)
        const state = checks.get(job.id)
        const pin = job.approver && proof(job, job.approver)
        if (!rule) stop.run('Workflow changed', job.id)
        else if ((rule.approval || job.approver) && (!pin || state?.approval !== pin))
          stop.run('Approval no longer valid. Review before retrying.', job.id)
        else if (
          state &&
          (state.checks - state.baseline >= 256 ||
            (state.started && Date.now() - state.started >= 86400000))
        )
          stop.run('Confirmation limit reached. Inspect receiver before retrying.', job.id)
        else {
          const attempts = job.attempts + 1
          db.prepare("UPDATE jobs SET status='running',attempts=? WHERE id=?").run(attempts, job.id)
          const [id, port, action] = job.target.split('.')
          try {
            const result = await engine.invoke(id, port, action, parse(job.input), job.id)
            if (result instanceof PendingDelivery) postpone(job, result.seconds)
            else db.prepare("UPDATE jobs SET status='done',error='',due=0 WHERE id=?").run(job.id)
          } catch {
            // Legitimate waits are separate from transport or adapter failures.
            const failures = attempts - (state?.checks || 0)
            const retry = failures < (rule.attempts ?? 3)
            db.prepare('UPDATE jobs SET status=?,due=?,error=? WHERE id=?').run(
              retry ? 'pending' : 'failed',
              retry ? Date.now() + 1000 * 2 ** Math.min(10, failures) : 0,
              'Action failed or permission denied',
              job.id,
            )
          }
        }
        const status = get(job.id).status
        audit(job.id, status)
        results.push({ id: job.id, status })
      }
      return results
    },
  }
}
