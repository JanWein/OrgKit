// SPDX-License-Identifier: MIT
// Exercise the real registry, Hub, worker and standalone auditor. Only the two
// destination APIs are simulated, on ephemeral loopback ports with fresh credentials.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { json } from 'node:stream/consumers'
import { promisify } from 'node:util'
import { read, sha, write } from '../core/io.js'
import { stagedPortfolio } from '../examples/projects/staged-portfolio.mjs'
import { launchOffice } from '../tests/office-stack.js'
import { witnessSettings } from './stage-policy.mjs'

const exec = promisify(execFile)
const adopt = process.argv[2] === '--adopt'
const policyTest = process.argv.at(-1) === '--policy'
let handoffSource
const entry = resolve(process.env.ORGKIT_AUDIT_ENTRY || 'examples/portfolio-audit/audit.mjs')
const temporary = resolve(tmpdir())
const base = await mkdtemp(resolve(temporary, 'orgkit-staged-audit-'))
const file = (name) => resolve(base, name)
const install = file('installation')
const local = (name) => resolve(install, name)
const access = file('access.json')
const targets = file('targets.json')
const settings = file('portfolio.json')
const servers = []
const writes = []
const reads = []
const checks = new Set()
const billing = { id: 'billing', project: 'Billing', commit: 'a'.repeat(40), status: 'success' }
const stock = { id: 'stock', project: 'Stock', commit: 'c'.repeat(40), status: 'pending' }
const teams = [billing, stock]
let phase = 'start'
let failure

