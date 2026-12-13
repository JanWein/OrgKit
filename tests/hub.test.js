import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, readdir, rm } from 'node:fs/promises'
import { generateKeyPair, SignJWT, exportJWK } from 'jose'
import { setTimeout as delay } from 'node:timers/promises'
import { hub } from '../core/hub.js'
import { client } from '../core/client.js'
import { read, write } from '../core/io.js'
import { launch } from './team.js'
import { scratch } from './support.js'

// Node runs after hooks in registration order. SQLite must close before removing temp files.
async function workspace(t) {
  const stops = []
  t.after(async () => {
    for (const stop of stops.reverse()) await stop()
  })
  return { base: await scratch(t), stop: (fn) => stops.push(fn) }
}

test('operators can read a project during reconciliation and a failed request releases its queue', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base)
  stop(() => team.close())
  const { owner } = team
  const { root } = await owner('workspace')
  await owner('apply', { review: (await owner('plan', { root })).review })
  const all = await Promise.all([
    owner('reconcile', {}),
    owner('status'),
    owner('events'),
    assert.rejects(
      owner('invoke', { id: 'export', port: 'file', action: 'summary', input: { extra: true } }),
      /Action input/,
    ),
    owner('invoke', { id: 'export', port: 'file', action: 'summary', input: {} }),
  ])
  assert(all[1].every((r) => r.healthy))
  assert.equal(all[2].items.length, 1)
  assert.equal(all[4].output.rows, 3)
  const { queue } = await owner('metrics')
  assert(queue.peak >= 2 && queue.completed >= 8)
  assert.equal(queue.depth, 0)
})

test('governed revisions, event cursors, live actions, tenant boundary, verified rollback and decommission', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base)
  stop(() => team.close())
  const { owner, agent, planner, url, keys } = team
  assert.equal((await fetch(url + '/v1/projects')).status, 401)
  assert.deepEqual((await owner('projects')).projects, ['sales'])
  await assert.rejects(client(url, 'other', keys.owner)('workspace'), /403/)
  await assert.rejects(agent('apply', {}), /403/)
  const { root } = await owner('workspace')
  const plan = await owner('plan', { root })
  await assert.rejects(planner('apply', { review: plan.review }), /403/)
  await assert.rejects(
    owner('apply', { root: { ...root, title: 'Tampered' }, review: plan.review }),
    /changed/,
  )
  const first = await owner('apply', { review: plan.review })
  assert.equal(first.revision, 1)
  assert.equal(first.outputs.file.rows, 3)
  assert(!JSON.stringify(first).includes(base))
  await assert.rejects(owner('apply', { review: plan.review }), /consumed/)
  const events = await owner('events')
  assert.equal(events.items.length, 1)
  assert.equal(events.items[0].specversion, '1.0')
  assert.equal(events.items[0].type, 'orgkit.relay.table.exported.v1')
  assert.equal(events.items[0].data.rows, 3)
  assert.equal((await agent('actions')).length, 1)
  await assert.rejects(
    agent('invoke', { id: 'sales/crm', port: 'contacts', action: 'search', input: { query: 'Emilia' } }),
    /denied/,
  )
  assert.equal(
    (await agent('invoke', { id: 'export', port: 'file', action: 'summary', input: {} })).output.rows,
    3,
  )
  root.nodes.audience.inputs.limit = 1
  const next = await owner('plan', { root })
  assert.equal((await owner('apply', { review: next.review })).outputs.file.rows, 1)
  const back = await owner('plan', { revision: 1 })
  assert.equal((await owner('apply', { review: back.review })).outputs.file.rows, 3)
  const after = await owner('events', { after: events.cursor })
  assert.deepEqual(
    after.items.map((e) => e.data.rows),
    [1, 3],
  )
  assert.equal((await owner('history')).revisions.length, 3)
  assert(
    (await owner('metrics')).operations.some(
      (r) => r.operation === 'apply' && r.outcome === 'succeeded' && r.count === 3,
    ),
  )
  const audit = await owner('audit')
  assert.equal(audit.items.filter((r) => r.outcome === 'denied').length, 2)
  assert(!JSON.stringify(audit).includes('Emilia'))
  const gone = await owner('plan', { destroy: true })
  await assert.rejects(owner('apply', { review: gone.review }), /confirmation/)
  assert.equal((await owner('apply', { review: gone.review, confirm: 'sales' })).removed.length, 4)
  assert.deepEqual(await owner('status'), [])
})

