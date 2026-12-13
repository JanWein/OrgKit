import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { launch } from './team.js'
import { read, write } from '../core/io.js'
import { hub } from '../core/hub.js'
import { client } from '../core/client.js'
import { DatabaseSync } from 'node:sqlite'
import { writeFile } from 'node:fs/promises'
import { publish } from '../core/registry.js'

test('CSV survives an interrupted append and a lost commit response without a lost or duplicate job', async (t) => {
  let team
  t.after(() => team?.close())
  const base = await scratch(t)
  team = await launch(base, { routes: { 'export.file.exported->inbox.queue.open': 'review' } })
  const root = await read('examples/follow-up.json')
  const api = team.owner
  const apply = async () => api('apply', { review: (await api('plan', { root })).review })
  const dir = resolve(base, 'control/project-sales')
  const state = resolve(dir, 'state.json')
  await api('events')
  const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
  try {
    db.exec(
      "CREATE TRIGGER interrupted BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'test interruption'); END",
    )
    await assert.rejects(apply(), /HTTP 400: Invalid request or unavailable resource/)
    assert.ok((await api('history')).paused)
    const pending = await read(state)
    const row = pending.resources.find((r) => r.id === 'export')
    assert(row.operationId)
    assert.equal(
      (await read(resolve(dir, 'resources', row.key, 'export-intent.json'))).id,
      row.operationId,
    )
    assert.equal((await api('events')).items.length, 0)
    assert.deepEqual(await api('deliveries'), [])
    db.exec('DROP TRIGGER interrupted')
    root.workflows.followup.attempts = 2
    await assert.rejects(api('plan', { root }), /previous plan/)
    root.workflows.followup.attempts = 3
    await apply()
    const [job] = await api('deliveries')
    assert.equal(job.input.rows, 3)
    // Simulate process death after the event transaction and before marking the export ready.
    const completed = await read(state)
    completed.resources = completed.resources.map((r) => (r.id === 'export' ? row : r))
    await write(state, completed)
    await apply()
    assert.equal((await api('events')).items.length, 1)
    assert.deepEqual(
      (await api('deliveries')).map((j) => j.id),
      [job.id],
    )
    await api('decide', { id: job.id, decision: 'approve' })
    assert.equal((await api('dispatch', {}))[0].status, 'done')
    await api('reconcile', {})
    assert.equal((await api('deliveries')).length, 1)
  } finally {
    db.close()
  }
})

test('nested workflows use scoped routes, map selected events and retry automatically', async (t) => {
  const base = await scratch(t)
  const target = 'unit/inbox.queue.open'
  const route = 'unit/export.file.exported->' + target
  const team = await launch(base, { routes: { [route]: 'automatic' } })
  let server
  try {
    const child = await read('examples/follow-up.json')
    child.name = 'north/outreach-auto'
    const rule = child.workflows.followup
    rule.approval = false
    rule.map = { rows: 'rows', file: 'file' }
    rule.when = { rows: 3 }
    child.workflows.skip = { ...rule, when: { rows: 4 } }
    await publish(child, resolve(base, 'demo/registries/north'), resolve(base, 'demo/keys/north.key'))
    const root = {
      apiVersion: 'orgkit/v1',
      name: 'user/root',
      kind: 'Blueprint',
      version: '1.0.0',
      title: 'Outer',
      nodes: { unit: { use: child.name + '@1.0.0' } },
    }
    await team.owner('apply', { review: (await team.owner('plan', { root })).review })
    assert.deepEqual(await team.owner('deliveries'), [])
    assert.deepEqual(await team.owner('dispatch', {}), [])
    assert.equal((await team.owner('events')).items[0].subject, 'unit.file')
    await new Promise((ok) => team.server.close(ok))
    const cfg = await read(team.file)
    cfg.identities.owner.projects.sales.actions = [target]
    await write(team.file, cfg)
    server = await hub(team.file)
    const owner = client('http://127.0.0.1:' + server.address().port, 'sales', team.keys.owner)
    const queued = await owner('deliveries')
    assert.equal(queued.length, 1)
    assert.equal(queued[0].name, 'unit/followup')
    assert.deepEqual(queued[0].input, { rows: 3, file: 'contacts.csv' })
    const file = resolve(base, 'demo/policy.json')
    const policy = await read(file)
    const denied = structuredClone(policy)
    denied.providers['north/tasks'].actions = []
    await write(file, denied)
    assert.equal((await owner('dispatch', {}))[0].status, 'pending')
    assert.deepEqual(await owner('dispatch', {}), [])
    await write(file, policy)
    const db = new DatabaseSync(resolve(base, 'control/project-sales/events.sqlite'))
    try {
      db.exec('UPDATE jobs SET due=0')
    } finally {
      db.close()
    }
    assert.equal((await owner('dispatch', {}))[0].status, 'done')
    assert.equal((await owner('deliveries'))[0].attempts, 2)
  } finally {
    if (server?.listening) await new Promise((ok) => server.close(ok))
    await team.close()
  }
})

