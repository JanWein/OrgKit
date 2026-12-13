import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, write } from '../core/io.js'
import { ledger } from '../core/ledger.js'
import { scratch } from './support.js'
import { launch } from './team.js'

test('legacy pauses, failed writes, damaged and misplaced attempts cannot supply a new design', async (t) => {
  let db, log
  t.after(() => {
    log?.close()
    db?.close()
  })
  const file = resolve(await scratch(t), 'control.sqlite')
  db = new DatabaseSync(file)
  db.exec(`CREATE TABLE paused(project TEXT PRIMARY KEY, reason TEXT);
    INSERT INTO paused VALUES('legacy','stopped')`)
  log = ledger(file)
  assert.equal(log.paused('legacy'), 'stopped')
  assert.equal(log.recovery('legacy'), undefined)
  const draft = { revision: 0, desired: { root: { title: 'Reviewed' } }, originalTransfers: [] }
  const summary = log.pause('sales', 'waiting', draft)
  db.exec(`CREATE TRIGGER blocked BEFORE INSERT ON interrupted
    BEGIN SELECT RAISE(ABORT,'write failure'); END`)
  for (const project of ['sales', 'first']) {
    assert.throws(() => log.pause(project, 'next', draft), /write failure/)
  }
  assert.equal(log.paused('first'), undefined)
  assert.equal(log.paused('sales'), 'waiting')
  assert.deepEqual(log.recovery('sales').summary, summary)
  db.exec('DROP TRIGGER blocked')
  assert.throws(() => log.pause('sales', 'next', { ...draft, revision: 1 }), /revision changed/)
  assert.deepEqual(log.recovery('sales').summary, summary)
  db.exec(
    `INSERT INTO interrupted SELECT 'legacy', body, fingerprint FROM interrupted WHERE project='sales'`,
  )
  assert.throws(() => log.recovery('legacy'), /recovery record changed/)
  db.exec(`UPDATE interrupted SET body=replace(body,'Reviewed','Changed') WHERE project='sales'`)
  assert.throws(() => log.recovery('sales'), /recovery record changed/)
})

test('an audit failure rolls back the first revision and supports review without the initial template', async (t) => {
  let team, db, server
  t.after(async () => {
    if (server?.listening) await new Promise((ok) => server.close(ok))
    db?.close()
    await team?.close()
  })
  const base = await scratch(t)
  team = await launch(base, { dualControl: true })
  db = new DatabaseSync(resolve(base, 'control/control.sqlite'))
  db.exec(`CREATE TRIGGER blocked BEFORE INSERT ON audit
    WHEN NEW.operation='apply' AND NEW.outcome='succeeded'
    BEGIN SELECT RAISE(ABORT,'audit failure'); END`)
  const { root } = await team.planner('workspace')
  root.title = 'Reviewed deployment'
  const { review } = await team.planner('plan', { root, propose: true })
  await assert.rejects(team.owner('apply', { review }), /HTTP 400/)
  const history = await team.owner('history')
  assert.deepEqual(history.revisions, [])
  assert.equal(history.recovery.revision, 0)
  assert.ok(history.paused)
  db.exec('DROP TRIGGER blocked')
  await new Promise((ok) => team.server.close(ok))
  const config = await read(team.file)
  config.projects.sales.root = 'missing-initial.json'
  config.identities.agent.projects.sales.permissions = ['catalog', 'plan', 'deploy']
  await write(team.file, config)
  server = await hub(team.file)
  const api = (role) => client('http://127.0.0.1:' + server.address().port, 'sales', team.keys[role])
  const agent = api('agent'),
    owner = api('owner'),
    planner = api('planner')
  assert.deepEqual(await planner('history'), history)
  const workspace = await agent('workspace')
  assert.equal(workspace.root, null)
  assert.equal(workspace.recoveryOnly, true)
  const request = { recovery: history.recovery.id }
  await assert.rejects(agent('plan', request), /history/i)
  const checkRedaction = (data) => {
    assert.deepEqual(data.recovery, { operation: 'apply' })
    assert.equal(data.resuming, true)
    assert.ok(!Object.hasOwn(data, 'originalTransfers'))
    assert.ok(!JSON.stringify(data).includes(request.recovery))
  }
  checkRedaction(await agent('plan', { root }))
  const next = await planner('plan', { ...request, propose: true })
  checkRedaction((await agent('proposals'))[0])
  assert.deepEqual((await owner('proposals'))[0].recovery, history.recovery)
  assert.equal((await owner('apply', { review: next.review })).revision, 1)
  const saved = await owner('history')
  assert.equal(saved.revisions.length, 1)
  assert.equal(saved.recovery, undefined)
  assert.equal(saved.paused, undefined)
  assert.deepEqual((await owner('workspace')).root, root)
  const records = (await owner('audit')).items.filter((row) => row.operation === 'apply')
  assert.deepEqual(
    records.map((row) => row.outcome),
    ['started', 'failed', 'started', 'succeeded'],
  )
  assert.ok(records.at(-1).target.endsWith(' resume ' + request.recovery))
})