// Keep unexpected requests fatal even if a provider or the auditor catches a failed request.
async function service() {
  const routes = new Map()
  const server = createServer(async (req, res) => {
    try {
      const path = [...routes.keys()].find((key) => req.url.startsWith(key) || req.url + '/' === key)
      assert(path)
      const route = path === req.url + '/' ? req.method : req.method + ' ' + req.url.slice(path.length)
      const body = req.method === 'GET' ? undefined : await json(req)
      const [code, response] = routes.get(path)(route, req.headers.authorization, body)
      res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(response))
    } catch (error) {
      failure ??= error
      res.writeHead(400).end('{}')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  servers.push(server)
  return (path, handler) => {
    routes.set(path, handler)
    return 'http://127.0.0.1:' + server.address().port + path
  }
}

async function destinations() {
  const git = await service()
  const matrix = await service()
  const accounts = [],
    readers = [],
    approved = []
  for (const team of teams) {
    const { id, project } = team
    const creator = 'orgkit' + id
    const repository = { id: approved.length + 1, full_name: creator + '/' + id }
    const sender = '@' + creator + ':localhost'
    const context = 'orgkit/verify'
    const tokens = {}
    const account = (role) => id + '-' + role + '.secret'
    for (const role of ['ci', 'issues', 'post', 'audit', 'observer']) {
      tokens[role] = randomBytes(20).toString('hex')
      await writeFile(file(account(role)), tokens[role], { mode: 0o600, flag: 'wx' })
    }
    let head, verified, writerHead, writerStatus
    const repo = git('/api/v1/repos/' + repository.full_name + '/', (route, auth, data) => {
      const { commit, status, issue } = team
      if (auth === 'token ' + tokens.audit) {
        assert(issue && ['GET', 'GET issues/1'].includes(route))
        reads.push(id + (route === 'GET' ? ':repo' : ':issue'))
        return [200, route === 'GET' ? repository : issue]
      }
      const writer = auth === 'token ' + tokens.issues
      assert(writer || auth === 'token ' + tokens.ci)
      if (route === 'GET commits?limit=1&page=1') {
        if (writer) writerHead = commit
        else head = commit
        return [200, [{ sha: commit }]]
      }
      if (route === 'GET commits/' + commit + '/status?limit=50&page=1') {
        assert.equal(writer ? writerHead : head, commit)
        if (writer) writerStatus = status
        else checks.add(commit + ':' + status)
        return [
          200,
          {
            sha: commit,
            repository,
            total_count: 1,
            statuses: [{ context, creator: { login: creator }, status }],
          },
        ]
      }
      assert(writer)
      if (route === 'GET issues?limit=1&type=issues') return [200, issue ? [issue] : []]
      if (route === 'GET issues/1') {
        assert(issue)
        verified = true
        return [200, issue]
      }
      assert.equal(route, 'POST issues')
      assert(!issue && team.ticket && checks.has(commit + ':success'))
      assert.equal(writerHead, commit)
      assert.equal(writerStatus, 'success')
      assert.equal(status, 'success')
      assert.deepEqual(data, {
        title: 'Review ' + project + ' at ' + commit.slice(0, 12),
        body: 'Review Git commit ' + commit + '.\n\norgkit-delivery-' + team.ticket,
      })
      writes.push(id + ':issue')
      team.issue = { ...data, repository, user: { login: creator }, number: 1, pull_request: null }
      return [201, team.issue]
    })
    const room = matrix('/_matrix/client/v3/rooms/%21' + id + '%3Alocalhost/', (route, auth, data) => {
      if (auth === 'Bearer ' + tokens.observer) {
        assert(team.event)
        assert.equal(route, 'GET event/%24' + id)
        reads.push(id + ':notice')
        return [200, team.event]
      }
      assert(auth === 'Bearer ' + tokens.post)
      if (route === 'GET state/m.room.create') return [200, {}]
      if (route === 'GET state/m.room.encryption') return [404, { errcode: 'M_NOT_FOUND' }]
      assert(verified && !team.event && team.notice)
      assert.equal(route, 'PUT send/m.room.message/' + team.notice)
      assert.deepEqual(data, {
        msgtype: 'm.text',
        body: project + ' · Review ticket #1 opened for commit ' + team.commit + '.',
        'm.mentions': {},
      })
      team.event = {
        event_id: '$' + id,
        type: 'm.room.message',
        room_id: '!' + id + ':localhost',
        origin_server_ts: Date.now(),
        unsigned: { transaction_id: team.notice },
        sender,
        content: data,
      }
      writes.push(id + ':notice')
      return [200, { event_id: team.event.event_id }]
    })
    accounts.push({
      id,
      project,
      gitea: { url: repo, credentialFile: account('issues') },
      commitStatus: { creator, context, credentialFile: account('ci') },
      matrix: { url: room, credentialFile: account('post') },
    })
    readers.push({
      id,
      gitea: { url: repo, credentialFile: account('audit') },
      matrix: { url: room, credentialFile: account('observer') },
    })
    approved.push({
      id,
      project,
      gitea: { url: repo, repositoryId: repository.id, author: creator },
      commitStatus: { creator, context },
      matrix: { url: room, sender },
    })
  }
  await write(settings, { teams: accounts })
  await write(access, { teams: readers })
  return approved
}

// Independently pin the two release byte streams and the expected membership.
async function approveTargets(approved) {
  const key = createPublicKey(await readFile(local('catalog/forge.pub')))
  assert.equal(key.asymmetricKeyType, 'ed25519')
  const publisher = sha(key.export({ type: 'spki', format: 'der' }))
  const { packages } = await read(local('catalog/registries/forge/index.json'))
  const name = 'forge/live-portfolio'
  const versions = {}
  for (const version of ['0.9.0', '1.0.0']) {
    const release = packages.find((p) => p.name === name && p.version === version)
    const { sha256, signature } = release
    assert.match(sha256, /^[a-f0-9]{64}$/)
    const bytes = await readFile(local('catalog/registries/forge/' + sha256 + '.json'))
    assert.equal(sha(bytes), sha256)
    const message = Buffer.from(['orgkit/v1', name, version, sha256, ''].join('\n'))
    assert(verify(null, message, key, Buffer.from(signature, 'base64')))
    const manifest = JSON.parse(bytes)
    assert.equal(manifest.name, name)
    assert.equal(manifest.version, version)
    const active = version === '0.9.0' ? [billing] : teams
    assert.deepEqual(
      Object.keys(manifest.nodes),
      active.map((team) => team.id),
    )
    for (const { id, project } of active)
      assert.deepEqual(manifest.nodes[id], { use: 'forge/checked-project@1.0.0', inputs: { project } })
    versions[version] = sha256
  }
  const release = await read(local('staged-targets.json'))
  assert.deepEqual(release, { publisher, versions, initial: ['billing'] })
  await write(targets, { teams: approved, ...release })
}

// Run a separate examiner without any of the services' environment credentials.
// Asynchronous execution leaves the loopback destinations available for readback.
let refusals = 0
let policyRefusals = 0
async function audit(command, args, refuse = false, policy) {
  const { PATH, SystemRoot } = process.env
  let result
  try {
    result = await exec(process.execPath, [entry, command, ...args], {
      windowsHide: true,
      timeout: 60_000,
      env: { PATH, SystemRoot, TEMP: base, TMP: base, TMPDIR: base, NODE_NO_WARNINGS: '1', ...policy },
    })
  } catch (error) {
    assert.equal(error.code, 1)
    if (!refuse) {
      if (/^Portfolio audit failed\. Please [a-zA-Z0-9 ,().-]+\.\s*$/.test(error.stderr))
        phase += ' — ' + error.stderr.trim()
      throw error
    }
    assert.equal(error.stdout, '')
    assert.match(error.stderr, /^Portfolio audit failed\./)
    assert.doesNotMatch(error.stderr, /\.secret|credentialFile|[a-f0-9]{40}/)
    if (command !== 'verify-stage')
      await assert.rejects(readFile(args[command === 'plan-stage' ? 2 : 3]), { code: 'ENOENT' })
    if (policy) {
      assert.match(error.stderr, /check the local witness policy and approved signer fingerprints/)
      policyRefusals++
    } else refusals++
    return
  }
  assert(!refuse, 'Examiner accepted altered evidence')
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}

async function planStage(proposal, revision, prior) {
  const proposed = file('proposal-' + revision + '.json')
  const review = file('review-' + revision + '.json')
  const previous = prior?.proof ?? []
  await write(proposed, proposal)
  phase = 'plan-stage ' + revision
  if (prior) {
    const changed = await read(targets)
    changed.teams[0].gitea.repositoryId += 100
    await write(file('changed-identity.json'), changed)
    await audit('plan-stage', [proposed, file('changed-identity.json'), review, ...previous], true)
    await audit('plan-stage', [proposed, targets, review], true)
  }
  const result = await audit('plan-stage', [proposed, targets, review, ...previous])
  const bytes = await readFile(review)
  assert.deepEqual(result, { revision, teams: revision, sha256: sha(bytes) })
  const document = JSON.parse(bytes)
  assert.deepEqual(document.targets, await read(targets))
  assert.equal(document.proposal, sha(JSON.stringify(proposal.review)))
  assert.deepEqual(document.previous, prior ? { sha256: previous[1], signer: previous[3] } : null)
  return { review, digest: result.sha256, revision }
}

async function signCheckpoint(path, bytes, revision) {
  assert.equal(bytes.at(-1), 10)
  assert.doesNotMatch(bytes.toString(), /\.secret|secretFiles|TOKEN|credentialFile|PRIVATE KEY/)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pem = file('examiner-' + revision + '.pub')
  const signature = file('checkpoint-' + revision + '.sig')
  const fingerprint = sha(publicKey.export({ type: 'spki', format: 'der' }))
  const create = { flag: 'wx', mode: 0o600 }
  await writeFile(pem, publicKey.export({ type: 'spki', format: 'pem' }), create)
  await writeFile(signature, sign(null, bytes, privateKey), create)
  return { proof: [path, sha(bytes), pem, fingerprint, signature], privateKey }
}

// Alter only stopped, disposable storage. Restore its exact bytes before the
// positive capture so a refusal cannot mask a broken installation.
async function changedStore(rejected, args) {
  const config = local('hub.json')
  const original = await readFile(config)
  const changed = JSON.parse(original)
  const route = 'projects/billing/desk.queue.created->projects/billing/desk.channel.post'
  assert.equal(changed.projects.portfolio.routes[route], 'review')
  changed.projects.portfolio.routes[route] = 'automatic'
  phase = 'changed Billing route'
  try {
    await write(config, changed)
    await audit('capture-stage', args, true)
  } finally {
    await writeFile(config, original)
  }
  phase = 'missing old Billing decision'
  const events = local('control/project-portfolio/events.sqlite')
  const bytes = await readFile(events)
  try {
    const db = new DatabaseSync(events)
    try {
      assert.equal(db.prepare('DELETE FROM delivery_checks WHERE id=?').run(rejected).changes, 1)
      assert.equal(
        db.prepare("DELETE FROM jobs WHERE id=? AND status='rejected'").run(rejected).changes,
        1,
      )
    } finally {
      db.close()
    }
    await audit('capture-stage', args, true)
  } finally {
    await writeFile(events, bytes)
  }
}

function expectedRecords(rejected, pending) {
  const record = (team) => ({
    commit: team.commit,
    review: team.ticket,
    reviewState: 'done',
    number: 1,
    notify: team.notice ?? pending,
    notifyState: team.event ? 'done' : 'waiting',
    ...(team.event && { reference: team.event.event_id }),
  })
  return [
    {
      id: 'billing',
      records: [{ commit: 'a'.repeat(40), review: rejected, reviewState: 'rejected' }, record(billing)],
    },
    ...(stock.ticket ? [{ id: 'stock', records: [record(stock)] }] : []),
  ]
}

async function policyCheck(proof, prior, verifyArgs, summary) {
  const signers = prior ? [prior.proof[3], proof[3]] : [proof[3]]
  const current = file('witness-policy-' + summary.revision + '.json')
  phase = 'review signed checkpoints against a pinned witness policy'
  const permitted = await witnessSettings(current, signers)
  assert.deepEqual(await audit('verify-stage', verifyArgs, false, permitted), summary)
  const expected = prior
    ? teams.flatMap(({ id }) => [id + ':issue', id + ':notice', id + ':repo'])
    : ['billing:issue', 'billing:repo']
  assert.deepEqual(reads.splice(0).sort(), expected)
  for (const [i, signer] of signers.entries()) {
    phase = 'refuse a revoked signer before reading from services'
    const denied = await witnessSettings(
      file('withdrawn-' + summary.revision + '-' + i + '.json'),
      signers.filter((s) => s !== signer),
      [signer],
    )
    await audit('verify-stage', verifyArgs, true, denied)
    assert.deepEqual(reads, [])
  }
  phase = 'refuse a modified policy using a stale digest'
  await writeFile(current, Buffer.concat([await readFile(current), Buffer.from(' ')]))
  await audit('verify-stage', verifyArgs, true, permitted)
  assert.deepEqual(reads, [])
}

async function checkpoint({ review, digest, revision }, whileStopped, rejected, pending, prior) {
  const previous = prior?.proof ?? []
  const path = file('checkpoint-' + revision + '.json')
  const args = [install, review, digest, path, ...previous]
  const summary = {
    revision,
    teams: revision,
    pairs: prior ? 2 : 0,
    waiting: prior ? 0 : 1,
    rejected: 1,
  }
  phase = 'refuse live capture ' + revision
  await audit('capture-stage', args, true)
  const { proof, privateKey } = await whileStopped(async () => {
    if (prior) await changedStore(rejected, args)
    phase = 'stopped capture ' + revision
    await audit('capture-stage', [install, review, '0'.repeat(64), path, ...previous], true)
    const report = await audit('capture-stage', args)
    const bytes = await readFile(path)
    assert.deepEqual(report, { ...summary, sha256: sha(bytes) })
    const document = JSON.parse(bytes)
    assert.equal(document.reviewSha256, digest)
    assert.deepEqual(document.review, await read(review))
    assert.deepEqual(document.deliveries, expectedRecords(rejected, pending))
    return signCheckpoint(path, bytes, revision)
  })
  phase = 'refuse stale review ' + revision
  const verifyArgs = [...proof, access, digest, ...previous]
  await audit('verify-stage', [...proof, access, prior?.digest ?? proof[1], ...previous], true)
  if (prior) {
    phase = 'refuse substituted prior examiner'
    assert.notEqual(proof[3], previous[3])
    // The replacement signature is valid for exactly the same bytes. It is
    // nevertheless outside the continuity approved by the second reviewer.
    const replacement = file('replacement.sig')
    await writeFile(replacement, sign(null, await readFile(previous[0]), privateKey), { flag: 'wx' })
    const substitute = [previous[0], previous[1], proof[2], proof[3], replacement]
    await audit('verify-stage', [...proof, access, digest, ...substitute], true)
    await audit('verify-stage', [...proof, access, digest], true)
    phase = 'refuse signed omission of first rejection'
    const incomplete = await read(path)
    assert.equal(incomplete.deliveries[0].records.shift().review, rejected)
    const shortened = file('incomplete.json')
    const signature = file('incomplete.sig')
    await write(shortened, incomplete)
    const bytes = await readFile(shortened)
    await writeFile(signature, sign(null, bytes, privateKey), { flag: 'wx' })
    await audit(
      'verify-stage',
      [shortened, sha(bytes), proof[2], proof[3], signature, access, digest, ...previous],
      true,
    )
  }
  assert.deepEqual(reads, [])
  if (policyTest) await policyCheck(proof, prior, verifyArgs, summary)
  phase = 'independent service readback ' + revision
  assert.deepEqual(await audit('verify-stage', verifyArgs), summary)
  const expected = prior
    ? teams.flatMap(({ id }) => [id + ':issue', id + ':notice', id + ':repo'])
    : ['billing:issue', 'billing:repo']
  assert.deepEqual(reads.splice(0).sort(), expected)
  if (prior) {
    phase = 'refuse altered Matrix sender'
    const sender = stock.event.sender
    try {
      stock.event.sender = billing.event.sender
      await audit('verify-stage', verifyArgs, true)
      assert(reads.includes('stock:notice'))
    } finally {
      stock.event.sender = sender
    }
  }
  return { proof, summary, digest }
}

async function rollout({ api, whileStopped }, approved) {
  const planner = api('planner', 'portfolio')
  const owner = api('operator', 'portfolio')
  const agent = api('agent', 'portfolio')
  const { root, dualControl } = await planner('workspace')
  assert(dualControl)
  assert.deepEqual(root, await read(local('company.json')))
  async function deploy(revision, root, prior) {
    phase = 'proposal ' + revision
    const active = approved.slice(0, revision)
    const version = revision === 1 ? '0.9.0' : '1.0.0'
    assert.equal(root.nodes.projects.use, 'forge/live-portfolio@' + version)
    const plan = await planner('plan', { root, propose: true })
    const [proposal] = await owner('proposals')
    assert.equal(proposal.revision, revision - 1)
    assert.equal(proposal.review, plan.review)
    assert.deepEqual(proposal.root, root)
    assert.deepEqual(proposal.changes, plan.changes)
    assert.equal(proposal.changes.length, 4 * revision)
    assert.equal(proposal.deliveryImpact, undefined)
    for (const { id, gitea, matrix } of active) {
      for (const path of ['repo', 'check', 'desk/tracker', 'desk/team']) {
        const change = plan.changes.find((item) => item.id === 'projects/' + id + '/' + path)
        assert.equal(change.destination, path === 'desk/team' ? matrix.url : gitea.url)
        assert.equal(change.operation, revision === 2 && id === 'billing' ? 'check' : 'create')
      }
    }
    const review = await planStage(proposal, revision, prior)
    phase = 'apply ' + revision
    await assert.rejects(planner('apply', { review: plan.review }), /403/)
    const result = await owner('apply', { review: plan.review })
    assert.equal(result.resources.length, 4 * revision)
    for (const team of teams.slice(0, revision)) {
      const { id, commit, project, status: state } = team
      assert.deepEqual(result.outputs[id], {
        project,
        commit,
        state,
        ...approved.find((t) => t.id === id).commitStatus,
      })
    }
    return review
  }
  async function waiting(team, name) {
    phase = team.id + ' ' + name
    const pending = (await owner('deliveries')).filter((j) => j.status === 'waiting')
    assert.equal(pending.length, 1)
    const [job] = pending
    const prefix = 'projects/' + team.id
    const ticket = name === 'review'
    assert.match(job.id, /^[a-f0-9]{64}$/)
    assert.equal(job.name, prefix + '/' + name)
    assert.equal(job.target, prefix + (ticket ? '/desk.queue.open' : '/desk.channel.post'))
    assert.equal(
      job.destination,
      approved.find((t) => t.id === team.id)[ticket ? 'gitea' : 'matrix'].url,
    )
    assert.equal(job.input.commit, team.commit)
    assert.equal(job.input.project, team.project)
    assert.equal(job.attempts, 0)
    assert.equal(job.obsolete, false)
    assert.deepEqual(await owner('dispatch', {}), [])
    return job.id
  }
  async function deliver(team, name) {
    const id = await waiting(team, name)
    const decision = { id, decision: 'approve' }
    await assert.rejects(agent('decide', decision), /403/)
    await owner('decide', decision)
    team[name === 'review' ? 'ticket' : 'notice'] = id
    assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'done' }])
    assert.deepEqual(await owner('dispatch', {}), [])
  }

  const first = await deploy(1, root)
  const rejected = await waiting(billing, 'review')
  await owner('decide', { id: rejected, decision: 'reject' })
  assert.deepEqual(await owner('dispatch', {}), [])
  assert.deepEqual(writes, [])
  assert.deepEqual(checks, new Set([billing.commit + ':success']))
  billing.commit = 'b'.repeat(40)
  await owner('reconcile', {})
  await deliver(billing, 'review')
  await owner('reconcile', {})
  const pending = await waiting(billing, 'notify')
  const retained = await owner('deliveries')
  assert.equal(retained.length, 3)
  const refused = retained.find((job) => job.id === rejected)
  assert.equal(refused.status, 'rejected')
  assert.equal(refused.attempts, 0)
  assert.equal(refused.input.commit, 'a'.repeat(40))
  assert.deepEqual(writes, ['billing:issue'])
  const prior = await checkpoint(first, whileStopped, rejected, pending)
  assert.deepEqual(await owner('deliveries'), retained)

  const second = await deploy(2, await read(local('next-company.json')), prior)
  await copyFile(local('next-company.json'), local('company.json'))
  assert.deepEqual(await owner('deliveries'), retained)
  assert.deepEqual(writes, ['billing:issue'])
  await deliver(billing, 'notify')
  assert.equal(billing.notice, pending)
  stock.status = 'success'
  await owner('reconcile', {})
  await deliver(stock, 'review')
  await owner('reconcile', {})
  await deliver(stock, 'notify')
  await owner('reconcile', {})
  const final = await owner('deliveries')
  assert.equal(final.length, 5)
  assert.deepEqual(
    final.find((job) => job.id === rejected),
    refused,
  )
  assert.equal(final.filter((j) => j.status === 'done' && j.attempts === 1).length, 4)
  assert.deepEqual(writes, ['billing:issue', 'billing:notice', 'stock:issue', 'stock:notice'])
  assert.deepEqual(
    checks,
    new Set([
      'a'.repeat(40) + ':success',
      billing.commit + ':success',
      stock.commit + ':pending',
      stock.commit + ':success',
    ]),
  )
  const latest = await checkpoint(second, whileStopped, rejected, pending, prior)
  assert.deepEqual(await owner('deliveries'), final)
  return latest
}

