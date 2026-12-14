// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkRemote, checkStagedRemote, stagedRequests } from '../examples/portfolio-audit/readback.mjs'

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
  return { root, team, record, responses, seen, run: () => checkRemote(team, record) }
}

async function stagedFixture(t) {
  const sample = await fixture(t)
  const { root, team, record } = sample
  const { credentialFile: git, ...gitea } = team.gitea
  const { credentialFile: matrix, ...chat } = team.matrix
  const target = {
    id: team.id,
    project: team.project,
    commitStatus: { context: 'orgkit/verify', creator: 'ci' },
    gitea,
    matrix: chat,
  }
  const stock = structuredClone(target)
  stock.id = 'stock'
  stock.project = 'Stock'
  stock.gitea.repositoryId = 3
  for (const service of ['gitea', 'matrix'])
    stock[service].url = stock[service].url.replace('billing', 'stock')
  const teams = [target, stock]
  const access = {
    teams: teams
      .map(({ id, gitea, matrix }) => ({
        id,
        gitea: { url: gitea.url, credentialFile: id === 'billing' ? 'git' : 'git-stock' },
        matrix: { url: matrix.url, credentialFile: id === 'billing' ? 'matrix' : 'matrix-stock' },
      }))
      .reverse(),
  }
  await writeFile(join(root, 'git-stock'), randomUUID())
  await writeFile(join(root, 'matrix-stock'), randomUUID())
  const done = { ...record, reviewState: 'done', notifyState: 'done' }
  const pending = { commit: 'd'.repeat(64), review: 'e'.repeat(64), reviewState: 'waiting' }
  const plan = (records) => stagedRequests(teams, [{ id: team.id, records }], access, root)
  return { ...sample, teams, access, done, pending, plan }
}

test('staged verification schedules only completed tickets, including when chat is undecided', async (t) => {
  const { root, team, teams, access, done, pending, plan, seen } = await stagedFixture(t)
  assert.deepEqual(await stagedRequests(teams, [], access, root), [])
  assert.deepEqual(await plan([]), [])
  for (const reviewState of ['waiting', 'rejected']) {
    const unsent = { ...pending, reviewState }
    assert.deepEqual(await plan([unsent]), [])
    await assert.rejects(checkStagedRemote(team, unsent), /Invalid readback/)
  }
  const { reference, ...ticket } = done
  for (const notifyState of ['waiting', 'rejected']) {
    const row = { ...ticket, notifyState }
    const requests = await plan([pending, row])
    assert.deepEqual(requests, [[{ ...team, commitStatus: teams[0].commitStatus }, row]])
    assert.deepEqual(seen, [])
    await assert.rejects(checkRemote(team, row), /Invalid readback/)
    await checkStagedRemote(...requests[0])
    assert.deepEqual(seen.splice(0), ['repository', 'issue'])
  }
  const requests = await plan([done])
  assert.deepEqual(seen, [])
  await checkStagedRemote(...requests[0])
  assert.deepEqual(seen, ['repository', 'issue', 'event'])
})

test('staged readback enforces repository and issue identity before a completed Matrix notice', async (t) => {
  const { plan, done, responses, seen } = await stagedFixture(t)
  const [request] = await plan([done])
  const { repository, issue, event } = responses
  responses.repository = { ...repository, id: 12 }
  await assert.rejects(checkStagedRemote(...request), /Gitea repository identity/)
  assert.deepEqual(seen.splice(0), ['repository'])
  responses.repository = repository
  responses.issue = { ...issue, body: 'private-response' }
  await assert.rejects(checkStagedRemote(...request), { message: 'Cannot confirm Gitea ticket' })
  assert.deepEqual(seen.splice(0), ['repository', 'issue'])
  responses.issue = issue
  responses.event = { ...event, unsigned: { transaction_id: done.review } }
  await assert.rejects(checkStagedRemote(...request), /Matrix notice/)
  assert.deepEqual(seen, ['repository', 'issue', 'event'])
})

