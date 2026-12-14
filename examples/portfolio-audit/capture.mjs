// SPDX-License-Identifier: MIT
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual as same } from 'node:util'
import { check, checkedPath, digest, fields, hex, parseJSON, readJSON } from './files.mjs'
import { checkTeams, uuid, validateDesired } from './review.mjs'
import { checkInstallation } from './installation.mjs'
import { checkReceipts, checkStagedReceipts } from './receipts.mjs'

// Sources from the verified OrgKit 1.15.0 portable distribution, not the worker being examined.
export const trusted = {
  'projects.mjs': '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead',
  'check/provider.mjs': '20c7bb9a29b7a711ecbe645665cf5301ce5827990f53a154ba0f55c5c382818f',
  'issues/status/provider.mjs': '20c7bb9a29b7a711ecbe645665cf5301ce5827990f53a154ba0f55c5c382818f',
  'issues/checked-issues.mjs': 'cf384b6879dcdc1f786896d6d6662b34697f88c2b2e1a63a5cb8ba4b75a20879',
  'issues/sdk.mjs': '11c1dc701e3731e2a77277acc547fb759bae67d4f0935965f562d147d9f43436',
}

const project = 'portfolio'
const state = 'control/project-portfolio/'
const pairsLimit = 1000

// Keep a read transaction open on both of the service lock databases.
// In rollback-journal mode a running server holds an exclusive lock.
export async function database(base, file, body) {
  const db = new DatabaseSync(await checkedPath(base, file), { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN')
    check(db.prepare('PRAGMA journal_mode').get().journal_mode === 'delete')
    db.prepare('SELECT count(*) FROM sqlite_schema').get()
    return await body(db)
  } finally {
    db.close()
  }
}

export function rows(db, sql, limit = pairsLimit, ...args) {
  const items = []
  for (const row of db.prepare(sql).iterate(...args)) {
    check(items.length < limit)
    items.push({ ...row })
  }
  return items
}

export function ledgerEvidence(db, review) {
  check(
    !db.prepare('SELECT 1 FROM paused WHERE project=?').get(project) &&
      !db.prepare('SELECT 1 FROM interrupted WHERE project=?').get(project),
  )
  const [revision] = rows(db, 'SELECT * FROM revisions WHERE project=?', 1, project)
  check(revision?.n === 1 && revision.actor === 'operator' && revision.fingerprint === review.revision)
  const desired = parseJSON(revision.body)
  check(digest(desired) === review.revision && digest(desired.lock) === review.lock)
  validateDesired(desired, review.teams)
  // Reproduce the exact audit hash chain, then locate the proposal, application
  // attempt and successful commit of the same review in chronological order.
  const trail = rows(db, 'SELECT * FROM audit WHERE project=? ORDER BY n', 100000, project)
  let previous = '',
    proposed,
    started,
    applied
  for (const [index, { hash, ...record }] of trail.entries()) {
    check(record.n === index + 1 && record.previous === previous && digest(record) === hash)
    previous = hash
    const { operation, outcome, actor, target } = record
    // Permission denials are audited before the Hub even reads a proposal ID.
    if (outcome === 'denied' && target === '') continue
    if (operation === 'propose' && digest(target) === review.proposal) {
      check(!proposed && actor === 'planner' && outcome === 'succeeded' && uuid(target))
      proposed = target
    }
    if (operation === 'apply') {
      check(proposed && actor === 'operator' && target === 'planner@' + proposed)
      if (outcome === 'started') {
        check(!started && Date.parse(record.at) < review.expires)
        started = true
      } else {
        check(started && outcome === 'succeeded' && !applied)
        applied = index
      }
    }
    if (operation === 'destroy' || (operation === 'reject' && target === proposed)) check(false)
    if (operation === 'delivery' || operation.endsWith('Delivery')) check(applied)
  }
  check(applied)
  return { desired, audit: trail.slice(applied), chain: { rows: trail.length, head: previous } }
}

export function examineEvents(db, audit, workflows, teams, staged = false) {
  const [stream] = rows(db, 'SELECT id FROM stream', 1)
  check(uuid(stream.id))
  const routes = rows(db, 'SELECT * FROM workflow_routes', workflows.length)
  check(routes.length === workflows.length)
  const jobs = rows(
    db,
    'SELECT j.*, c.id AS decision, c.approval, c.checks, c.baseline, c.started FROM jobs j LEFT JOIN delivery_checks c ON c.id=j.id ORDER BY j.rowid',
    2 * pairsLimit,
  )
  const decisions = db.prepare('SELECT count(*) AS n FROM delivery_checks').get().n
  check(decisions === (staged ? jobs.filter((j) => j.decision !== null).length : jobs.length))
  const ids = new Set(jobs.map((j) => j.id))
  for (const row of audit) {
    if (
      row.operation === 'delivery' ||
      (row.operation.endsWith('Delivery') && row.outcome === 'succeeded')
    )
      check(ids.has(row.target))
  }
  const events = new Map(),
    seen = new Set(),
    heads = new Map(),
    passed = new Set()
  const entries = rows(db, 'SELECT seq,envelope FROM events ORDER BY seq', 20000)
  for (const row of entries) {
    const event = parseJSON(row.envelope)
    check(
      uuid(event.id) &&
        !seen.has(event.id) &&
        event.source === 'urn:orgkit:deployment:' + stream.id &&
        event.datacontenttype === 'application/json' &&
        event.specversion === '1.0',
    )
    seen.add(event.id)
    const team = teams.find((t) => t.project === event.data.project)
    const { commit } = event.data
    check(team && typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
    const revision = team.id + '@' + commit
    if (event.type === 'orgkit.forge.revision.changed.v1') {
      fields(event.data, 'project', 'commit')
      check(
        event.subject === 'projects/' + team.id + '.head' &&
          event.dataschema === 'urn:orgkit:capability:forge%2Frevision%401.0.0:changed',
      )
      heads.set(team.id, commit)
      continue
    }
    if (event.type === 'orgkit.forge.commit-status.passed.v1') {
      check(heads.get(team.id) === commit && !passed.has(revision))
      passed.add(revision)
    } else check(event.type === 'orgkit.forge.queue.created.v1' && passed.has(revision))
    events.set(event.id, event)
  }
  check(events.size === jobs.length)
  for (const job of jobs) {
    const rule = workflows.find((w) => w.name === job.name)
    const route = routes.find((r) => r.name === job.name)
    check(
      rule &&
        route &&
        uuid(route.epoch) &&
        hex(route.binding) &&
        job.signature === digest([rule, route.epoch]),
    )
    const event = events.get(job.event)
    const [, teamId, name] = job.name.split('/')
    const team = teams.find((t) => t.id === teamId)
    const review = name === 'review'
    const contract = review ? 'commit-status' : 'queue'
    const action = review ? 'passed' : 'created'
    // The exported status is aliased by the outer portfolio. The queue is
    // exported by the individual project even though the desk emits the event.
    check(
      team &&
        event &&
        event.time === job.created &&
        event.specversion === '1.0' &&
        event.subject === (review ? 'projects.' + teamId : 'projects/' + teamId + '.queue') &&
        event.dataschema === 'urn:orgkit:capability:forge%2F' + contract + '%401.0.0:' + action &&
        event.type === 'orgkit.forge.' + contract + '.' + action + '.v1' &&
        job.id === digest([event.source, event.id, rule.name]) &&
        JSON.stringify(event.data) === job.input,
    )
    events.delete(job.event)
  }
  return { jobs, routes, stream: stream.id, entries }
}

export function checkHub(config, workflows, teams) {
  fields(config, 'apiVersion', 'port', 'storage', 'projects', 'identities')
  fields(config.projects, 'portfolio')
  fields(config.identities, 'planner', 'operator', 'agent')
  const p = config.projects.portfolio
  fields(p, 'policy', 'root', 'dualControl', 'routes')
  check(
    config.storage === 'control' &&
      p.dualControl === true &&
      p.policy === 'policy.json' &&
      p.root === 'company.json' &&
      config.apiVersion === 'orgkit/hub-v1' &&
      Number.isInteger(config.port) &&
      config.port > 0 &&
      config.port <= 65535,
  )
  check(same(p.routes, Object.fromEntries(workflows.map((r) => [r.on + '->' + r.invoke, 'review']))))
  const reads = teams.flatMap(({ id }) =>
    ['head.current', 'result.current', 'queue.recent', 'channel.recent'].map(
      (k) => 'projects/' + id + '.' + k,
    ),
  )
  for (const [role, permissions, actions] of [
    ['agent', [], reads],
    ['planner', ['catalog', 'plan', 'history', 'destroy'], []],
    [
      'operator',
      [
        'catalog',
        'plan',
        'deploy',
        'prune',
        'destroy',
        'status',
        'events',
        'audit',
        'metrics',
        'deliveries',
        'reconcile',
        'history',
      ],
      [...reads, ...workflows.map((r) => r.invoke)],
    ],
  ]) {
    const identity = config.identities[role]
    fields(identity, 'tokenEnv', 'projects')
    fields(identity.projects, 'portfolio')
    const grants = identity.projects.portfolio
    fields(grants, 'permissions', 'actions')
    check(
      identity.tokenEnv === 'ORGKIT_' + role.toUpperCase() &&
        same(grants.actions.sort(), actions.sort()) &&
        same(grants.permissions.sort(), permissions.sort()),
    )
  }
}

export async function workerEvidence(base, team, paths, audit, jobs, staged = false) {
  const prefix = 'projects/' + team.id + '/'
  const resource = (name, db, fn) => {
    const key = paths.get(prefix + name)
    check(hex(key))
    return database(base, 'workloads/' + key + '/' + db + '.sqlite', fn)
  }
  const { tickets, attempts } = await resource('desk/tracker', 'project', (db) => ({
    tickets: rows(db, 'SELECT * FROM receipts'),
    attempts: rows(db, 'SELECT id,data FROM attempts'),
  }))
  const notices = await resource('desk/team', 'project', (db) => rows(db, 'SELECT * FROM receipts'))
  const verify = staged ? checkStagedReceipts : checkReceipts
  const pairs = verify({
    team,
    jobs: jobs.filter((j) => j.name.startsWith(prefix)),
    audit,
    tickets,
    notices,
    attempts,
  })
  const passed = await resource('check', 'check', (db) => rows(db, 'SELECT identity FROM passed'))
  const keys = new Set(passed.map((r) => r.identity))
  check(keys.size === pairs.length)
  for (const { commit } of pairs) {
    check(
      keys.has(
        JSON.stringify([
          team.gitea.url,
          team.commitStatus.context,
          team.commitStatus.creator,
          team.project,
          commit,
        ]),
      ),
    )
  }
  const delivery = { id: team.id, records: pairs }
  return staged ? { delivery, tickets, attempts, notices } : delivery
}

export async function capture(base, review, reviewSha256, stage) {
  fields(review, 'apiVersion', 'teams', 'proposal', 'expires', 'revision', 'lock')
  check(
    review.apiVersion === 'orgkit/portfolio-review-v1' &&
      hex(review.lock) &&
      hex(review.revision) &&
      hex(review.proposal) &&
      Number.isSafeInteger(review.expires),
  )
  const { teams } = review
  checkTeams(teams)
  stage('stop the Hub and worker and check the local storage')
  return database(base, 'control/leader.sqlite', () =>
    database(base, 'workloads/.orgkit-worker.sqlite', async () => {
      stage('check the approved revision and Hub audit chain')
      const { desired, audit, chain } = await database(base, 'control/control.sqlite', (db) =>
        ledgerEvidence(db, review),
      )
      checkHub(await readJSON(base, 'hub.json'), desired.workflows, teams)
      check(same(await readJSON(base, 'company.json'), desired.root))
      const { lock, workflows } = desired
      stage('check the signed catalog, adapters, rules and resource bindings')
      const current = await readJSON(base, state + 'state.json')
      check(current.apiVersion === 'orgkit/state-v1')
      stage('check the approved workflows and source events')
      const { jobs, routes } = await database(base, state + 'events.sqlite', (db) =>
        examineEvents(db, audit, workflows, teams),
      )
      stage('check the signed catalog, adapters, rules and resource bindings')
      const paths = await checkInstallation({
        base,
        teams,
        lock,
        resources: current.resources,
        trusted,
        workflows,
        routes,
      })
      stage('check decisions, CI results and retained worker receipts')
      const deliveries = []
      for (const team of teams) deliveries.push(await workerEvidence(base, team, paths, audit, jobs))
      return { apiVersion: 'orgkit/portfolio-receipt-v1', reviewSha256, review, chain, deliveries }
    }),
  )
}
