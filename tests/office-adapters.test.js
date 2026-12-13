import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { executeLocal } from '../core/execute.js'
import { office } from '../examples/office/setup.mjs'
import { read, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { authorize } from '../core/compose.js'

async function server(t, handle) {
  const srv = createServer(handle)
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => new Promise((done) => srv.close(done)))
  return 'http://127.0.0.1:' + srv.address().port
}
async function adapter(t, id, url, secret) {
  const base = await scratch(t)
  const dir = resolve(base, 'stack')
  const file = resolve(base, 'config.json')
  const credential = resolve(base, 'service.secret')
  await writeFile(credential, secret, { mode: 0o600 })
  await write(file, {
    [id]: { url, credentialFile: 'service.secret', ...(id === 'scim' && { group: 'admin' }) },
  })
  await office(dir, file)
  const policy = await read(resolve(dir, 'policy.json'))
  const name = 'office/' + id
  assert(!JSON.stringify(policy).includes('service.secret'))
  assert(!JSON.stringify(policy).includes(secret))
  assert.equal(policy.providers[name].destination, url)
  const grant = await authorize(await openCatalog(resolve(dir, 'publisher/policy.json')), name, name)
  return (req) =>
    executeLocal(
      grant,
      { apiVersion: 'orgkit/provider-v1', id: 'trial', version: '1.0.0', package: name, ...req },
      base,
    )
}

test('SCIM reads bounded pages, detects drift and refuses incomplete group data or duplicate IDs', async (t) => {
  const token = randomBytes(32).toString('hex')
  const users = [
    { id: 'one', active: false, groups: [{ value: 'admin' }] },
    { id: 'two', active: true, groups: [] },
  ]
  const calls = []
  const origin = await server(t, (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1')
    if (
      req.method !== 'GET' ||
      u.pathname !== '/Users' ||
      req.headers.authorization !== 'Bearer ' + token ||
      u.searchParams.get('attributes') !== 'id,active,groups'
    )
      return res.writeHead(403).end()
    const n = Number(u.searchParams.get('startIndex'))
    calls.push(n)
    res.end(
      JSON.stringify({
        totalResults: users.length,
        itemsPerPage: 1,
        startIndex: n,
        Resources: [users[n - 1]],
      }),
    )
  })
  const run = await adapter(t, 'scim', origin + '/Users', token)
  const request = { op: 'apply', inputs: { group: 'admin' } }
  assert.deepEqual((await run(request)).outputs.accounts, [
    { id: 'one', active: false, privileged: true },
    { id: 'two', active: true, privileged: false },
  ])
  assert.deepEqual(calls, [1, 2])
  assert((await run({ op: 'status' })).healthy)
  users[0].active = true
  assert.equal((await run({ op: 'status' })).healthy, false)
  users[1].id = 'one'
  await assert.rejects(run(request), /directory access/)
  users[1] = { id: 'two', active: true }
  await assert.rejects(run(request), /directory access/)
  const before = calls.length
  await run({ op: 'destroy' })
  assert.equal(calls.length, before)
})

test('WebDAV conditionally creates only a reviewed report, checks conflicts and leaves it on teardown', async (t) => {
  const credential = 'demo:' + randomBytes(24).toString('hex')
  const id = 'a'.repeat(64)
  const calls = []
  let bytes
  const origin = await server(t, async (req, res) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from(credential).toString('base64'))
      return res.writeHead(401).end()
    calls.push(req.method)
    if (req.method === 'PROPFIND' && req.url === '/files/' && req.headers.depth === '0')
      return res.writeHead(207).end()
    if (req.url !== '/files/sales-' + id + '.md') return res.writeHead(404).end()
    if (req.method === 'GET') return res.end(bytes)
    if (req.method !== 'PUT' || req.headers['if-none-match'] !== '*') return res.writeHead(405).end()
    if (bytes) return res.writeHead(412).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    bytes = Buffer.concat(chunks)
    res.writeHead(201).end()
  })
  const run = await adapter(t, 'webdav', origin + '/files/', credential)
  await run({ op: 'apply' })
  const input = {
    topic: 'Sales',
    metrics: ['Customers', 'Leads', 'Europe', 'Americas'].map((name) => ({ name, count: 2 })),
  }
  const action = { op: 'invoke', action: 'save', port: 'store', input }
  await assert.rejects(run(action), /archive unavailable/)
  assert.deepEqual(calls, ['PROPFIND'])
  const request = { ...action, delivery: id }
  await run(request)
  assert.match(bytes.toString(), /Customers \| 2/)
  await run(request)
  bytes = Buffer.from('user edit')
  await assert.rejects(run(request), /conflicting content/)
  await run({ op: 'destroy' })
  assert.equal(bytes.toString(), 'user edit')
  assert.deepEqual(calls, ['PROPFIND', 'PUT', 'GET', 'PUT', 'GET', 'PUT', 'GET'])
})

test('office setup refuses untrusted connection options before creating files', async (t) => {
  const dir = await scratch(t)
  const path = resolve(dir, 'connections.json')
  for (const entry of [
    { url: 'http://example.org/contacts/', credentialFile: 'hidden' },
    { url: 'https://example.org/', credentialFile: 'hidden', password: 'inline' },
  ]) {
    await write(path, { carddav: entry })
    await assert.rejects(office(resolve(dir, 'stack'), path), /HTTPS|fields/)
    await assert.rejects(readFile(resolve(dir, 'stack', 'hub.json')), /ENOENT/)
  }
})
