// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { ledger } from '../core/ledger.js'
import { digest } from '../examples/portfolio-audit/files.mjs'
import { changesFor } from '../examples/portfolio-audit/review.mjs'
import { stageLedger } from '../examples/portfolio-audit/stage-ledger.mjs'
import {
  checkStageReview,
  prepareStage,
  connectionDigest,
} from '../examples/portfolio-audit/stage-review.mjs'
import { scratch } from './support.js'

const project = 'portfolio'
const old = '0.9.0'
const full = '1.0.0'
const ref = (slug, version = full) => 'forge/' + slug + '@' + version
const team = (id, repositoryId) => ({
  id,
  project: id,
  gitea: { url: 'https://code.test/api/v1/repos/demo/' + id + '/', repositoryId, author: 'writer' },
  commitStatus: { context: 'ci/' + id, creator: 'ci' },
  matrix: {
    url: 'https://chat.test/_matrix/client/v3/rooms/%21' + id + '%3Achat.test/',
    sender: '@writer:chat.test',
  },
})
const targets = {
  teams: [team('mobile', 12), team('web', 13)],
  initial: ['web'],
  publisher: digest('publisher'),
  versions: { [old]: digest(ref('live-portfolio', old)), [full]: digest(ref('live-portfolio')) },
}

// Synthetic proposal bodies keep the ledger tests independent of deployment,
// network access and system clocks outside the Hub process.
function proposal(revision) {
  const teams = targets.teams.filter(({ id }) => revision || targets.initial.includes(id))
  const portfolio = ref('live-portfolio', revision ? full : old)
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'recipient/company',
    version: full,
    title: 'IT and project delivery',
    icon: 'layers',
    nodes: { projects: { use: portfolio } },
    provides: {},
    exports: {},
  }
  const changes = changesFor(teams)
  const providers = {},
    connections = {},
    workflows = []
  for (const step of changes) {
    providers[step.package] = digest(step.package)
    connections[step.id] = digest(step.id)
    if (revision && targets.initial.includes(step.id.split('/')[1])) step.operation = 'check'
  }
  const selections = {}
  const shared = ['live-desk', 'checked-project', 'revision', 'commit-status', 'queue', 'channel']
  for (const name of [
    portfolio,
    ...shared.map((slug) => ref(slug)),
    ...Object.keys(providers).map((provider) => provider + '@' + full),
  ])
    selections[name] = { version: name.split('@')[1], sha256: digest(name) }
  const inputs = {}
  for (const { id, gitea, matrix } of teams) {
    root.provides[id] = ref('commit-status')
    root.exports[id] = 'projects.' + id
    const prefix = 'projects/' + id + '/'
    function endpoint(slug, contract, destination) {
      const provider = 'forge/' + slug
      return {
        contract: ref(contract),
        provider,
        package: provider,
        version: full,
        adapter: providers[provider],
        destination,
        inputs: digest(inputs),
      }
    }
    const status = endpoint('gitea-status', 'commit-status', gitea.url)
    const queue = endpoint('gitea-issues', 'queue', gitea.url)
    const room = endpoint('matrix', 'channel', matrix.url)
    const rule = (name, on, invoke, endpoints) => ({
      name: prefix + name,
      on: prefix + on,
      invoke: prefix + invoke,
      approval: true,
      attempts: 1,
      endpoints,
    })
    workflows.push(
      rule('review', 'check.result.passed', 'desk.queue.open', [status, queue]),
      rule('notify', 'desk.queue.created', 'desk.channel.post', [queue, room]),
    )
  }
  const lock = {
    apiVersion: 'orgkit/lock-v1',
    root: digest({ root, inputs }),
    selections,
    providers,
    connections,
  }
  return {
    actor: 'planner',
    review: randomUUID(),
    destroy: false,
    revision,
    expires: Date.now() + 300000,
    changes,
    root,
    inputs,
    lock,
    workflows,
  }
}

const desired = ({ root, inputs, lock, workflows }) => ({ root, inputs, lock, workflows })
const prior = (data) => {
  const checkpoint = { ...data, connections: connectionDigest(proposal(1).lock.connections) }
  return { checkpoint, sha256: digest(checkpoint), signer: digest('auditor') }
}

