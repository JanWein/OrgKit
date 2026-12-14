import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { compose } from '../core/compose.js'
import { digest, read, MAX_BYTES } from '../core/io.js'
import { activateRoutes, enqueue, jobs, reviewDeliveries } from '../core/workflows.js'
import { routeBindings, PendingDelivery } from '../core/delivery.js'
import { scratch, fixture } from './support.js'
import { launch } from './team.js'

const rule = {
  on: 'source.out.sent',
  name: 'review',
  invoke: 'target.in.receive',
  endpoints: [{ contract: 'sample/notice@1.0.0' }, {}],
  approval: true,
}
const scope = { actions: [rule.invoke] }
function emit(db, id, selected = rule, data = { id }) {
  enqueue(
    db,
    {
      subject: 'source.out',
      source: 'urn:local',
      id: String(id),
      time: new Date().toISOString(),
      dataschema: 'urn:orgkit:capability:sample%2Fnotice%401.0.0:sent',
      data,
    },
    [selected],
  )
}
test('delivery pages cross the legacy limit without disclosing other targets or shifting on new arrivals', async (t) => {
  const dir = await scratch(t)
  const team = await launch(dir)
  let db
  try {
    const { owner } = team
    assert.equal((await owner('projects')).deliveryPages, true)
    assert.deepEqual(await owner('deliverypage', {}), { items: [], next: null })
    await assert.rejects(team.agent('deliverypage', {}), /403/)
    await assert.rejects(owner('deliverypage', { before: 0 }), /cursor/)
    await assert.rejects(owner('deliverypage', { status: 'held' }), /status/)
    activateRoutes(resolve(dir, 'control/project-sales'), new Map([[rule.name, 'stable']]))
    db = new DatabaseSync(resolve(dir, 'control/project-sales/events.sqlite'))
    const insert = (i) => emit(db, i, { ...rule, invoke: 'inbox.queue.open' })
    db.exec('BEGIN IMMEDIATE')
    for (let i = 0; i < 137; i++) insert(i)
    emit(db, 'forbidden')
    db.exec('COMMIT')
    assert.equal((await owner('deliveries')).length, 100)
    let before
    const seen = []
    do {
      const page = await owner('deliverypage', { before, status: 'waiting' })
      assert.ok(page.items.length <= 25)
      for (const row of page.items) {
        assert.equal(row.target, 'inbox.queue.open')
        assert.equal(row.obsolete, true)
        assert(!Object.hasOwn(row, 'cursor'))
        seen.push(row.input.id)
      }
      if (!before) {
        insert(137)
        await owner('decide', { id: page.items[0].id, decision: 'reject' })
      }
      before = page.next
    } while (before !== null)
    assert.deepEqual(
      seen,
      Array.from({ length: 137 }, (_, i) => 136 - i),
    )
    assert.equal((await owner('deliverypage', { status: 'rejected' })).items.length, 1)
  } finally {
    db?.close()
    await team.close()
  }
})

test('checking jobs yield to an older due request even under slow dispatch', async (t) => {
  const dir = await scratch(t)
  const automatic = { ...rule, approval: false }
  activateRoutes(dir, new Map([[rule.name, 'stable']]))
  const q = jobs(dir)
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  const engine = {
    invoke(_node, _port, _action, input, delivery) {
      if (input.id !== 20)
        return new PendingDelivery(
          { op: 'invoke', delivery },
          { ok: true, pending: { retryAfterSeconds: 1 } },
        )
    },
  }
  try {
    for (let i = 0; i < 21; i++) emit(db, i, automatic)
    const dispatch = () => q.deliver([automatic], engine, () => {}, scope)
    assert.deepEqual(
      (await dispatch()).map((row) => row.status),
      Array(20).fill('checking'),
    )
    // Simulate a slow controller. All 21 entries are now due.
    db.exec('UPDATE jobs SET due=due-60000')
    assert.equal((await dispatch())[0].status, 'done')
  } finally {
    db.close()
    q.close()
  }
})

test('first reconcile after an upgrade binds new events before an unchanged apply', async (t) => {
  const dir = await scratch(t)
  const team = await launch(dir, { routes: { 'export.file.exported->inbox.queue.open': 'review' } })
  const api = team.owner
  const root = await read('examples/follow-up.json')
  const deploy = async () => api('apply', { review: (await api('plan', { root })).review })
  const state = resolve(dir, 'control/project-sales')
  try {
    await deploy()
    const [old] = await api('deliveries')
    const db = new DatabaseSync(resolve(state, 'events.sqlite'))
    try {
      db.exec('DROP TABLE workflow_routes; DROP TABLE delivery_checks')
      db.prepare('UPDATE jobs SET signature=?').run(digest(root.workflows.followup))
    } finally {
      db.close()
    }
    const resource = (await read(resolve(state, 'state.json'))).resources.find((r) => r.id === 'export')
    await writeFile(resolve(state, 'resources', resource.key, 'contacts.csv'), 'changed')
    await api('reconcile', {})
    const [fresh, obsolete] = await api('deliveries')
    assert.equal(obsolete.id, old.id)
    assert.equal(obsolete.obsolete, true)
    await api('decide', { id: fresh.id, decision: 'approve' })
    await deploy()
    assert.deepEqual(await api('dispatch', {}), [{ id: fresh.id, status: 'done' }])
  } finally {
    await team.close()
  }
})

