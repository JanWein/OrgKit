// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { write } from '../core/io.js'
import { projects } from '../examples/projects/setup.mjs'
import { launchOffice } from './office-stack.js'
import { scratch } from './support.js'

test('nested desk waits for CI and separate reviews at the configured destinations', async (t) => {
  const root = await scratch(t)
  const file = (name) => resolve(root, name)
  const repo = 'demo/engineering'
  const git = '/api/v1/repos/' + repo + '/'
  const room = '/_matrix/client/v3/rooms/%21room%3Aexample.org/'
  const sha = 'a'.repeat(40)
  const key = () => randomBytes(32).toString('hex')
  const secrets = { git: key(), ci: key(), chat: key() }
  const issues = []
  const notices = []
  let unexpected = 0
  let status = 'pending'
  const server = createServer(async (req, res) => {
    const auth = req.headers.authorization
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = () => JSON.parse(Buffer.concat(chunks))
    const path = req.method + ' ' + req.url
    const send = (payload) => res.end(JSON.stringify(payload))
    if (auth === 'token ' + secrets.git) {
      if (path === 'GET ' + git + 'commits?limit=1&page=1') return send([{ sha }])
      if (path === 'GET ' + git + 'issues?limit=1&type=issues') return send(issues)
      if (path === 'POST ' + git + 'issues') {
        issues.push({ ...body(), number: 42 })
        return send(issues.at(-1))
      }
      if (path === 'GET ' + git + 'issues/42') return send(issues[0])
    }
    if (
      auth === 'token ' + secrets.ci &&
      path === 'GET ' + git + 'commits/' + sha + '/status?limit=50&page=1'
    )
      return send({
        sha,
        repository: { full_name: repo },
        total_count: 1,
        statuses: [{ context: 'verify', creator: { login: 'robot' }, status }],
      })
    if (auth === 'Bearer ' + secrets.chat) {
      if (path === 'GET ' + room + 'state/m.room.create') return send({})
      if (path === 'GET ' + room + 'state/m.room.encryption')
        return res.writeHead(404).end('{"errcode":"M_NOT_FOUND"}')
      if (path.startsWith('PUT ' + room + 'send/m.room.message/')) {
        notices.push(body())
        return send({ event_id: '$checked' })
      }
    }
    unexpected++
    res.writeHead(403).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const endpoint = 'http://127.0.0.1:' + server.address().port
  for (const [name, token] of Object.entries(secrets))
    await writeFile(file(name + '.key'), token, { mode: 0o600 })
  await write(file('connections.json'), {
    layout: 'engineering',
    gitea: { url: endpoint + git, credentialFile: 'git.key' },
    commitStatus: { context: 'verify', creator: 'robot', credentialFile: 'ci.key' },
    matrix: { url: endpoint + room, credentialFile: 'chat.key' },
  })
  const { api, apply, close } = await launchOffice(file('stack'), file('connections.json'), projects)
  try {
    const owner = api('operator', 'engineering')
    const { root } = await owner('workspace')
    const deployed = await apply('engineering', root)
    assert.equal(deployed.outputs.result.state, 'pending')
    assert.deepEqual(await owner('deliveries'), [])
    status = 'failure'
    await owner('reconcile', {})
    assert.deepEqual(await owner('deliveries'), [])
    status = 'success'
    await owner('reconcile', {})
    for (const [target, destination] of [
      ['desk.queue.open', git],
      ['desk.channel.post', room],
    ]) {
      const waiting = (await owner('deliveries')).filter((item) => item.status === 'waiting')
      assert.equal(waiting.length, 1)
      const [job] = waiting
      assert.equal(job.target, target)
      assert.equal(job.input.commit, sha)
      assert.equal(job.destination, endpoint + destination)
      assert.deepEqual(await owner('dispatch', {}), [])
      assert.equal(issues.length, destination === git ? 0 : 1)
      assert.equal(notices.length, 0)
      await owner('decide', { id: job.id, decision: 'approve' })
      assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
      await owner('reconcile', {})
    }
    assert.equal(issues.length, 1)
    assert.ok(issues[0].body.includes(sha))
    assert.equal(notices.length, 1)
    assert.equal(notices[0].body, 'project-demo · Review ticket #42 opened for commit ' + sha + '.')
    assert.equal((await owner('deliveries')).length, 2)
    assert.equal((await apply('engineering')).removed.length, 4)
    assert.equal(unexpected, 0)
  } finally {
    await close()
  }
})
