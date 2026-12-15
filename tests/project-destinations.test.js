import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { inspectLayers } from '../qualification/layer-inbox.mjs'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { scratch } from './support.js'

async function checkDeliveries(t, nested, published) {
  const root = await scratch(t)
  const commits = { billing: 'a'.repeat(40), stock: 'b'.repeat(40) }
  const state = { billing: 'success', stock: 'pending' }
  const heads = new Set()
  const checks = new Set()
  // Each dispatch must use the issue writer's token for fresh HEAD and CI checks.
  const expectedReads = []
  function publish(id, status) {
    assert.deepEqual(expectedReads, [])
    state[id] = status
    expectedReads.push(id + ':head', id + ':' + status)
  }
  const deliveries = new Set()
  const receipts = {}
  const writes = []
  const audited = []
  let failure

  // Keep the first unexpected request, even if a provider handles the error and retries.
  async function service() {
    const routes = new Map()
    const server = createServer(async (req, res) => {
      try {
        const prefix = [...routes.keys()].find((key) => req.url.startsWith(key) || req.url + '/' === key)
        assert(prefix, 'Unexpected destination')
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const [code, response] = routes.get(prefix)(
          req.url + '/' === prefix ? req.method : req.method + ' ' + req.url.slice(prefix.length),
          req.headers.authorization,
          chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined,
        )
        res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(response))
      } catch (error) {
        failure ??= error
        res.writeHead(400).end('{}')
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise((done) => server.close(done)))
    return (prefix, handler) => {
      routes.set(prefix, handler)
      return 'http://127.0.0.1:' + server.address().port + prefix
    }
  }

  const gitea = await service()
  const matrix = await service()
  const teams = []
  const targets = []
  const access = []
  for (const [id, project] of [
    ['billing', 'Billing'],
    ['stock', 'Stock'],
  ]) {
    const creator = (published ? 'orgkitlayers' : nested ? 'orgkitdept' : 'orgkit') + id
    const repository = creator + '/' + id
    const context = 'orgkit/verify'
    const commit = commits[id]
    const tokens = {}
    for (const name of ['ci', 'gitea', 'matrix', 'audit', 'observer']) {
      tokens[name] = randomBytes(20).toString('hex')
      await writeFile(resolve(root, id + '-' + name + '.secret'), tokens[name], { mode: 0o600 })
    }
    const identity = { id: teams.length + 1, full_name: repository }
    let issue, event
    let verified = false
    const repo = gitea('/api/v1/repos/' + repository + '/', (route, auth, data) => {
      if (auth === 'token ' + tokens.audit) {
        assert(issue && event)
        assert.equal(data, undefined)
        assert(['GET', 'GET issues/1'].includes(route), 'Unexpected Gitea audit request')
        audited.push(id + (route === 'GET' ? ':repo' : ':issue'))
        return [200, route === 'GET' ? identity : issue]
      }
      const reader = auth === 'token ' + tokens.ci
      const writer = auth === 'token ' + tokens.gitea
      assert(reader || writer, 'Wrong Gitea credential for ' + id)
      if (route === 'GET commits?limit=1&page=1') {
        if (writer) assert.equal(expectedReads.shift(), id + ':head')
        else heads.add(id)
        return [200, [{ sha: commit }]]
      }
      if (route === 'GET commits/' + commit + '/status?limit=50&page=1') {
        assert(heads.has(id), 'Status checked before reading the repository')
        if (writer) assert.equal(expectedReads.shift(), id + ':' + state[id])
        else checks.add(id + ':' + state[id])
        return [
          200,
          {
            sha: commit,
            repository: { full_name: repository },
            total_count: 1,
            statuses: [{ context, creator: { login: creator }, status: state[id] }],
          },
        ]
      }
      assert(writer, 'Reader must never access issues')
      if (route === 'GET issues?limit=1&type=issues') return [200, issue ? [issue] : []]
      if (route === 'GET issues/1') {
        assert(issue)
        verified = true
        return [200, issue]
      }
      assert.equal(route, 'POST issues')
      assert.deepEqual(expectedReads, [])
      assert.equal(state[id], 'success')
      assert(!issue && checks.has(id + ':success'))
      const delivery = data.body.slice(-64)
      assert.match(delivery, /^[a-f0-9]{64}$/)
      assert.deepEqual(data, {
        title: 'Review ' + project + ' at ' + commit.slice(0, 12),
        body: 'Review Git commit ' + commit + '.\n\norgkit-delivery-' + delivery,
      })
      issue = { ...data, number: 1, repository: identity, user: { login: creator }, pull_request: null }
      receipts[id] = { id: delivery }
      deliveries.add(delivery)
      writes.push(id + ':issue')
      return [201, issue]
    })
    const sender = '@' + creator + ':localhost'
    const room = matrix('/_matrix/client/v3/rooms/%21' + id + '%3Alocalhost/', (route, auth, data) => {
      if (auth === 'Bearer ' + tokens.observer) {
        assert(event)
        assert.equal(data, undefined)
        assert.equal(route, 'GET event/%24' + id)
        audited.push(id + ':notice')
        return [200, event]
      }
      assert(auth === 'Bearer ' + tokens.matrix, 'Wrong Matrix credential for ' + id)
      if (route === 'GET state/m.room.create') return [200, {}]
      if (route === 'GET state/m.room.encryption') return [404, { errcode: 'M_NOT_FOUND' }]
      assert.match(route, /^PUT send\/m\.room\.message\/[a-f0-9]{64}$/)
      assert(verified, 'Notice sent before Gitea readback')
      assert.deepEqual(data, {
        msgtype: 'm.text',
        body: project + ' · Review ticket #1 opened for commit ' + commit + '.',
        'm.mentions': {},
      })
      assert(!event)
      event = {
        event_id: '$' + id,
        type: 'm.room.message',
        origin_server_ts: Date.now(),
        room_id: '!' + id + ':localhost',
        sender,
        content: data,
      }
      deliveries.add(route.slice(-64))
      receipts[id].reference = event.event_id
      writes.push(id + ':notice')
      return [200, { event_id: '$' + id }]
    })
    teams.push({
      id,
      project,
      gitea: { url: repo, credentialFile: id + '-gitea.secret' },
      commitStatus: { creator, context, credentialFile: id + '-ci.secret' },
      matrix: { url: room, credentialFile: id + '-matrix.secret' },
    })
    targets.push({
      id,
      project,
      gitea: { url: repo, repositoryId: identity.id, author: creator },
      matrix: { url: room, sender },
      commitStatus: { context, creator },
    })
    access.push({
      id,
      gitea: { url: repo, credentialFile: id + '-audit.secret' },
      matrix: { url: room, credentialFile: id + '-observer.secret' },
    })
  }
  await writeFile(resolve(root, 'portfolio.json'), JSON.stringify({ teams }))
  await writeFile(resolve(root, 'targets.json'), JSON.stringify({ teams: targets }))
  await writeFile(resolve(root, 'access.json'), JSON.stringify({ teams: access }))

  const args = [resolve('qualification/project-destinations.mjs'), root]
  if (nested) args.push('--organisation')
  if (published) args.push('--published-layers')
  const child = spawn(process.execPath, args, {
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: root,
      TMP: root,
      TMPDIR: root,
      ...published,
    },
  })
  const closed = once(child, 'close').catch((error) => {
    failure ??= error
  })
  child.stdin.on('error', (error) => {
    failure ??= error
  })
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', (text) => {
    stderr += text
  })
  async function checkpoint(name) {
    const deadline = Date.now() + 180_000
    while (true) {
      if (failure) throw failure
      assert(child.exitCode === null && child.signalCode === null, 'Trial exited early\n' + stderr)
      assert(Date.now() < deadline, 'Trial did not reach ' + name)
      const data = await readFile(resolve(root, name + '.json'), 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      if (data) return JSON.parse(data)
      await delay(100)
    }
  }
  try {
    const review = await checkpoint('billing-approved')
    assert.equal(review.commit, commits.billing)
    assert.match(review.id, /^[a-f0-9]{64}$/)
    assert.deepEqual(writes, [])
    publish('billing', 'failure')
    child.stdin.write('billing-failure\n')
    assert.deepEqual(await checkpoint('billing-blocked'), review)
    assert.deepEqual(expectedReads, [])
    assert.deepEqual(writes, [])
    publish('billing', 'success')
    child.stdin.write('billing-recovered\n')
    assert.deepEqual(await checkpoint('first-project'), commits)
    assert(deliveries.has(review.id))
    assert.deepEqual(checks, new Set(['billing:success', 'stock:pending']))
    assert.deepEqual(writes, ['billing:issue', 'billing:notice'])
    publish('stock', 'success')
    child.stdin.end('success')
    const result = await Promise.race([closed, delay(180_000, null, { ref: false })])
    if (failure) throw failure
    assert(result, 'Trial did not finish after Stock passed')
    assert.deepEqual(result, [0, null], stderr)
    assert.deepEqual(expectedReads, [])
    assert(checks.has('stock:success'))
    assert.deepEqual(writes, ['billing:issue', 'billing:notice', 'stock:issue', 'stock:notice'])
    assert.equal(deliveries.size, 4)
    if (nested) {
      const file = await readFile(resolve(root, 'organisation-receipts.json'), 'utf8')
      assert.deepEqual(JSON.parse(file), receipts)
      const updates = JSON.parse(await readFile(resolve(root, 'organisation-updates.json'), 'utf8'))
      assert.equal(updates.latePublications, published ? 0 : 2)
      if (published) {
        assert.equal(updates.publisherJobs, 3)
        assert.equal(updates.receivedEditions, 3)
        assert.equal(updates.issuerKeysAtRecipient, 0)
      }
      assert.equal(updates.activeUnchanged, 2)
      assert.equal(updates.nestedUpdates, 2)
      assert.equal(updates.blockedRetarget, true)
      assert.equal(updates.restoredRevision, 1)
      assert.equal(updates.resumedAfterFailure, true)
      assert.equal(updates.blockedUnsafeRestore, true)
      assert.equal(updates.preserved[0], review.id)
      assert.equal(new Set(updates.preserved).size, 2)
      assert(updates.preserved.every((id) => deliveries.has(id)))
      assert.deepEqual(audited, [])
    } else {
      assert.deepEqual(
        audited.sort(),
        teams.flatMap(({ id }) => [id + ':issue', id + ':notice', id + ':repo']),
      )
    }
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
}

test('the project qualification sends tickets and notices only to the project whose check passed', (t) =>
  checkDeliveries(t, false))

test('two nested projects isolate CI, tickets and notices across failure and restart', (t) =>
  checkDeliveries(t, true))

test('three separate publishers supply reviewed editions for two working projects', async (t) => {
  const base = await scratch(t)
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const roles = ['forge', 'departments', 'organisations']
  const credentials = {}
  let upstream
  for (const [index, role] of roles.entries()) {
    const output = resolve(base, role)
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        resolve('qualification/layer-job.mjs'),
        role,
        output,
        ...(upstream ? [upstream.dir, upstream.anchor] : []),
      ],
      { windowsHide: true, env: { PATH, SystemRoot, TEMP, TMP, TMPDIR }, timeout: 180_000 },
    )
    const { publisher, signer, anchor, counts } = JSON.parse(stdout)
    assert.equal(publisher, role)
    assert.deepEqual(
      counts,
      [0, 1, 2].map((n) => 10 + index + n * (2 + index)),
    )
    assert.match(signer, /^[a-f0-9]{64}$/)
    credentials['ORGKIT_' + role.toUpperCase() + '_SIGNER'] = signer
    upstream = { dir: output, anchor }
  }
  assert.equal(new Set(Object.values(credentials)).size, 3)
  await assert.rejects(inspectLayers(upstream.dir, '0'.repeat(64)), /anchor changed/)
  await checkDeliveries(t, true, {
    ...credentials,
    ORGKIT_EDITION_INBOX: upstream.dir,
    ORGKIT_EDITION_ANCHOR: upstream.anchor,
  })
  // A file outside the publication profile must not be forwarded to the recipient.
  await writeFile(resolve(upstream.dir, '1', 'unexpected.txt'), 'additional bytes', { flag: 'wx' })
  await assert.rejects(
    inspectLayers(upstream.dir, upstream.anchor),
    /Unexpected publisher artifact contents/,
  )
})