test('only untouched manual requests from the unique matching revision can be reviewed after upgrade', async (t) => {
  const dir = await scratch(t)
  const bindings = new Map([[rule.name, 'current']])
  const q = jobs(dir, () => digest('actor'))
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    const insert = db.prepare("INSERT INTO jobs VALUES (?, '', ?, ?, 'event', ?, '{}', ?, ?, 0, '', ?)")
    for (const [id, status, attempts, actor, old] of [
      ['waiting', 'waiting', 0, '', rule],
      ['approved', 'pending', 0, 'reviewer', rule],
      ['retried', 'waiting', 1, '', rule],
      ['byOther', 'waiting', 0, 'reviewer', rule],
      ['changed', 'waiting', 0, '', { ...rule, attempts: 5 }],
      ['automatic', 'pending', 0, '', { ...rule, approval: false }],
      ['failed', 'failed', 2, 'reviewer', rule],
    ])
      insert.run(id, rule.name, digest(old), rule.invoke, status, attempts, actor)
    const eligible = () =>
      q
        .list(scope, [rule])
        .filter((job) => !job.obsolete)
        .map((job) => job.id)
    activateRoutes(dir, bindings, { verify: true })
    assert.deepEqual(eligible(), [])
    // No late adoption on a subsequent check or following a route change.
    activateRoutes(dir, bindings, { verify: true, firstRevision: [rule] })
    assert.deepEqual(eligible(), [])
    db.exec('DELETE FROM workflow_routes')
    activateRoutes(dir, bindings, { verify: true, firstRevision: [rule] })
    assert.deepEqual(eligible(), ['waiting'])
    assert.equal(q.list(scope, [rule]).find((job) => job.id === 'waiting').status, 'waiting')
    assert.throws(() => q.decide('approved', 'approve', 'reviewer', scope, [rule]), /obsolete/)
    q.decide('waiting', 'approve', 'reviewer', scope, [rule])
    const calls = []
    await q.deliver(
      [rule],
      {
        invoke(...args) {
          calls.push(args[4])
        },
      },
      () => {},
      scope,
    )
    assert.deepEqual(calls, ['waiting'])
  } finally {
    db.close()
    q.close()
  }
})

test('reviewing legacy requests is read-only and stable across a metrics read', async (t) => {
  const dir = await scratch(t)
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    db.exec(`CREATE TABLE jobs(
      id TEXT PRIMARY KEY, created TEXT, name TEXT, signature TEXT, event TEXT, target TEXT, input TEXT,
      status TEXT, attempts INTEGER, due INTEGER, error TEXT, approver TEXT)`)
    db.prepare("INSERT INTO jobs VALUES ('one','',?,?,'event',?,'{}','waiting',0,0,'','')").run(
      rule.name,
      digest(rule),
      rule.invoke,
    )
    const review = () => reviewDeliveries(dir, [rule], new Map())
    const before = review()
    assert.deepEqual(before.impact[0].counts, { waiting: 1 })
    assert.equal(before.impact[0].destination, undefined)
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get().n, 1)
    const queue = jobs(dir)
    try {
      assert.deepEqual(queue.counts(), { waiting: 1 })
      assert.deepEqual(review(), before)
    } finally {
      queue.close()
    }
    db.exec("UPDATE jobs SET status='running', attempts=2")
    const running = review()
    assert.notEqual(running.fingerprint, before.fingerprint)
    assert.equal(running.impact[0].attempted, 1)
    assert.deepEqual(running.impact[0].counts, { running: 1 })
    db.exec("INSERT INTO delivery_checks(id,checks) VALUES('one',1)")
    assert.notEqual(review().fingerprint, running.fingerprint)
  } finally {
    db.close()
  }
})

test('large inputs yield shorter pages without skipping a delivery', async (t) => {
  const dir = await scratch(t)
  activateRoutes(dir, new Map([[rule.name, 'stable']]))
  const q = jobs(dir)
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    for (let i = 0; i < 4; i++) emit(db, i, rule, { id: i, text: 'A'.repeat(MAX_BYTES - 512) })
    const first = q.page(scope, [rule], {})
    assert.deepEqual(
      first.items.map((j) => j.input.id),
      [3, 2],
    )
    const next = q.page(scope, [rule], { before: first.next })
    assert.deepEqual(
      next.items.map((j) => j.input.id),
      [1, 0],
    )
    assert.equal(next.next, null)
  } finally {
    db.close()
    q.close()
  }
})

