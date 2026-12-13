import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { executeLocal } from '../core/execute.js'
import { scratch } from './support.js'

const input = { file: 'contacts.csv', rows: 3 }
const id = () => randomBytes(32).toString('hex')
const denied = async (promise) =>
  assert.rejects(promise, { message: 'Approved delivery could not be completed' })
const operation = (delivery) => '/tasks/operations/' + delivery

// Advance the deadline only in the disposable worker store. The Hub integration
// test also exercises a real wait between two dispatches.
function deadline(dir, delivery, value) {
  const db = new DatabaseSync(resolve(dir, 'tasks.sqlite'))
  try {
    if (value !== undefined)
      assert.equal(
        db
          .prepare("UPDATE receivers SET notBefore=? WHERE id=? AND phase='checking'")
          .run(value, delivery).changes,
        1,
      )
    return db.prepare('SELECT notBefore FROM receivers WHERE id=?').get(delivery).notBefore
  } finally {
    db.close()
  }
}

async function fixture(t) {
  const dir = await scratch(t)
  const secret = resolve(dir, 'receiver.secret')
  const token = id()
  await writeFile(secret, token, { mode: 0o600 })
  const traffic = []
  const responses = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    traffic.push([
      req.method,
      req.url,
      req.headers['idempotency-key'],
      body,
      req.headers.authorization === 'Bearer ' + token,
    ])
    const next = responses.shift()
    if (next) next(res)
    else res.writeHead(500).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const destination = 'http://127.0.0.1:' + server.address().port + '/tasks/'
  const local = { runner: 'node', file: resolve('examples/providers/tasks.mjs') }
  const remote = { ...local, destination, secretFiles: { TOKEN: secret } }
  // Every request starts a new process. Only the worker directory survives.
  const call = (delivery, request = {}, grant = remote) =>
    executeLocal(
      grant,
      {
        apiVersion: 'orgkit/provider-v1',
        id: 'inbox',
        package: 'north/inbox',
        version: '1.0.0',
        op: 'invoke',
        port: 'queue',
        action: 'open',
        input,
        delivery,
        ...request,
      },
      dir,
    )
  return { dir, secret, token, destination, local, remote, traffic, responses, call }
}
const status =
  (value, headers = {}) =>
  (res) =>
    res
      .writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
      .end(JSON.stringify(value))
const pending = (retryAfterSeconds) => ({ ok: true, pending: { retryAfterSeconds } })
const done = (output) => ({ ok: true, output })

test('a lost worker response cannot shorten or restart the receiver delay after 202 or running', async (t) => {
  const { dir, responses, traffic, call } = await fixture(t)
  // An existing receipt database may predate the worker's deadline column.
  const db = new DatabaseSync(resolve(dir, 'tasks.sqlite'))
  try {
    db.exec('CREATE TABLE receivers(id TEXT PRIMARY KEY, binding TEXT NOT NULL, phase TEXT NOT NULL)')
  } finally {
    db.close()
  }
  const delivery = id()
  responses.push(
    (res) => res.writeHead(202, { Location: operation(delivery), 'Retry-After': '3600' }).end(),
    status({ id: delivery, status: 'running' }, { 'Retry-After': '3600' }),
    status({ id: delivery, status: 'succeeded' }),
  )
  for (const requests of [1, 2]) {
    const sent = Date.now()
    assert.deepEqual(await call(delivery), pending(3600))
    const until = deadline(dir, delivery)
    assert.ok(until >= sent + 3600000 && until <= Date.now() + 3600000)
    // Simulate elapsed time, then an immediate Hub retry in a fresh process.
    const due = deadline(dir, delivery, Date.now() + 120777)
    const start = Date.now()
    const result = await call(delivery)
    const seconds = result.pending.retryAfterSeconds
    assert.ok(seconds > 0 && seconds <= Math.ceil((due - start) / 1000))
    assert.ok(seconds >= Math.ceil((due - Date.now()) / 1000))
    assert.equal(deadline(dir, delivery), due)
    assert.equal(traffic.length, requests)
    deadline(dir, delivery, 0)
  }
  assert.deepEqual(await call(delivery), done(delivery))
  assert.equal(deadline(dir, delivery), 0)
  assert.deepEqual(
    traffic.map((row) => row[0]),
    ['POST', 'GET', 'GET'],
  )
})

test('accepted delivery survives a lost poll and credential rotation and confirms exactly the original ID', async (t) => {
  const { dir, secret, token, destination, local, remote, traffic, responses, call } = await fixture(t)
  const delivery = id()
  const path = operation(delivery)
  responses.push(
    (res) => res.writeHead(202, { Location: new URL(path, destination).href, 'Retry-After': '1' }).end(),
    (res) => res.destroy(),
    (res) => res.writeHead(401).end(),
    status({ id: delivery, status: 'running' }, { 'Retry-After': '3600' }),
    status({ status: 'succeeded', id: delivery }),
  )
  assert.deepEqual(await call(delivery), pending(1))
  await denied(call(delivery, { input: { ...input, rows: 4 } }))
  await denied(call(delivery, {}, local))
  await denied(call(delivery, {}, { ...remote, destination: destination + 'other/' }))
  assert.equal(traffic.length, 1)
  deadline(dir, delivery, 0)
  await denied(call(delivery))
  await denied(call(delivery))
  const nextToken = id()
  await writeFile(secret, nextToken)
  assert.deepEqual(await call(delivery), pending(3600))
  deadline(dir, delivery, 0)
  assert.deepEqual(await call(delivery), done(delivery))
  assert.deepEqual(await call(delivery), done(delivery))
  assert.deepEqual(traffic, [
    ['POST', '/tasks/', delivery, JSON.stringify(input), true],
    ['GET', path, undefined, '', true],
    ['GET', path, undefined, '', true],
    ['GET', path, undefined, '', false],
    ['GET', path, undefined, '', false],
  ])
  const bytes = await readFile(resolve(dir, 'tasks.sqlite'))
  for (const field of [token, nextToken, destination, input.file]) assert(!bytes.includes(field))
})