test('dual control requires another principal and rejects stale proposals', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base, { dualControl: true })
  stop(() => team.close())
  const { owner, planner } = team
  const { root } = await owner('workspace')
  const own = await owner('plan', { root, propose: true })
  await assert.rejects(owner('apply', { review: own.review }), /different operator/)
  const declined = await planner('plan', { root, propose: true })
  await assert.rejects(planner('reject', { review: declined.review }), /403/)
  assert.deepEqual(await owner('reject', { review: declined.review }), { rejected: true })
  await assert.rejects(owner('apply', { review: declined.review }), /Unknown/)
  assert.deepEqual(await owner('status'), [])
  const proposed = await planner('plan', { root, propose: true })
  const proposals = await owner('proposals')
  assert(proposals.some((p) => p.actor === 'planner' && p.review === proposed.review))
  const stale = await planner('plan', { root, propose: true })
  await owner('apply', { review: proposed.review })
  await assert.rejects(owner('apply', { review: stale.review }), /revision changed/)
})

test('controller repairs drift after restart with durable desired state and health checks', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base, { reconcileSeconds: 5 })
  stop(() => team.close())
  const { owner, keys, file, server } = team
  const { root } = await owner('workspace')
  await owner('apply', { review: (await owner('plan', { root })).review })
  await new Promise((ok) => server.close(ok))
  const dir = resolve(base, 'control/project-sales/resources')
  const paths = await readdir(dir, { recursive: true })
  const csv = resolve(
    dir,
    paths.find((p) => p.endsWith('contacts.csv')),
  )
  await rm(csv)
  const restarted = await hub(file)
  stop(() => new Promise((ok) => restarted.close(ok)))
  const api = client('http://127.0.0.1:' + restarted.address().port, 'sales', keys.owner)
  assert.equal((await api('status')).find((s) => s.id === 'export').healthy, false)
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    if (
      (await api('metrics')).operations.some(
        (x) => x.operation === 'reconcile' && x.outcome === 'succeeded',
      )
    )
      break
    await delay(400)
  }
  assert.match(await readFile(csv, 'utf8'), /Emilia/)
  assert((await api('status')).every((r) => r.healthy))
  assert((await api('audit')).items.some((r) => r.actor === 'controller' && r.outcome === 'succeeded'))
})

test('one local writer with automatic standby promotion preserves deployed revisions', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base)
  stop(() => team.close())
  const { root } = await team.owner('workspace')
  await team.owner('apply', { review: (await team.owner('plan', { root })).review })
  await assert.rejects(hub(team.file), /Another Hub/)
  const controller = new AbortController()
  const waiting = Promise.withResolvers()
  const next = hub(team.file, {
    standby: true,
    signal: controller.signal,
    onWaiting: () => waiting.resolve(),
  })
  stop(() => controller.abort())
  await waiting.promise
  await new Promise((ok) => team.server.close(ok))
  const takeover = await next
  stop(() => new Promise((ok) => takeover.close(ok)))
  const api = client('http://127.0.0.1:' + takeover.address().port, 'sales', team.keys.owner)
  assert.equal((await api('history')).revisions[0].n, 1)
  assert.equal((await api('status')).filter((r) => r.healthy).length, 4)
})

test('OAuth access token verification checks issuer, audience, type, client, signature and expiration', async (t) => {
  const { base, stop } = await workspace(t)
  const team = await launch(base)
  await team.close()
  const config = await read(team.file)
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  await write(resolve(base, 'keys.json'), { keys: [await exportJWK(publicKey)] })
  config.jwt = {
    issuer: 'https://login.example.org/',
    audience: 'orgkit',
    jwks: 'keys.json',
    algorithm: 'ES256',
  }
  config.identities = {
    analyst: { subject: 'user1', clientId: 'client1', projects: { sales: { permissions: ['status'] } } },
  }
  await write(team.file, config)
  const service = await hub(team.file)
  stop(() => new Promise((ok) => service.close(ok)))
  async function check(overrides = {}, typ = 'at+jwt', key = privateKey) {
    const jwt = await new SignJWT({
      iss: config.jwt.issuer,
      aud: 'orgkit',
      sub: 'user1',
      client_id: 'client1',
      jti: 'test',
      exp: Math.floor(Date.now() / 1000) + 60,
      ...overrides,
    })
      .setIssuedAt()
      .setProtectedHeader({ alg: 'ES256', typ })
      .sign(key)
    const result = await fetch('http://127.0.0.1:' + service.address().port + '/v1/projects', {
      headers: { authorization: 'Bearer ' + jwt },
    })
    return result.status
  }
  assert.equal(await check(), 200)
  for (const claims of [
    { iss: 'different' },
    { aud: 'different' },
    { exp: 1 },
    { client_id: 'other' },
    { sub: 'user2' },
  ])
    assert.equal(await check(claims), 401)
  assert.equal(await check({}, 'JWT'), 401)
  assert.equal(await check({}, 'at+jwt', (await generateKeyPair('ES256')).privateKey), 401)
})