test('only an unambiguous bounded wait for a workflow action is accepted', () => {
  const request = { op: 'invoke', delivery: 'b'.repeat(64) }
  const reply = { ok: true, pending: { retryAfterSeconds: 7 } }
  assert.equal(new PendingDelivery(request, reply).seconds, 7)
  for (const candidate of [
    { op: 'invoke' },
    { ...request, op: 'status' },
    { ...request, delivery: 'wrong' },
  ])
    assert.throws(() => new PendingDelivery(candidate, reply), /pending delay/)
  for (const response of [
    { ...reply, output: null },
    { ...reply, events: [] },
    { ok: false, pending: reply.pending },
    { ok: true, pending: { ...reply.pending, id: 'server' } },
    ...[0, -1, '5', 1.25, 3601, null].map((retryAfterSeconds) => ({
      ok: true,
      pending: { retryAfterSeconds },
    })),
  ])
    assert.throws(() => new PendingDelivery(request, response), /pending delay/)
})

test('checking is atomic, bounded, and requires explicit review to resume after expiry', async (t) => {
  const dir = await scratch(t)
  activateRoutes(dir, new Map([[rule.name, 'stable']]))
  const q = jobs(dir, () => digest('actor'))
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    emit(db, 1)
    const row = () => q.list(scope, [rule])[0]
    const { id } = row()
    const decide = (decision) => q.decide(id, decision, 'reviewer', scope, [rule])
    let calls = 0
    const engine = {
      async invoke(...args) {
        calls++
        assert.equal(args[4], id)
        return new PendingDelivery(
          { op: 'invoke', delivery: id },
          { ok: true, pending: { retryAfterSeconds: 1 } },
        )
      },
    }
    const send = async () => (await q.deliver([rule], engine, () => {}, scope))[0]?.status
    decide('approve')
    db.exec(
      "CREATE TRIGGER broken BEFORE UPDATE OF status ON jobs WHEN NEW.status='checking' BEGIN SELECT RAISE(ABORT,'write failure'); END",
    )
    assert.equal(await send(), 'pending')
    assert.equal(row().checks, 0)
    db.exec('DROP TRIGGER broken; UPDATE jobs SET due=0')
    assert.equal(await send(), 'checking')
    assert.equal(row().checks, 1)
    assert.equal(calls, 2)
    db.exec('UPDATE jobs SET due=0; UPDATE delivery_checks SET started=1')
    assert.equal(await send(), 'failed')
    assert.equal(calls, 2)
    assert.match(row().error, /limit/)
    decide('retry')
    assert.equal(await send(), 'checking')
    assert.equal(calls, 3)
    db.exec('UPDATE jobs SET due=0,attempts=257; UPDATE delivery_checks SET checks=baseline+256')
    assert.equal(await send(), 'failed')
    assert.equal(calls, 3)
    decide('retry')
    assert.equal(await send(), 'checking')
    assert.equal(calls, 4)
  } finally {
    db.close()
    q.close()
  }
})

test('old unbound approvals and changes to the reviewed input fail closed', async (t) => {
  const dir = await scratch(t)
  activateRoutes(dir, new Map([[rule.name, 'stable']]))
  const q = jobs(dir, () => digest('actor'))
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    emit(db, 1)
    const [old] = q.list(scope, [rule])
    db.prepare("UPDATE jobs SET signature=?,status='pending',approver='operator'").run(digest(rule))
    assert.equal(q.list(scope, [rule])[0].obsolete, true)
    emit(db, 2)
    const [second] = q.list(scope, [rule])
    q.decide(second.id, 'approve', 'operator', scope, [rule])
    db.prepare('UPDATE jobs SET input=? WHERE id=?').run('{"id":3}', second.id)
    let calls = 0
    const results = await q.deliver(
      [rule],
      {
        invoke() {
          calls++
        },
      },
      () => {},
      null,
    )
    assert.deepEqual(
      results,
      [old, second].map(({ id }) => ({ id, status: 'failed' })),
    )
    assert.equal(calls, 0)
    assert.throws(() => q.decide(old.id, 'retry', 'operator', scope, [rule]), /obsolete/)
  } finally {
    db.close()
    q.close()
  }
})

test('review bindings follow concrete leaf ports and dependencies but permit unrelated edits', async (t) => {
  const { catalog } = await fixture(t)
  const plan = await compose(catalog, await read('examples/follow-up.json'))
  const bind = (p) => routeBindings(p, catalog).get('followup')
  const baseline = bind(plan)
  const other = structuredClone(plan)
  other.steps.find((s) => s.id === 'welcome').inputs.extra = 'different'
  assert.equal(bind(other), baseline)
  const upstream = structuredClone(plan)
  upstream.steps.find((s) => s.id === 'audience').inputs.limit = 17
  assert.notEqual(bind(upstream), baseline)
  const child = structuredClone(plan)
  const leaf = child.steps.find((s) => s.id === 'inbox')
  leaf.id = 'inbox/desk'
  leaf.aliases = [{ id: 'inbox', port: 'queue', target: 'queue' }]
  assert.notEqual(bind(child), baseline)
  const inner = bind(child)
  leaf.id = 'inbox/other'
  assert.notEqual(bind(child), inner)
  const original = catalog.packages.get('north/inbox@1.0.0')
  original.signer = digest('other publisher')
  assert.notEqual(bind(plan), baseline)
})
