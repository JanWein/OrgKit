import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { request } from '../core/http.js'

test('one dropped read can recover, while commands, rejections and a second disconnect stop', async (t) => {
  const paths = []
  const server = createServer((req, res) => {
    paths.push(req.method + ' ' + req.url)
    if (req.url === '/denied') return res.writeHead(403).end('{"error":"denied"}')
    if (req.url === '/status' && paths.length === 2) return res.end('{"healthy":true}')
    req.resume()
    req.once('end', () => res.destroy())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  assert.deepEqual(await request(base + '/status'), { healthy: true })
  await assert.rejects(request(base + '/command', undefined, { action: 'test' }))
  await assert.rejects(request(base + '/denied'), /403/)
  await assert.rejects(request(base + '/offline'))
  assert.deepEqual(paths, [
    'GET /status',
    'GET /status',
    'POST /command',
    'GET /denied',
    'GET /offline',
    'GET /offline',
  ])
})