test('staged records reject inconsistent decisions, extra fields and aliases before any readback', async (t) => {
  const { team, done, pending, plan, seen } = await stagedFixture(t)
  const { reference, ...ticket } = done
  for (const invalid of [
    { ...pending, number: 1 },
    { ...pending, notify: done.notify, notifyState: 'waiting' },
    { ...pending, reviewState: 'failed' },
    { ...done, reviewState: 'rejected' },
    { ...done, notifyState: 'waiting' },
    { ...done, notifyState: 'rejected' },
    { ...ticket, notifyState: 'failed' },
    ticket,
    { ...done, notify: done.review },
    { ...done, review: 'short' },
    { ...done, commit: 'bad' },
    { ...done, number: 0 },
    { ...done, reference: '$one/two' },
    { ...done, credentialFile: 'forged' },
  ]) {
    await assert.rejects(plan([invalid]))
    await assert.rejects(checkStagedRemote(team, invalid), /Invalid readback/)
  }
  const other = {
    ...done,
    ...pending,
    reviewState: 'done',
    notify: 'f'.repeat(64),
    number: 18,
    reference: '$other',
  }
  for (const field of ['commit', 'review', 'notify', 'number', 'reference'])
    await assert.rejects(plan([done, { ...other, [field]: done[field] }]))
  await assert.rejects(plan([done, { ...pending, review: done.notify }]))
  assert.deepEqual(seen, [])
})

test('all local reader destinations, credentials and file aliases are checked even for inactive teams', async (t) => {
  const { root, teams, access, plan, done, seen } = await stagedFixture(t)
  const active = { id: 'billing', records: [done] }
  for (const invalid of [
    { id: 'unknown', records: [] },
    { id: 'billing', records: [] },
    { id: 'stock', records: [], extra: true },
    { id: 'stock', records: null },
    { id: 'stock', records: [done] },
  ])
    await assert.rejects(stagedRequests(teams, [active, invalid], access, root))
  const [stock, billing] = access.teams
  for (const invalid of [
    [billing],
    [billing, billing],
    [billing, { ...stock, extra: true }],
    [billing, { ...stock, matrix: billing.matrix }],
    [billing, { ...stock, gitea: { ...stock.gitea, credentialFile: 'git' } }],
    [billing, { ...stock, matrix: { ...stock.matrix, credentialFile: 'private-missing' } }],
  ])
    await assert.rejects(stagedRequests(teams, [active], { teams: invalid }, root), {
      message: 'Invalid reader settings or credentials',
    })
  const unsafe = structuredClone(teams)
  unsafe[1].matrix.url = unsafe[1].matrix.url.replace('127.0.0.1', 'example.org')
  const matching = structuredClone(access)
  matching.teams[0].matrix.url = unsafe[1].matrix.url
  await assert.rejects(stagedRequests(unsafe, [active], matching, root))
  await link(join(root, 'git'), join(root, 'alias'))
  stock.matrix.credentialFile = 'alias'
  await assert.rejects(plan([done]))
  stock.matrix.credentialFile = 'matrix-stock'
  for (const token of ['invalid\nprivate', 'x'.repeat(8193), await readFile(join(root, 'git'))]) {
    await writeFile(join(root, 'matrix-stock'), token)
    await assert.rejects(plan([done]), { message: 'Invalid reader settings or credentials' })
  }
  assert.deepEqual(seen, [])
})

test('the 1,000 record staged limit includes pending decisions across all teams', async (t) => {
  const { root, teams, access, done, seen } = await stagedFixture(t)
  const pending = Array.from({ length: 1000 }, (_, i) => ({
    commit: i.toString(16).padStart(40, '0'),
    review: i.toString(16).padStart(64, '0'),
    reviewState: 'waiting',
  }))
  const plan = (count) =>
    stagedRequests(
      teams,
      [
        { id: 'billing', records: [done] },
        { id: 'stock', records: pending.slice(0, count) },
      ],
      access,
      root,
    )
  assert.equal((await plan(999)).length, 1)
  await assert.rejects(plan(1000))
  assert.deepEqual(seen, [])
})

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