test('stage review binds both portfolio releases, retained connections and the independent predecessor', () => {
  const start = proposal(0)
  const first = prepareStage(start, targets)
  const before = prior({ review: first, chain: { rows: 3, head: digest('checkpoint') } })
  const next = proposal(1)
  const second = prepareStage([next], targets, before)
  assert.equal(first.revision, 1)
  assert.equal(second.revision, 2)
  assert.equal(first.previous, null)
  assert.deepEqual(second.previous, { sha256: before.sha256, signer: before.signer })
  assert.equal(second.base, first.base)
  assert.equal(second.desired, digest(desired(next)))
  assert.equal(second.proposal, digest(next.review))
  assert(!JSON.stringify(second).includes(next.review))
  assert.throws(() => prepareStage(next, targets))
  assert.throws(() => prepareStage(start, targets, before))
  assert.throws(() => prepareStage(next, targets, { ...before, signer: targets.publisher }))
  assert.throws(() => checkStageReview(second, { ...before, sha256: digest('other') }))
  assert.throws(() => checkStageReview(second, { ...before, signer: digest('other') }))
  for (const change of [
    (p) => (p.review = start.review),
    (p) => (p.expires = 0),
    (p) => (p.actor = 'operator'),
    (p) => (p.changes.find((row) => row.operation === 'check').operation = 'create'),
    (p) => (p.lock.connections['projects/web/repo'] = digest('other')),
    (p) => (p.lock.connections['projects/mobile/desk/team'] = digest('different reserved writer')),
    (p) => (p.lock.selections[ref('live-portfolio')].sha256 = digest('other')),
    (p) => (p.lock.selections[ref('checked-project')].sha256 = digest('other')),
    (p) => (p.lock.providers['forge/gitea'] = digest('other')),
    (p) => (p.workflows[0].approval = false),
  ]) {
    const altered = structuredClone(next)
    change(altered)
    assert.throws(() => prepareStage(altered, targets, before), Error, String(change))
  }
  const changed = structuredClone(targets)
  changed.teams[0].gitea.author = 'another'
  assert.throws(() => prepareStage(next, changed, before))
})

function inspect(file, fn) {
  const db = new DatabaseSync(file)
  try {
    // Each mutation is local to this reader and rolls back on close.
    db.exec('BEGIN')
    return fn(db)
  } finally {
    db.close()
  }
}

async function rollout(t, { gap, early = false, missing = false } = {}) {
  const file = resolve(await scratch(t), 'control.sqlite')
  const log = ledger(file)
  const start = proposal(0)
  const next = proposal(1)
  const propose = (p) => log.audit(project, 'planner', 'propose', 'succeeded', 0, p.review)
  const apply = (p, record = true) => {
    const audit = (outcome) => log.audit(project, 'operator', 'apply', outcome, 0, 'planner@' + p.review)
    audit('started')
    log.save(project, 'operator', desired(p), record ? () => audit('succeeded') : undefined)
  }
  const dispatch = (name) => {
    const write = (outcome) => log.audit(project, 'operator', name, outcome, 0, digest('job'))
    if (name === 'delivery') return write('done')
    write('started')
    write(name === 'deliveryDecision' ? 'failed' : 'succeeded')
  }
  try {
    const review = prepareStage(start, targets)
    propose(start)
    apply(start)
    if (early) propose(next)
    const initial = inspect(file, (db) => stageLedger(db, review))
    assert.deepEqual(initial.desired, desired(start))
    const checkpoint = { review, chain: initial.chain }
    const second = prepareStage(next, targets, prior(checkpoint))
    if (!early) propose(next)
    if (gap) dispatch(gap)
    apply(next, !missing)
    if (!missing) {
      dispatch('approveDelivery')
      dispatch('delivery')
    }
    const { cursor, items } = log.trail(project)
    const chain = { rows: cursor, head: items.at(-1).hash }
    return { file, checkpoint, second, next, chain }
  } finally {
    log.close()
  }
}