test('governed HTTP workflow resumes across restart and lost response without duplicate tasks', async (t) => {
  const base = await scratch(t)
  const tasks = new Map()
  let token = randomUUID()
  let attempts = 0
  const api = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
    const key = req.headers['idempotency-key']
    let raw = ''
    for await (const chunk of req) raw += chunk
    attempts++
    if (!tasks.has(key)) tasks.set(key, JSON.parse(raw))
    if (attempts === 1) return res.destroy()
    res.writeHead(201).end()
  })
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  process.env.TRIAL_ENDPOINT = 'http://127.0.0.1:' + api.address().port
  const secretFile = resolve(base, 'token.secret')
  await writeFile(secretFile, token)
  const team = await launch(base, { routes: { 'export.file.exported->inbox.queue.open': 'review' } })
  let active = team.server
  try {
    const path = resolve(base, 'demo/policy.json')
    const policy = await read(path)
    policy.providers['north/tasks'].secrets = { ENDPOINT: 'TRIAL_ENDPOINT' }
    policy.providers['north/tasks'].secretFiles = { TOKEN: secretFile }
    await write(path, policy)
    const { owner, agent } = team
    const root = await read('examples/follow-up.json')
    root.workflows.followup.attempts = 1
    root.workflows.followup.approval = false
    await assert.rejects(owner('plan', { root }), /approval required/)
    root.workflows.followup.approval = true
    await owner('apply', { review: (await owner('plan', { root })).review })
    const [job] = await owner('deliveries')
    await assert.rejects(
      owner('invoke', { id: 'inbox', port: 'queue', action: 'open', input: job.input }),
      /confirmation/,
    )
    assert.equal(job.status, 'waiting')
    assert.equal(job.input.rows, 3)
    assert.deepEqual(await owner('dispatch', {}), [])
    const decision = { id: job.id, decision: 'approve' }
    await assert.rejects(agent('decide', decision), /403/)
    await owner('decide', decision)
    const changed = structuredClone(policy)
    changed.providers['north/tasks'].destination = 'https://example.org/changed/'
    await write(path, changed)
    await assert.rejects(owner('dispatch', {}), /Lock does not match/)
    assert.equal(tasks.size, 0)
    await write(path, policy)
    assert.equal((await owner('dispatch', {}))[0].status, 'failed')
    assert.equal(tasks.size, 1)
    token = randomUUID()
    await writeFile(secretFile, token)
    await new Promise((ok) => active.close(ok))
    active = await hub(team.file)
    const restarted = client('http://127.0.0.1:' + active.address().port, 'sales', team.keys.owner)
    await restarted('decide', { id: job.id, decision: 'retry' })
    assert.equal((await restarted('dispatch', {}))[0].status, 'done')
    assert.equal(attempts, 2)
    assert.equal(tasks.size, 1)
    assert.deepEqual(tasks.get(job.id), job.input)
    assert.deepEqual(await restarted('dispatch', {}), [])
    const db = new DatabaseSync(resolve(base, 'control/project-sales/events.sqlite'))
    try {
      db.exec("UPDATE jobs SET status='running'")
    } finally {
      db.close()
    }
    assert.equal((await restarted('dispatch', {}))[0].status, 'done')
    assert.equal(tasks.size, 1)
    assert.equal(attempts, 3)
    assert(
      (await restarted('audit')).items.some(
        (row) => row.operation === 'delivery' && row.target === job.id,
      ),
    )
  } finally {
    if (active.listening) await new Promise((ok) => active.close(ok))
    await team.close()
    api.close()
    delete process.env.TRIAL_ENDPOINT
  }
})
