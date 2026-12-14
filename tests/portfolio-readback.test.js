// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkRemote } from '../examples/portfolio-audit/readback.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'orgkit-readback-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const git = randomUUID()
  const matrix = randomUUID()
  await writeFile(join(root, 'git'), git + '\r\n')
  await writeFile(join(root, 'matrix'), matrix)
  const repo = '/org/api/v1/repos/orgkit/billing'
  const room = '/chat/_matrix/client/v3/rooms/%21billing%3Alocalhost/'
  const record = {
    commit: 'a'.repeat(40),
    number: 17,
    reference: '$abc-123_z',
    review: 'b'.repeat(64),
    notify: 'c'.repeat(64),
  }
  const repository = { id: 2, full_name: 'orgkit/billing' }
  const issue = {
    repository,
    number: 17,
    pull_request: null,
    user: { login: 'author' },
    title: 'Review Billing at aaaaaaaaaaaa',
    body: 'Review Git commit ' + record.commit + '.\n\norgkit-delivery-' + record.review,
  }
  const event = {
    event_id: record.reference,
    type: 'm.room.message',
    room_id: '!billing:localhost',
    origin_server_ts: 1767891234567,
    sender: '@bot:localhost',
    content: {
      msgtype: 'm.text',
      'm.mentions': {},
      body: 'Billing · Review ticket #17 opened for commit ' + record.commit + '.',
    },
  }
  const routes = new Map([
    [repo, ['repository', 'token ' + git]],
    [repo + '/issues/17', ['issue', 'token ' + git]],
    [room + 'event/%24abc-123_z', ['event', 'Bearer ' + matrix]],
  ])
  const responses = { repository, issue, event }
  const seen = []
  let unexpected = false
  const server = createServer((req, res) => {
    const [key, auth] = routes.get(req.url) || []
    if (!key || req.method !== 'GET' || req.headers.authorization !== auth) {
      unexpected = true
      return res.writeHead(400).end()
    }
    seen.push(key)
    const answer = responses[key]
    if (typeof answer === 'function') return answer(res)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(answer))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await once(server, 'close')
    assert.equal(unexpected, false)
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const team = {
    id: 'billing',
    project: 'Billing',
    gitea: {
      url: base + repo + '/',
      repositoryId: 2,
      author: 'author',
      credentialFile: join(root, 'git'),
    },
    matrix: {
      url: base + room,
      sender: '@bot:localhost',
      credentialFile: join(root, 'matrix'),
    },
  }
  return { team, record, responses, seen, run: () => checkRemote(team, record) }
}

test('readback binds Gitea repository, ticket author, delivery marker and ticket number', async (t) => {
  const { run, responses, seen } = await fixture(t)
  await run()
  assert.deepEqual(seen, ['repository', 'issue', 'event'])
  const { repository, issue } = responses
  for (const change of [{ id: 4 }, { full_name: 'orgkit/stock' }]) {
    responses.repository = { ...repository, ...change }
    await assert.rejects(run, /Gitea repository identity/)
  }
  responses.repository = repository
  for (const change of [
    { number: 16 },
    { repository: { ...repository, id: 4 } },
    { pull_request: { merged: false } },
    { user: { login: 'other' } },
    { title: issue.title + ' changed' },
    { body: issue.body.slice(0, -1) + 'c' },
  ]) {
    responses.issue = { ...issue, ...change }
    await assert.rejects(run, /Gitea ticket/)
  }
  assert.equal(seen.filter((item) => item === 'event').length, 1)
})

test('Matrix readback checks optional transaction ID and rejects replaced or redacted events', async (t) => {
  const { run, responses, record } = await fixture(t)
  const { event } = responses
  responses.event = { ...event, unsigned: { transaction_id: record.notify } }
  await run()
  for (const change of [
    { event_id: '$other' },
    { sender: '@other:localhost' },
    { type: 'm.room.encrypted' },
    { room_id: '!other:localhost' },
    { state_key: '' },
    { origin_server_ts: 'unknown' },
    { unsigned: { transaction_id: record.review } },
    { unsigned: { redacted_because: {} } },
    { unsigned: { 'm.relations': { 'm.replace': {} } } },
    { content: { ...event.content, body: 'another message' } },
    { content: { ...event.content, formatted_body: 'another message' } },
    { content: { ...event.content, 'm.mentions': { room: true } } },
  ]) {
    responses.event = { ...event, ...change }
    await assert.rejects(run, /Matrix notice/)
  }
})

test('readback refuses unsafe paths and mixed credentials before any request', async (t) => {
  const { run, seen, team, record } = await fixture(t)
  for (const reference of ['../other', '$a/b', '$a%2fb', '$a\\b', '$a?', '$a#', '$a\n']) {
    await assert.rejects(checkRemote(team, { ...record, reference }), /Invalid readback/)
  }
  const path = team.matrix.credentialFile
  team.matrix.credentialFile = team.gitea.credentialFile
  await assert.rejects(run, /reader credentials/)
  team.matrix.credentialFile = path
  for (const value of ['one\ntwo', 'x'.repeat(8193), '']) {
    await writeFile(path, value)
    await assert.rejects(run, /reader credentials/)
  }
  team.matrix.credentialFile += '-missing'
  await assert.rejects(run, { message: 'Expected distinct Gitea and Matrix reader credentials' })
  assert.deepEqual(seen, [])
})

test('readback rejects redirects, oversized and ambiguous data without disclosing responses', async (t) => {
  const { run, responses, seen } = await fixture(t)
  const valid = JSON.stringify(responses.repository)
  for (const response of [
    (res) => res.writeHead(302, { Location: '/secret' }).end(),
    (res) => res.writeHead(403).end('private response'),
    (res) => res.end('{"id":7,"\\u0069d":2,"full_name":"orgkit/billing"}'),
    (res) => res.end(valid + ' '.repeat(1024 * 1024)),
    (res) =>
      res.end(
        Buffer.concat([Buffer.from('{"x":"'), Buffer.of(255), Buffer.from('",' + valid.slice(1))]),
      ),
  ]) {
    responses.repository = response
    await assert.rejects(run, { message: 'Cannot confirm Gitea repository identity' })
  }
  assert.deepEqual(seen, Array(5).fill('repository'))
})

test('the request deadline also bounds an unfinished response body', { timeout: 15000 }, async (t) => {
  const { run, responses, seen } = await fixture(t)
  responses.event = (res) => res.write('{"content":')
  await assert.rejects(run, { message: 'Cannot confirm Matrix notice' })
  assert.deepEqual(seen, ['repository', 'issue', 'event'])
})