async function main() {
  assert.deepEqual(process.argv.slice(2), [
    ...(adopt ? ['--adopt'] : []),
    ...(policyTest ? ['--policy'] : []),
  ])
  const approved = await destinations()
  phase = adopt ? 'adopt both public releases' : 'setup both signed versions'
  // The original portable demo needs only the local issuer and the auditor.
  const setup = async (dir, config) => {
    if (!adopt) return stagedPortfolio(dir, config, ['billing'], 4344)
    const { adoptStages } = await import('./stage-handoff.mjs')
    const stack = await adoptStages(dir, config, approved, ['billing'])
    handoffSource = stack.handoffSource
    return stack
  }
  const stack = await launchOffice(install, settings, setup)
  try {
    assert.deepEqual(writes, [])
    assert.deepEqual(reads, [])
    assert.equal(checks.size, 0)
    await approveTargets(approved)
    return await rollout(stack, approved)
  } finally {
    await stack.close()
  }
}

try {
  const latest = await main()
  if (failure) throw failure
  assert.equal(refusals, 14)
  assert.equal(policyRefusals, policyTest ? 5 : 0)
  console.log(
    JSON.stringify({
      stages: 2,
      issues: 2,
      notices: 2,
      refused: refusals,
      ...(policyTest && { policyRefusals }),
      ...(adopt && { publicHandoff: true, handoffSource }),
      ...latest.summary,
    }),
  )
} catch (error) {
  const line = (failure || error).stack?.match(/staged-audit\.mjs:(\d+):/)?.[1]
  console.error('Staged audit failed at ' + phase + (line ? ' (line ' + line + ')' : ''))
  process.exitCode = 1
} finally {
  for (const server of servers) await new Promise((done) => server.close(done))
  assert.equal(dirname(base), temporary)
  assert(basename(base).startsWith('orgkit-staged-audit-'))
  await rm(base, { recursive: true, force: true, maxRetries: 3 })
}
