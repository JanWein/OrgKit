// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { link, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { digest, encode, sha } from '../examples/portfolio-audit/files.mjs'

const cli = fileURLToPath(new URL('../examples/portfolio-audit/audit.mjs', import.meta.url))
const execute = promisify(execFile)
const readers = { gitea: 2, matrix: 2 }
const accounts = ['billing-gitea', 'billing-matrix', 'stock-gitea', 'stock-matrix']
const isAccount = (name) => accounts.includes(name)

async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'orgkit private-readers-'))
  const file = (name) => join(cwd, name)
  const save = async (name, bytes) => {
    await writeFile(file(name), bytes, { mode: 0o600 })
    return sha(bytes)
  }
  const routes = new Map(),
    tokens = new Map()
  const seen = []
  const replies = {}
  let hook, fault
  const server = createServer(async (req, res) => {
    try {
      // The exact method, prefix, destination and token must all match.
      assert.equal(req.method, 'GET')
      const key = [...tokens]
        .filter(([, auth]) => auth === req.headers.authorization)
        .map(([reader]) => routes.get(reader + ':' + req.url))
        .find(Boolean)
      assert.ok(key, 'Unexpected service request or credential')
      seen.push(key)
      await hook?.(key)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(replies[key]))
    } catch (error) {
      fault = error
      res.writeHead(403).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await once(server, 'close')
    await rm(cwd, { force: true, recursive: true, maxRetries: 5 })
    assert.ifError(fault)
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const git = '/services/git/api/v1/'
  const chat = '/services/chat/_matrix/client/v3/'
  const teams = [],
    deliveries = []
  const access = { apiVersion: 'orgkit/portfolio-readers-v1', teams: [] }
  const name = (key) => 'private-' + key + '.secret'
  async function rotate(key, token = randomUUID()) {
    tokens.set(key, (key.endsWith('gitea') ? 'token ' : 'Bearer ') + token)
    await save(name(key), token + '\r\n')
  }
  for (const [i, id] of ['billing', 'stock'].entries()) {
    const project = id.toUpperCase()
    const repo = git + 'repos/private/' + id
    const roomId = '!' + id + ':localhost'
    const room = chat + 'rooms/%21' + id + '%3Alocalhost/'
    const gitea = { url: base + repo + '/', repositoryId: i + 1, author: id + 'writer' }
    const matrix = { url: base + room, sender: '@' + id + 'sender:localhost' }
    teams.push({ id, project, gitea, matrix, commitStatus: { context: 'build', creator: id + 'ci' } })
    const g = id + '-gitea',
      m = id + '-matrix'
    const login = id + 'observer',
      userId = '@' + login + ':localhost'
    access.teams.unshift({
      id,
      gitea: { url: gitea.url, credentialFile: name(g), userId: 42 + i, login },
      matrix: { url: matrix.url, credentialFile: name(m), userId },
    })
    await rotate(g)
    await rotate(m)
    const record = {
      commit: digest(id),
      number: 17,
      review: digest(g),
      notify: digest(m),
      reference: '$' + id,
    }
    deliveries.push({ id, records: [record] })
    const route = (reader, path, key, response) => {
      routes.set(reader + ':' + path, key)
      replies[key] = response
    }
    route(g, git + 'user', g, { id: 42 + i, login, email: 'private-address' })
    route(m, chat + 'account/whoami', m, { user_id: userId, ...(i && { is_guest: false }) })
    const repository = { id: gitea.repositoryId, full_name: 'private/' + id }
    route(g, repo, id + '-repository', repository)
    route(g, repo + '/issues/17', id + '-issue', {
      repository,
      number: 17,
      pull_request: null,
      user: { id: 101 + i, login: gitea.author },
      title: 'Review ' + project + ' at ' + record.commit.slice(0, 12),
      body: 'Review Git commit ' + record.commit + '.\n\norgkit-delivery-' + record.review,
    })
    route(m, room + 'event/%24' + id, id + '-event', {
      event_id: record.reference,
      type: 'm.room.message',
      room_id: roomId,
      sender: matrix.sender,
      origin_server_ts: 1767891234567,
      content: {
        msgtype: 'm.text',
        'm.mentions': {},
        body: project + ' · Review ticket #17 opened for commit ' + record.commit + '.',
      },
    })
  }
  await save('targets', encode({ teams }))
  const review = {
    apiVersion: 'orgkit/portfolio-review-v1',
    teams,
    proposal: digest('proposal'),
    expires: 1,
    revision: digest('revision'),
    lock: digest('lock'),
  }
  const reviewSha256 = sha(encode(review))
  const receipt = {
    apiVersion: 'orgkit/portfolio-receipt-v1',
    review,
    reviewSha256,
    chain: { rows: 30, head: digest('head') },
    deliveries,
  }
  const pin = await save('receipt', encode(receipt))
  // Unlike receipt files, the private reader document is pinned as supplied.
  const bytes = JSON.stringify(access) + '\r\n'
  const accessPin = await save('access', bytes)
  const verify = ['verify-as', 'receipt', pin, 'access', accessPin, reviewSha256]
  const check = ['check-readers', 'targets', 'access', accessPin]
  const legacy = ['verify', 'receipt', pin, 'access', reviewSha256]
  async function run(args, expected) {
    seen.length = 0
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    const result = execute(process.execPath, [cli, ...args], {
      cwd,
      env,
      timeout: 30000,
      windowsHide: true,
    })
    if (expected) {
      const { stdout, stderr } = await result
      assert.equal(stderr, '')
      assert.deepEqual(JSON.parse(stdout), expected)
    } else {
      await assert.rejects(result, (error) => {
        assert.equal(error.code, 1)
        assert.equal(error.stdout, '')
        assert.match(error.stderr, /^Portfolio audit failed\. Please [^\r\n]+\.\r?\n$/)
        assert.doesNotMatch(
          error.stderr,
          /private-|127\.0\.0\.1|observer|billing|stock|[a-f0-9]{40}|[a-f0-9]{8}-[a-f0-9]{4}/i,
        )
        return true
      })
    }
    assert.ifError(fault)
    return [...seen]
  }
  return {
    run,
    verify,
    check,
    receipt,
    legacy,
    access,
    bytes,
    save,
    rotate,
    replies,
    file,
    name,
    onRequest: (fn) => {
      hook = fn
    },
  }
}

test('check-readers uses only account endpoints and verify-as brackets all records across token renewal', async (t) => {
  const { run, check, verify, rotate } = await fixture(t)
  const probes = await run(check, { readers })
  assert.deepEqual([...new Set(probes)].sort(), accounts)
  for (let i = 0; i < 2; i++) {
    const events = await run(verify, { teams: 2, pairs: 2, readers })
    const start = events.findIndex((key) => !isAccount(key))
    const end = events.findLastIndex((key) => !isAccount(key))
    assert.deepEqual(events.slice(0, start).sort(), accounts)
    assert.deepEqual(events.slice(end + 1).sort(), accounts)
    assert.deepEqual(events.slice(start, end + 1).sort(), [
      'billing-event',
      'billing-issue',
      'billing-repository',
      'stock-event',
      'stock-issue',
      'stock-repository',
    ])
    if (!i) for (const key of accounts) await rotate(key)
  }
})

test('a pinned receipt with a malformed final pair fails before the first account request', async (t) => {
  const { run, verify, receipt, save } = await fixture(t)
  receipt.deliveries[1].records[0].reference = '$not/one-segment'
  const hash = await save('receipt', encode(receipt))
  assert.deepEqual(await run(verify.with(2, hash)), [])
})

test('all pins, writer separation and private input checks precede any network activity', async (t) => {
  const { run, check, verify, access, bytes, save, file, name } = await fixture(t)
  for (const index of [2, 4, 5]) assert.deepEqual(await run(verify.with(index, digest('stale'))), [])
  await save('access', bytes.trim())
  assert.deepEqual(await run(check), [])
  const [stock, billing] = access.teams
  for (const change of [
    { gitea: { login: 'stockwriter' } },
    { gitea: { login: 'billingci' } },
    { gitea: { login: billing.gitea.login } },
    { gitea: { userId: billing.gitea.userId } },
    { matrix: { userId: '@billingsender:localhost' } },
    { matrix: { userId: billing.matrix.userId } },
    { matrix: { credentialFile: './' + stock.matrix.credentialFile } },
    { gitea: { url: stock.gitea.url.replace('/services/', '/other/') } },
  ]) {
    const modified = structuredClone(access)
    for (const [service, values] of Object.entries(change))
      Object.assign(modified.teams[0][service], values)
    const hash = await save('access', encode(modified))
    assert.deepEqual(await run(verify.with(4, hash)), [])
  }
  for (const malformed of ['\ufeff' + bytes, bytes.replace('"teams":', '"teams":[],"teams":')]) {
    const hash = await save('access', malformed)
    assert.deepEqual(await run(check.with(3, hash)), [])
  }
  await save('access', bytes)
  await link(file(name('stock-matrix')), file('alias'))
  assert.deepEqual(await run(verify), [])
})

test('separate files with the same token are refused before contacting either service', async (t) => {
  const { run, check, verify, save, name } = await fixture(t)
  const token = randomUUID()
  await save(name('billing-gitea'), token + '\n')
  await save(name('stock-matrix'), token)
  for (const args of [check, verify]) assert.deepEqual(await run(args), [])
})

test('the last reader must also match both Gitea identifiers or a non-guest Matrix account', async (t) => {
  const { run, check, verify, replies } = await fixture(t)
  for (const [key, change] of [
    ['stock-gitea', { id: 99 }],
    ['stock-gitea', { login: 'Stockobserver' }],
    ['stock-matrix', { user_id: '@private-other:localhost' }],
    ['stock-matrix', { is_guest: true }],
    ['stock-matrix', { is_guest: 0 }],
  ]) {
    const original = replies[key]
    replies[key] = { ...original, ...change }
    const seen = await run(verify)
    assert.ok(seen.includes(key) && seen.every(isAccount))
    replies[key] = original
  }
  replies['billing-matrix'].user_id = '@private-other:localhost'
  const probes = await run(check)
  assert.ok(probes.includes('billing-matrix') && probes.every(isAccount))
})

test('same-instance readers cannot write the ticket under another login', async (t) => {
  const { run, verify, replies } = await fixture(t)
  const user = replies['billing-issue'].user
  for (const change of [{ id: 43 }, { id: undefined }, { id: 0 }, { login: 'private-other' }]) {
    replies['billing-issue'].user = { ...user, ...change }
    const seen = await run(verify)
    assert.ok(seen.includes('billing-issue'))
    assert.ok(!seen.includes('billing-event'))
  }
})

test('changed access or credentials during account checks cannot reach any records', async (t) => {
  const { run, verify, onRequest, save, bytes, name } = await fixture(t)
  for (const edit of ['access', 'token']) {
    let replaced = false
    onRequest(async (key) => {
      if (replaced) return
      replaced = true
      if (edit === 'access') await save('access', bytes + ' ')
      else await save(name(key.endsWith('gitea') ? 'stock-matrix' : 'stock-gitea'), randomUUID())
    })
    const seen = await run(verify)
    assert.ok(replaced && seen.every(isAccount))
    await save('access', bytes)
  }
})

test('a token replaced during ticket readback is never sent and invalidates the run', async (t) => {
  const { run, verify, onRequest, save, name } = await fixture(t)
  // The server recognizes only the original token. Reading the replacement
  // from disk for the event request would register a failed server assertion.
  onRequest(async (key) => {
    if (key === 'billing-repository') await save(name('billing-matrix'), randomUUID())
  })
  const seen = await run(verify)
  assert.ok(seen.includes('billing-repository'))
})

test('a different account after reading the records prevents a successful result', async (t) => {
  const { run, verify, replies, onRequest } = await fixture(t)
  onRequest((key) => {
    if (key === 'stock-event') replies['billing-gitea'].id = 98
  })
  const seen = await run(verify)
  assert.ok(seen.includes('stock-event'))
  assert.ok(seen.lastIndexOf('billing-gitea') > seen.indexOf('stock-event'))
})

test('legacy verification keeps its original output and refuses the new document', async (t) => {
  const { run, legacy, access, save, replies } = await fixture(t)
  assert.deepEqual(await run(legacy), [])
  await save('access', legacyAccess(access))
  delete replies['billing-issue'].user.id
  const seen = await run(legacy, { teams: 2, pairs: 2 })
  assert.equal(seen.length, 6)
  assert.ok(!seen.some(isAccount))
})

function legacyAccess({ teams }) {
  const old = ({ url, credentialFile }) => ({ url, credentialFile })
  return encode({
    teams: teams.map(({ id, gitea, matrix }) => ({ id, gitea: old(gitea), matrix: old(matrix) })),
  })
}

test('only legacy verification accepts the same Gitea token in separate team files', async (t) => {
  const { run, verify, check, legacy, access, save, rotate } = await fixture(t)
  const shared = randomUUID()
  await rotate('billing-gitea', shared)
  await rotate('stock-gitea', shared)
  assert.deepEqual(await run(check), [])
  assert.deepEqual(await run(verify), [])
  await save('access', legacyAccess(access))
  const seen = await run(legacy, { teams: 2, pairs: 2 })
  assert.deepEqual(seen.filter((key) => key.endsWith('-issue')).sort(), ['billing-issue', 'stock-issue'])
  assert.equal(seen.length, 6)
  assert.ok(!seen.some(isAccount))
})

test('strong verification cannot fall back to unpinned accounts', async (t) => {
  const { run, verify, check, access, save } = await fixture(t)
  const hash = await save('access', legacyAccess(access))
  assert.deepEqual(await run(verify.with(4, hash)), [])
  assert.deepEqual(await run(check.with(3, hash)), [])
})
