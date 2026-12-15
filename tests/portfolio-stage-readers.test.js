// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { digest, encode, sha } from '../examples/portfolio-audit/files.mjs'
import { policyStep } from '../examples/portfolio-audit/witness-policy.mjs'

const cli = fileURLToPath(new URL('../examples/portfolio-audit/audit.mjs', import.meta.url))
const exec = promisify(execFile)
const ticket = {
  commit: 'a'.repeat(40),
  review: digest('review'),
  reviewState: 'done',
  number: 17,
  notify: digest('notice'),
  notifyState: 'waiting',
}
const done = { ...ticket, notifyState: 'done', reference: '$receipt' }

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'orgkit-stage-private-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const save = async (name, data) => {
    const file = join(dir, name)
    await writeFile(file, data, { mode: 0o600 })
    return file
  }
  const repo = '/git/api/v1/repos/orgkit/billing'
  const room = '/chat/_matrix/client/v3/rooms/%21billing%3Alocalhost/'
  const routes = new Map([
    ['/git/api/v1/user', 'user'],
    ['/chat/_matrix/client/v3/account/whoami', 'whoami'],
    [repo, 'repo'],
    [repo + '/issues/17', 'issue'],
    [room + 'event/%24receipt', 'event'],
  ])
  const repository = { id: 2, full_name: 'orgkit/billing' }
  const responses = {
    user: { id: 42, login: 'billingreader' },
    whoami: { user_id: '@billingreader:localhost', is_guest: false },
    repo: repository,
    issue: {
      repository,
      number: 17,
      pull_request: null,
      user: { id: 12, login: 'writer' },
      title: 'Review Billing at aaaaaaaaaaaa',
      body: 'Review Git commit ' + ticket.commit + '.\n\norgkit-delivery-' + ticket.review,
    },
    event: {
      event_id: done.reference,
      type: 'm.room.message',
      room_id: '!billing:localhost',
      sender: '@bot:localhost',
      origin_server_ts: 1767891234567,
      content: {
        msgtype: 'm.text',
        'm.mentions': {},
        body: 'Billing · Review ticket #17 opened for commit ' + ticket.commit + '.',
      },
    },
  }
  const seen = []
  const server = createServer((req, res) => {
    const key = routes.get(req.url)
    seen.push(key)
    const matrix = key === 'whoami' || key === 'event'
    const auth = matrix ? 'Bearer private-billing-matrix' : 'token private-billing-gitea'
    const value = responses[key]
    if (!key || req.method !== 'GET' || req.headers.authorization !== auth || !value) {
      res.writeHead(401).end('private-service-error')
      return
    }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(typeof value === 'function' ? value() : value))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await once(server, 'close')
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const teams = ['Billing', 'Stock'].map((project, i) => {
    const id = project.toLowerCase()
    return {
      id,
      project,
      gitea: { url: base + repo.replace('billing', id) + '/', repositoryId: i + 2, author: 'writer' },
      matrix: { url: base + room.replace('billing', id), sender: '@bot:localhost' },
      commitStatus: { context: 'orgkit/verify', creator: 'ci' },
    }
  })
  const targets = {
    teams,
    initial: ['billing'],
    publisher: digest('issuer'),
    versions: { '0.9.0': digest('first'), '1.0.0': digest('full') },
  }
  const readers = []
  for (const [i, { id, gitea, matrix }] of teams.entries()) {
    for (const service of ['gitea', 'matrix']) {
      const name = id + '-' + service
      await save(name + '.secret', 'private-' + name + '\n')
    }
    readers.push({
      id,
      gitea: {
        url: gitea.url,
        credentialFile: id + '-gitea.secret',
        login: id + 'reader',
        userId: 42 + i,
      },
      matrix: {
        url: matrix.url,
        credentialFile: id + '-matrix.secret',
        userId: '@' + id + 'reader:localhost',
      },
    })
  }
  const access = encode({ apiVersion: 'orgkit/portfolio-readers-v1', teams: readers.reverse() })
  const accessPath = await save('private-access.json', access)
  let serial = 0
  async function signed(records, prior) {
    const revision = prior ? 2 : 1
    const review = {
      apiVersion: 'orgkit/portfolio-stage-review-v1',
      revision,
      targets,
      // Proposal expiry is historical. Service authorization is checked now.
      expires: 1,
      proposal: digest(['proposal', revision]),
      desired: digest(['desired', revision]),
      lock: digest(['lock', revision]),
      base: digest('base'),
      previous: prior ? { sha256: prior.proof[1], signer: prior.proof[3] } : null,
    }
    const deliveries = [{ id: 'billing', records }]
    if (prior) deliveries.push({ id: 'stock', records: [] })
    const reviewSha256 = sha(encode(review))
    const bytes = encode({
      apiVersion: 'orgkit/portfolio-checkpoint-v1',
      review,
      reviewSha256,
      chain: { rows: revision * 20, head: digest(['head', revision]) },
      events: 8,
      connections: digest('connections'),
      deliveries,
      retained: digest(['retained', revision]),
    })
    const keys = generateKeyPairSync('ed25519')
    const prefix = 'private-' + ++serial
    const proof = [
      await save(prefix + '.json', bytes),
      sha(bytes),
      await save(prefix + '.pub', keys.publicKey.export({ type: 'spki', format: 'pem' })),
      sha(keys.publicKey.export({ type: 'spki', format: 'der' })),
      await save(prefix + '.sig', sign(null, bytes, keys.privateKey)),
    ]
    const args = [
      'verify-stage-as',
      ...proof,
      accessPath,
      sha(access),
      reviewSha256,
      ...(prior?.proof ?? []),
    ]
    return { proof, args }
  }
  async function run(args, { deny = false, policy } = {}) {
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
    if (policy) {
      const bytes = encode({ version: 1, ...policy })
      env.ORGKIT_WITNESS_POLICY = await save('private-policy.json', bytes)
      env.ORGKIT_WITNESS_POLICY_SHA256 = sha(bytes)
    }
    const command = exec(process.execPath, [cli, ...args], { env, windowsHide: true, timeout: 30000 })
    if (!deny) {
      const { stdout, stderr } = await command
      assert.equal(stderr, '')
      return JSON.parse(stdout)
    }
    await assert.rejects(command, (error) => {
      assert.equal(error.code, 1)
      assert.equal(error.stdout, '')
      if (policy) assert.equal(error.stderr.trim(), 'Portfolio audit failed. Please ' + policyStep + '.')
      assert.match(error.stderr.trim(), /^Portfolio audit failed\. Please [^\r\n]+\.$/)
      assert.doesNotMatch(error.stderr, /private-|\.secret|127\.0\.0\.1|billing|localhost|[0-9a-f]{64}/i)
      return true
    })
  }
  return { signed, run, seen, responses, witnessFile: join(dir, 'private-policy.json') }
}