test('an ambiguous first POST only permits the same request and key on retry', async (t) => {
  const { dir, remote, destination, traffic, responses, call } = await fixture(t)
  const delivery = id()
  responses.push(
    (res) => res.destroy(),
    (res) => res.writeHead(202, { Location: operation(delivery) }).end(),
    status({ id: delivery, status: 'succeeded' }),
  )
  await denied(call(delivery))
  await denied(call(delivery, { input: { ...input, rows: 12 } }))
  await denied(call(delivery, {}, { ...remote, destination: destination + 'elsewhere/' }))
  assert.deepEqual(await call(delivery), pending(5))
  deadline(dir, delivery, 0)
  assert.deepEqual(await call(delivery), done(delivery))
  assert.deepEqual(
    traffic.map(([method]) => method),
    ['POST', 'POST', 'GET'],
  )
  assert.deepEqual(traffic[0], traffic[1])
})

test('redirects and unapproved operation URLs or delays permanently stop the accepted delivery', async (t) => {
  const { destination, remote, traffic, responses, call } = await fixture(t)
  const alternate = resolve(await scratch(t), 'other.secret')
  await writeFile(alternate, destination + 'other/')
  await denied(
    call(id(), {}, { ...remote, secretFiles: { ...remote.secretFiles, ENDPOINT: alternate } }),
  )
  for (const suffix of ['?key=private', '#path', '../tasks/'])
    await denied(call(id(), {}, { ...remote, destination: destination + suffix }))
  assert.equal(traffic.length, 0)
  const cases = [
    [307, () => ({ Location: '/other/' })],
    [202, () => ({})],
    [202, (key) => ({ Location: 'https://example.invalid' + operation(key) })],
    [202, (key) => ({ Location: operation(key) + '?token=private' })],
    [202, (key) => ({ Location: '/tasks/elsewhere/../operations/' + key })],
    [202, (key) => ({ Location: operation(key), 'Retry-After': '3601' })],
    [202, (key) => ({ Location: operation(key), 'Retry-After': '0' })],
  ]
  for (const [code, headers] of cases) {
    const delivery = id()
    responses.push((res) => res.writeHead(code, headers(delivery)).end('private response'))
    await denied(call(delivery))
    await denied(call(delivery))
  }
  assert.equal(traffic.length, cases.length)
  assert(traffic.every(([method, path]) => method === 'POST' && path === '/tasks/'))
})

test('only a bounded, matching terminal status can complete a delivery', async (t) => {
  const { dir, responses, call, traffic } = await fixture(t)
  const cases = [
    (key) => status({ id: key, status: 'failed' }),
    () => status({ id: id(), status: 'succeeded' }),
    (key) => status({ id: key, status: 'succeeded', extra: 1 }),
    (key) => status({ id: key, status: 'succeeded' }, { 'Content-Type': 'text/plain' }),
    (key) => status({ id: key, status: 'running' }, { 'Retry-After': '1.5' }),
    (key) => (res) =>
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end('{"id":"' + key + '","status":"failed","status":"succeeded"}'),
    (key) => (res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.write(' '.repeat(1024))
      res.end(JSON.stringify({ id: key, status: 'succeeded' }))
    },
    () => (res) => res.writeHead(307, { Location: '/other/' }).end(),
  ]
  for (const bad of cases) {
    const delivery = id()
    responses.push((res) => res.writeHead(202, { Location: operation(delivery) }).end(), bad(delivery))
    assert.deepEqual(await call(delivery), pending(5))
    deadline(dir, delivery, 0)
    await denied(call(delivery))
    await denied(call(delivery))
  }
  assert.equal(traffic.length, cases.length * 2)
})

test('the legacy endpoint keeps synchronous idempotent retries and cannot opt into polling', async (t) => {
  const { local, remote, traffic, responses, destination, call } = await fixture(t)
  const file = resolve(await scratch(t), 'url.secret')
  await writeFile(file, destination)
  const old = { ...local, secretFiles: { ...remote.secretFiles, ENDPOINT: file } }
  const sync = id(),
    asyncJob = id(),
    stored = id()
  responses.push(
    (res) => res.writeHead(201).end(),
    (res) => res.writeHead(201).end(),
    (res) => res.writeHead(202, { Location: operation(asyncJob) }).end(),
  )
  for (let i = 0; i < 2; ++i) assert.deepEqual(await call(sync, {}, old), done(sync))
  await denied(call(asyncJob, {}, old))
  await denied(call(asyncJob))
  assert.deepEqual(await call(stored, {}, local), done(stored))
  assert.deepEqual(await call(stored, {}, local), done(stored))
  await denied(call(stored, { input: { ...input, rows: 1 } }, local))
  await denied(call(stored))
  assert.deepEqual(
    traffic.map((row) => row[2]),
    [sync, sync, asyncJob],
  )
})
