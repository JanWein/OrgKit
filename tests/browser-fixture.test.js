import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { test } from 'node:test'
import { browserShutdown } from './browser-fixture.js'

async function fixture(t, grace) {
  const server = createServer()
  const close = browserShutdown(server, 'Test', undefined, grace)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const accepted = once(server, 'connection')
  const socket = connect(server.address().port, '127.0.0.1')
  t.after(() => {
    socket.destroy()
    server.close()
    server.closeAllConnections()
  })
  const [peer] = await accepted
  return { server, socket, peer, close }
}

test('browser shutdown drains a response without interrupting the request', async (t) => {
  const { server, socket, close } = await fixture(t)
  socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n')
  const [, response] = await once(server, 'request')
  const data = once(socket, 'data')
  const done = close()
  response.end('ok')
  await done
  assert.match((await data)[0].toString(), /HTTP\/1\.1 200/)
})

test('browser shutdown can release a connection with incomplete headers', async (t) => {
  const { server, socket, peer, close } = await fixture(t, 250)
  socket.write('GET / HTTP/1.1\r\n')
  await once(peer, 'data')
  await close()
  assert.equal(server.listening, false)
  assert.ok(peer.destroyed)
})

test('browser shutdown fails on unfinished work or an unresponsive fixture', async (t) => {
  const { server, socket, close } = await fixture(t, 250)
  socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n')
  await once(server, 'request')
  await assert.rejects(close(), /interrupted 1 response/)
  const stuck = browserShutdown(server, 'Test', () => new Promise(() => {}), 25)
  await assert.rejects(stuck(), /Test shutdown timed out/)
  const failed = browserShutdown(server, 'Test', () => Promise.reject(new Error('stop error')))
  await assert.rejects(failed(), /stop error/)
})