test('signed stage checks no service for undecided or rejected tickets, only Git for unsent notices', async (t) => {
  const { signed, run, seen } = await fixture(t)
  const { args } = await signed([
    { commit: 'b'.repeat(40), review: digest('waiting'), reviewState: 'waiting' },
    { commit: 'c'.repeat(40), review: digest('rejected'), reviewState: 'rejected' },
  ])
  const first = { revision: 1, teams: 1, pairs: 0 }
  assert.deepEqual(await run(args), {
    ...first,
    waiting: 1,
    rejected: 1,
    readers: { gitea: 0, matrix: 0 },
  })
  await run(args.with(7, digest('wrong access')), { deny: true })
  assert.deepEqual(seen, [])
  for (const notifyState of ['waiting', 'rejected']) {
    const stage = await signed([{ ...ticket, notifyState }])
    assert.deepEqual(await run(stage.args), {
      ...first,
      waiting: 0,
      rejected: 0,
      [notifyState]: 1,
      readers: { gitea: 1, matrix: 0 },
    })
    assert.deepEqual(seen.splice(0), ['user', 'repo', 'issue', 'user'])
  }
})

test('a completed notice requires both signed stages, current witness trust and both service identities', async (t) => {
  const { signed, run, seen, responses, witnessFile } = await fixture(t)
  const first = await signed([ticket])
  const { args, proof } = await signed([done], first)
  const keys = [first.proof[3], proof[3]]
  for (const revoked of keys) {
    const policy = { allowed: keys.filter((key) => key !== revoked), revoked: [revoked] }
    await run(args, { deny: true, policy })
    // Both witnesses must be accepted before even opening a missing access document.
    await run(args.with(6, args[6] + '.missing'), { deny: true, policy })
  }
  await run(args.slice(0, -5), { deny: true })
  await run(args.with(5, first.proof[4]), { deny: true })
  await run(args.with(-1, proof[4]), { deny: true })
  const substituted = await signed([ticket])
  assert.equal(substituted.proof[1], first.proof[1])
  await run([...args.slice(0, -5), ...substituted.proof], { deny: true })
  await run(args.with(8, digest('wrong review')), { deny: true })
  await run(args.with(7, digest('wrong access')), { deny: true })
  await run(['verify-stage', ...args.slice(1, 7), ...args.slice(8)], { deny: true })
  assert.deepEqual(seen, [])
  // A local list replaced during the account checks must stop the readback.
  const policy = { allowed: keys, revoked: [] }
  const original = responses.whoami
  responses.whoami = () => {
    writeFileSync(witnessFile, encode({ version: 1, allowed: [keys[1]], revoked: [keys[0]] }))
    return original
  }
  await run(args, { deny: true, policy })
  assert.deepEqual(seen.splice(0).sort(), ['user', 'whoami'])
  responses.whoami = original
  const result = await run(args, { policy })
  assert.deepEqual(result, {
    revision: 2,
    teams: 2,
    pairs: 1,
    waiting: 0,
    rejected: 0,
    readers: { gitea: 1, matrix: 1 },
  })
  assert.deepEqual(seen.slice(0, 2).sort(), ['user', 'whoami'])
  assert.deepEqual(seen.slice(2, -2), ['repo', 'issue', 'event'])
  assert.deepEqual(seen.slice(-2).sort(), ['user', 'whoami'])
})

test('staged verification rejects expired credentials and changed readers without leaking partial results', async (t) => {
  const { signed, run, seen, responses } = await fixture(t)
  const { args } = await signed([done])
  const original = responses.whoami
  for (const reply of [null, { ...original, is_guest: true }, { user_id: '@private-other:localhost' }]) {
    responses.whoami = reply
    await run(args, { deny: true })
    assert.ok(seen.includes('whoami'))
    assert.ok(seen.splice(0).every((key) => key === 'user' || key === 'whoami'))
  }
  responses.whoami = original
  // The writer cannot share an ID with a reader pinned for the inactive team.
  responses.issue.user.id = 43
  await run(args, { deny: true })
  assert.ok(seen.includes('issue') && !seen.includes('event'))
  seen.length = 0
  responses.issue.user.id = 12
  const reader = responses.user
  responses.user = () => (seen.includes('event') ? { ...reader, id: 99 } : reader)
  await run(args, { deny: true })
  assert.ok(seen.includes('event') && seen.lastIndexOf('user') > seen.indexOf('event'))
})