test('the verified SQLite prefix continues through expansion and later operator delivery', async (t) => {
  const { file, checkpoint, second, next, chain } = await rollout(t)
  assert.equal(checkpoint.chain.rows, 3)
  const result = inspect(file, (db) => stageLedger(db, second, checkpoint))
  assert.deepEqual(result.chain, chain)
  assert.deepEqual(result.desired, desired(next))
  assert.deepEqual(
    result.revisions.map((row) => row.fingerprint),
    [checkpoint.review.desired, second.desired],
  )
  assert.equal(result.audit.at(-1).operation, 'delivery')
  assert.equal(result.audit.at(-1).outcome, 'done')
  assert.throws(() => inspect(file, (db) => stageLedger(db, second)))
  assert.throws(() => inspect(file, (db) => stageLedger(db, checkpoint.review)))
})

test('a different valid hash chain cannot replace the witnessed deployment', async (t) => {
  const { file, checkpoint, second, next } = await rollout(t)
  inspect(file, (db) => {
    const rows = db.prepare('SELECT * FROM audit WHERE project=? ORDER BY n').all(project)
    const change = db.prepare('UPDATE audit SET duration=?,previous=?,hash=? WHERE project=? AND n=?')
    let previous = ''
    for (const row of rows) {
      const { hash, ...record } = row
      if (record.n === 1) record.duration++
      record.previous = previous
      previous = digest(record)
      assert.notEqual(previous, hash)
      change.run(record.duration, record.previous, previous, project, record.n)
    }
    assert.throws(() => stageLedger(db, second, checkpoint))
    // The branch is internally consistent. Only replacing the independent
    // checkpoint too would make the local continuity check pass.
    const other = structuredClone(checkpoint)
    other.chain.head = db
      .prepare('SELECT hash FROM audit WHERE project=? AND n=?')
      .get(project, other.chain.rows).hash
    assert.notEqual(other.chain.head, checkpoint.chain.head)
    const alternate = prepareStage(next, targets, prior(other))
    assert.equal(stageLedger(db, alternate, other).chain.head, previous)
  })
})

test('both revisions, review fingerprints and successful applies must survive', async (t) => {
  const { file, checkpoint, second } = await rollout(t)
  for (const sql of [
    'DELETE FROM revisions WHERE n=1',
    'DELETE FROM revisions WHERE n=2',
    "UPDATE revisions SET actor='planner' WHERE n=2",
    'UPDATE revisions SET fingerprint=lower(hex(zeroblob(32))) WHERE n=1',
    'UPDATE revisions SET fingerprint=lower(hex(zeroblob(32))) WHERE n=2',
    'UPDATE revisions SET body=(SELECT body FROM revisions WHERE n=1) WHERE n=2',
    "UPDATE audit SET actor='agent' WHERE n=5",
    'DELETE FROM audit WHERE n=3',
    "INSERT INTO paused VALUES ('portfolio','paused')",
    "INSERT INTO interrupted VALUES ('portfolio','{}','stale')",
  ]) {
    inspect(file, (db) => {
      db.exec(sql)
      assert.throws(() => stageLedger(db, second, checkpoint), Error, sql)
    })
  }
  for (const key of ['proposal', 'lock', 'desired', 'base']) {
    const changed = { [key]: digest('other') }
    inspect(file, (db) => {
      assert.throws(() => stageLedger(db, { ...second, ...changed }, checkpoint))
      const prior = { ...checkpoint, review: { ...checkpoint.review, ...changed } }
      assert.throws(() => stageLedger(db, second, prior))
    })
  }
  const missing = await rollout(t, { missing: true })
  assert.throws(() => inspect(missing.file, (db) => stageLedger(db, missing.second, missing.checkpoint)))
})

test('expansion needs a fresh proposal and a quiet delivery queue until the next successful apply', async (t) => {
  for (const options of [
    { early: true },
    ...['approveDelivery', 'retryDelivery', 'rejectDelivery', 'deliveryDecision', 'delivery'].map(
      (gap) => ({ gap }),
    ),
  ]) {
    const { file, checkpoint, second } = await rollout(t, options)
    inspect(file, (db) => {
      assert.throws(() => stageLedger(db, second, checkpoint), Error, JSON.stringify(options))
    })
  }
})
