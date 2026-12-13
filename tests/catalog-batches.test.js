import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { keygen, publish, openCatalog } from '../core/registry.js'
import { scratch } from './support.js'

test('signed remote reads validate before download, drain four at a time and preserve index order', async (t) => {
  const dir = await scratch(t)
  const { publicKey, privateKey } = await keygen(resolve(dir, 'work'))
  const files = new Map()
  for (let n = 0; n < 8; n++) {
    const entry = await publish(
      {
        apiVersion: 'orgkit/v1',
        kind: 'Capability',
        name: 'work/step-' + n,
        title: 'Step ' + n,
        version: '1.0.0',
        schema: { type: 'string' },
      },
      dir,
      privateKey,
    )
    const file = entry.sha256 + '.json'
    files.set('/' + file, await readFile(resolve(dir, file)))
  }
  const index = await read(resolve(dir, 'index.json'))
  const paths = [...files.keys()]
  const expected = index.packages.map((e) => e.name + '@' + e.version)
  const policy = resolve(dir, 'policy.json')
  let failure = false
  const awaiting = []
  const requested = []
  const finished = []
  const server = createServer((req, res) => {
    if (req.url === '/index.json') return res.end(JSON.stringify(index))
    const n = paths.indexOf(req.url)
    requested.push(n)
    awaiting.push(() => {
      finished.push(n)
      if (failure && n === 1) res.writeHead(503).end()
      else if (failure && n === 0) res.end('altered bytes')
      else res.end(files.get(req.url))
    })
    // Wait for exactly four requests, then force a different response order.
    if (awaiting.length === 4) while (awaiting.length) awaiting.pop()()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(
    () =>
      new Promise((done) => {
        server.close(done)
        server.closeAllConnections()
      }),
  )
  await write(policy, {
    sources: { work: { location: 'http://127.0.0.1:' + server.address().port, publicKey } },
    providers: {},
  })
  const last = index.packages.at(-1)
  const signature = last.signature
  last.signature = index.packages[0].signature
  await assert.rejects(openCatalog(policy), /Untrusted signature/)
  assert.deepEqual(requested, [])
  last.signature = signature
  const pin = {
    selections: { 'work/step-0@1.0.0': { version: '1.0.0', sha256: last.sha256 } },
    providers: {},
  }
  await assert.rejects(openCatalog(policy, pin), /Lock digest mismatch/)
  assert.deepEqual(requested, [])
  const catalog = await openCatalog(policy)
  assert.deepEqual([...catalog.packages.keys()], expected)
  assert.deepEqual([...catalog.proofs.keys()], expected)
  assert.deepEqual(finished.slice(0, 4), requested.slice(0, 4).reverse())
  assert.deepEqual(finished.slice(4), requested.slice(4).reverse())
  requested.length = 0
  finished.length = 0
  failure = true
  await assert.rejects(openCatalog(policy), /Digest mismatch for work\/step-0/)
  assert.deepEqual(requested.sort(), [0, 1, 2, 3])
  assert.deepEqual(finished.sort(), [0, 1, 2, 3])
})
