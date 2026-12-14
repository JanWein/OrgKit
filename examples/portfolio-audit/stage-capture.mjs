// SPDX-License-Identifier: MIT
import { isDeepStrictEqual as same } from 'node:util'
import { check, digest, readJSON } from './files.mjs'
import { database, examineEvents, checkHub, workerEvidence, trusted } from './capture.mjs'
import { installationEvidence } from './installation.mjs'
import { stageLedger } from './stage-ledger.mjs'
import { checkStageReview, connectionDigest } from './stage-review.mjs'

const state = 'control/project-portfolio/'
const ordered = (rows, key) =>
  rows.slice().sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0))

// The initial installation already grants access to the full group. Only the
// active subset should have deployed resources, event routes and worker state.
function permissions(teams) {
  return teams.flatMap(({ id }) => {
    const p = 'projects/' + id + '/'
    return [
      { on: p + 'check.result.passed', invoke: p + 'desk.queue.open' },
      { on: p + 'desk.queue.created', invoke: p + 'desk.channel.post' },
    ]
  })
}

// Project the current stores onto the identities present at a checkpoint.
// Only pending decisions may change. Include the original event, epoch,
// job payload and target even for a request which was still waiting.
export function retained(checkpoint, evidence) {
  const { entries, jobs, routes, stream, revisions, resources, workers } = evidence
  const { deliveries, events, review } = checkpoint
  check(entries.length >= events && revisions.length >= review.revision)
  const teams = new Set(deliveries.map((d) => d.id))
  const active = (path) => teams.has(path.split('/')[1])
  const states = new Map()
  for (const { records } of deliveries)
    for (const record of records) {
      states.set(record.review, record.reviewState)
      if (record.notify) states.set(record.notify, record.notifyState)
    }
  const original = jobs.filter((j) => states.has(j.id))
  check(original.length === states.size)
  const completed = (row) => states.get(row.id) === 'done'
  const receipts = workers
    .filter(({ delivery }) => teams.has(delivery.id))
    .map(({ delivery, tickets, notices, attempts }) => [
      delivery.id,
      ...[tickets, notices, attempts].map((rows) => ordered(rows.filter(completed), 'id')),
    ])
  return digest([
    revisions.slice(0, review.revision),
    stream,
    entries.slice(0, events),
    ordered(
      routes.filter((route) => active(route.name)),
      'name',
    ),
    ordered(
      resources.filter((r) => active(r.id)),
      'id',
    ),
    ordered(original, 'id').map((job) => {
      if (states.get(job.id) !== 'waiting') return job
      const { id, created, name, signature, event, target, input } = job
      return { id, created, name, signature, event, target, input }
    }),
    receipts,
  ])
}

export async function captureStage(base, review, reviewSha256, prior, stage) {
  const { active, version } = checkStageReview(review, prior)
  const { targets } = review
  const before = prior?.checkpoint
  stage('stop the Hub and worker and check the local storage')
  return database(base, 'control/leader.sqlite', () =>
    database(base, 'workloads/.orgkit-worker.sqlite', async () => {
      stage('check both the approved history and the audit chain')
      const ledger = await database(base, 'control/control.sqlite', (db) =>
        stageLedger(db, review, before),
      )
      const { desired, audit, chain, revisions } = ledger
      const { lock, workflows } = desired
      stage('check the current company root, roles and route permissions')
      checkHub(await readJSON(base, 'hub.json'), permissions(targets.teams), targets.teams)
      check(same(await readJSON(base, 'company.json'), desired.root))
      const current = await readJSON(base, state + 'state.json')
      check(current.apiVersion === 'orgkit/state-v1')
      const { resources } = current
      stage('check the source events and delivery routes')
      const events = await database(base, state + 'events.sqlite', (db) =>
        examineEvents(db, audit, workflows, active, true),
      )
      check(new Set(events.routes.map((r) => r.epoch)).size === events.routes.length)
      stage('check both signed roots, operator targets and deployed bindings')
      const { workloads: paths, connections } = await installationEvidence({
        base,
        teams: active,
        lock,
        resources,
        trusted,
        workflows,
        routes: events.routes,
        rollout: { ...targets, version },
      })
      stage('check decisions, CI results and retained worker receipts')
      const workers = []
      for (const team of active)
        workers.push(await workerEvidence(base, team, paths, audit, events.jobs, true))
      const evidence = { ...events, revisions, resources, workers }
      if (before) {
        stage('check the original routes, resources, requests and receipts')
        check(retained(before, evidence) === before.retained)
      }
      const result = {
        apiVersion: 'orgkit/portfolio-checkpoint-v1',
        reviewSha256,
        review,
        chain,
        events: events.entries.length,
        connections: connectionDigest(connections),
        deliveries: workers.map((w) => w.delivery),
      }
      return { ...result, retained: retained(result, evidence) }
    }),
  )
}
