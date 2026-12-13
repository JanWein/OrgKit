// SPDX-License-Identifier: MIT
// Run with node restart.mjs. All operations use a fresh, disposable installation.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { runtime } from './runtime.mjs'

const cli = fileURLToPath(new URL('./portfolio.mjs', import.meta.url))
const teams = ['web', 'mobile', 'support']
const path = (team) => 'produkte/' + team
const limit = (ms) => delay(ms, null, { ref: false })
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const clean = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
let phase = 'starting without arguments'

async function access(stream) {
  let url
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    if (line.startsWith('OrgKit Studio ')) url = line.slice('OrgKit Studio '.length).trim()
    if (!line.startsWith('Private login file ')) continue
    assert(/^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url))
    const file = line.slice('Private login file '.length).trim()
    const lines = (await readFile(file, 'utf8'))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const [address, first, planner, second, operator] = lines
    assert(address === url && first === 'Planner' && second === 'Operator')
    assert(planner && operator && planner !== operator)
    return { url, planner, operator }
  }
}

async function withStudio(start, run) {
  const proc = start('start', '--stdio-lifetime')
  const closed = once(proc, 'close')
  proc.stdin.on('error', () => {}) // The exit code catches an early shutdown.
  try {
    const card = await Promise.race([access(proc.stdout), limit(75_000)])
    assert(card)
    proc.stdout.resume()
    const { planner, operator, url } = card
    async function call(route, data = {}, token = operator, expected = 200) {
      const response = await fetch(new URL('/v1/projects/betrieb/' + route, url), {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(data),
        redirect: 'error',
        signal: AbortSignal.timeout(120_000),
      })
      const body = await response.json()
      assert.equal(response.status, expected)
      return body
    }
    const action = async (team, port, action = 'recent') =>
      (await call('invoke', { id: path(team), port, action, input: {} })).output
    const deliveries = async () => {
      const { items, next } = await call('deliverypage')
      assert.equal(next, null)
      assert(items.every((job) => !job.obsolete))
      return items
    }
    return await run({ call, action, deliveries, planner, operator })
  } finally {
    proc.stdin.end()
    const result = await Promise.race([closed, limit(30_000)])
    if (!result) {
      proc.kill()
      await closed
    }
    assert.equal(result?.[0], 0)
  }
}

async function healthy(call) {
  const status = await call('status')
  assert.equal(status.length, 12)
  assert(status.every((r) => r.healthy && r.phase === 'ready'))
  for (const team of teams) {
    const ids = status.filter((r) => r.id.startsWith(path(team) + '/')).map((r) => r.id)
    assert.equal(ids.length, 4)
    assert(ids.includes(path(team) + '/repo'))
  }
}

async function records(action, ticket, notice) {
  for (const team of teams) {
    const web = team === 'web'
    assert.deepEqual(await action(team, 'queue'), web && ticket ? [ticket] : [])
    assert.deepEqual(await action(team, 'channel'), web && notice ? [notice] : [])
  }
}

async function firstRun({ call, action, deliveries, planner, operator }) {
  phase = 'checking the deployed resources and three independent Git revisions'
  assert.equal((await call('workspace', {}, planner)).dualControl, true)
  await healthy(call)
  const initial = await deliveries()
  assert.equal(initial.length, 3)
  const reviews = {}
  for (const team of teams) {
    const head = await action(team, 'head', 'current')
    const result = await action(team, 'result', 'current')
    assert.equal(head.project, team)
    assert.match(head.commit, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
    assert.equal(result.project, head.project)
    assert.equal(result.commit, head.commit)
    assert.equal(result.state, 'success')
    const review = initial.find((job) => job.name === path(team) + '/review')
    assert.equal(review.status, 'waiting')
    assert.equal(review.target, path(team) + '/desk.queue.open')
    assert.deepEqual(review.input, head)
    reviews[team] = review
  }
  assert.equal(new Set(initial.map((job) => job.input.commit)).size, teams.length)
  assert.deepEqual(await call('dispatch'), [])
  await records(action)

  phase = 'opening the Web ticket and rejecting the Mobile request'
  const web = { id: reviews.web.id, decision: 'approve' }
  await call('decide', web, planner, 403)
  await call('decide', { id: reviews.mobile.id, decision: 'reject' })
  await call('decide', web)
  assert.deepEqual(await call('dispatch'), [{ id: web.id, status: 'done' }])
  await call('reconcile')
  const jobs = await deliveries()
  assert.equal(jobs.length, 4)
  assert.equal(jobs.find((j) => j.id === web.id).status, 'done')
  assert.equal(jobs.find((j) => j.id === reviews.mobile.id).status, 'rejected')
  assert.deepEqual(
    jobs.find((j) => j.id === reviews.support.id),
    reviews.support,
  )
  const notify = jobs.find((j) => j.name === path('web') + '/notify')
  assert.equal(notify.status, 'waiting')
  assert.equal(notify.target, path('web') + '/desk.channel.post')
  const ticket = { ...reviews.web.input, number: 1 }
  const { text, ...details } = notify.input
  assert.deepEqual(details, ticket)
  assert(text.includes(ticket.commit))
  assert.deepEqual(await call('dispatch'), [])
  await records(action, ticket)
  phase = 'stopping the first Hub'
  return { planner, operator, jobs, notify, ticket }
}

async function afterRestart({ call, action, deliveries, planner, operator }, prior) {
  phase = 'checking expired logins and restored deliveries'
  await call('workspace', {}, prior.planner, 401)
  await call('status', {}, prior.operator, 401)
  await healthy(call)
  assert.deepEqual(await deliveries(), prior.jobs)
  assert.deepEqual(await call('dispatch'), [])
  await records(action, prior.ticket)

  phase = 'approving the Web notice and checking for duplicate effects'
  const { id, input } = prior.notify
  await call('decide', { id, decision: 'approve' })
  assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
  await call('reconcile')
  assert.deepEqual(await call('dispatch'), [])
  const jobs = await deliveries()
  assert.equal(jobs.length, 4)
  assert.equal(jobs.find((job) => job.id === id).status, 'done')
  const other = (job) => job.id !== id
  assert.deepEqual(jobs.filter(other), prior.jobs.filter(other))
  await records(action, prior.ticket, { text: input.text, reference: 'local-' + id })
  phase = 'stopping the second Hub'
  return [planner, operator]
}

function command(script, cwd, env) {
  return (...args) =>
    JSON.parse(
      execFileSync(process.execPath, [script, ...args], {
        cwd,
        env,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 120_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    )
}

async function share(run, issuer, folder) {
  phase = 'reviewing the public export'
  const exportFiles = (...args) => run('share', issuer, folder, ...args)
  const plan = exportFiles()
  assert.equal(plan.root, 'werkstatt/betrieb@1.0.0')
  assert.match(plan.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(
    plan.teams,
    teams.map((id) => ({ id, project: id })),
  )
  assert.equal(plan.adapters, 0)
  assert.equal(plan.releases, 12)
  assert.equal(plan.exported, false)
  await assert.rejects(readdir(folder), { code: 'ENOENT' })
  const wrong = (plan.review[0] === '0' ? '1' : '0') + plan.review.slice(1)
  assert.throws(
    () => exportFiles('--review', wrong),
    (error) => error.status === 1 && /review/i.test(error.stderr),
  )
  await assert.rejects(readdir(folder), { code: 'ENOENT' })
  const result = exportFiles('--review', plan.review)
  assert.deepEqual(result, { ...plan, exported: true })
  return plan
}

async function inspect(folder, plan, privateValues) {
  phase = 'checking the file list, public keys and decoded manifests'
  const files = await readdir(folder, { withFileTypes: true })
  assert(files.every((file) => file.isFile()))
  const expected = [
    'blueprint.json',
    'keys.json',
    'trust.json',
    'SHA256.txt',
    'forge.pub',
    'werkstatt.pub',
  ]
  assert.deepEqual(files.map((file) => file.name).sort(), expected.sort())
  const content = {}
  for (const name of expected) content[name] = await readFile(join(folder, name), 'utf8')
  assert.equal(content['SHA256.txt'].trim(), plan.sha256)
  assert.equal(hash(content['blueprint.json']), plan.sha256)
  const keys = JSON.parse(content['keys.json'])
  const trust = JSON.parse(content['trust.json'])
  assert.deepEqual(keys, { forge: 'forge.pub', werkstatt: 'werkstatt.pub' })
  assert.deepEqual(trust.providers, {})
  assert.deepEqual(Object.keys(trust.sources).sort(), Object.keys(keys).sort())
  for (const [publisher, file] of Object.entries(keys)) {
    const key = createPublicKey(content[file])
    assert.equal(key.asymmetricKeyType, 'ed25519')
    assert.equal(key.export({ type: 'spki', format: 'pem' }), content[file])
    const fingerprint = hash(key.export({ type: 'spki', format: 'der' }))
    assert.equal(plan.fingerprints[publisher], fingerprint)
    assert.equal(trust.sources[publisher].publicKey, file)
    assert.equal(trust.sources[publisher].fingerprint, fingerprint)
    assert.equal(trust.sources[publisher].location, 'unavailable/' + publisher)
  }
  const archive = JSON.parse(content['blueprint.json'])
  assert.equal(archive.root, plan.root)
  assert.deepEqual(archive.adapters, [])
  assert.equal(archive.records.length, 12)
  const manifests = archive.records.map((r) => Buffer.from(r.bytes, 'base64').toString('utf8'))
  const kinds = manifests.map((text) => JSON.parse(text).kind)
  for (const kind of ['Blueprint', 'Capability', 'Component'])
    assert.equal(kinds.filter((value) => value === kind).length, 4)
  // The container encodes signed manifests as base64. Check both layers for
  // the actual session credentials, project paths, commit IDs and delivery IDs.
  const text = [...Object.values(content), ...manifests].join('\n')
  for (const value of privateValues) assert(!text.includes(value))
  assert(
    !/PRIVATE KEY|127\.0\.0\.1|\.sqlite|state\.json|connections|secretFiles|tokenEnv|workerPin/.test(
      text,
    ),
  )
}

async function receive(run, folder, plan) {
  phase = 'importing the signed design without the original installation'
  const args = [
    'unpack-blueprint',
    join(folder, 'blueprint.json'),
    'catalog',
    '--policy',
    join(folder, 'trust.json'),
    '--sha256',
    plan.sha256,
  ]
  const preview = run(...args)
  assert.equal(preview.root, plan.root)
  assert.deepEqual(preview.adapters, [])
  assert.equal(preview.providerGrantsAdded, 0)
  const { output: policy } = run(...args, '--review', preview.review)
  const grants = async () => JSON.parse(await readFile(policy, 'utf8')).providers
  assert.deepEqual(await grants(), {})

  phase = 'checking the recipient blueprint and its six approval rules'
  const { manifest } = run(
    'starter',
    'blueprint',
    'recipient/company',
    'draft',
    '--policy',
    policy,
    '--from',
    plan.root,
  )
  const design = run('design', manifest, '--policy', policy)
  assert.equal(design.scope, 'design')
  assert.equal(design.published, false)
  assert.equal(design.manifest.nodes.source.use, plan.root)
  assert.equal(design.resources.length, 12)
  assert.equal(design.workflows.length, 6)
  for (const team of teams) {
    const prefix = 'source/' + path(team) + '/'
    const check = design.resources.find((r) => r.id === prefix + 'check')
    assert.equal(check.bindings.head.id, prefix + 'repo')
    for (const [name, on, invoke] of [
      ['review', 'check.result.passed', 'desk.queue.open'],
      ['notify', 'desk.queue.created', 'desk.channel.post'],
    ]) {
      const rule = design.workflows.find((w) => w.name === prefix + name)
      assert.equal(rule.approval, true)
      assert.equal(rule.on, prefix + on)
      assert.equal(rule.invoke, prefix + invoke)
    }
  }
  assert.deepEqual(await grants(), {})
}

async function proof() {
  assert.equal(process.argv.length, 2)
  const temp = await mkdtemp(join(tmpdir(), 'OrgKit-Restart-'))
  const issuer = join(temp, 'betrieb')
  const folder = join(temp, 'exchange')
  const recipient = join(temp, 'recipient')
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: temp,
    USERPROFILE: temp,
    TMP: temp,
    TEMP: temp,
    TMPDIR: temp,
    GIT_CONFIG_NOSYSTEM: '1',
    ...(process.env.ORGKIT_RUNTIME && { ORGKIT_RUNTIME: runtime }),
    ...(process.env.ORGKIT_REVOCATIONS !== undefined && {
      ORGKIT_REVOCATIONS: process.env.ORGKIT_REVOCATIONS,
    }),
  }
  const start = (mode, ...options) =>
    spawn(process.execPath, [cli, mode, issuer, ...options], {
      cwd: temp,
      windowsHide: true,
      env,
      stdio: mode === 'demo' ? 'ignore' : ['pipe', 'pipe', 'ignore'],
      ...(mode === 'demo' && { timeout: 240_000 }),
    })
  try {
    phase = 'creating the temporary demo'
    console.log('Setting up three local test projects.')
    const [code] = await once(start('demo'), 'close')
    assert.equal(code, 0)
    phase = 'starting the first Hub'
    const prior = await withStudio(start, firstRun)
    phase = 'restarting the Hub with the same storage'
    console.log('Restarting the Hub and checking the saved decisions.')
    const tokens = await withStudio(start, (session) => afterRestart(session, prior))
    console.log('Exporting the design and testing it in a fresh recipient workspace.')
    const plan = await share(command(cli, temp, env), issuer, folder)
    phase = 'removing the original installation'
    await clean(issuer)
    await inspect(folder, plan, [
      basename(temp),
      prior.planner,
      prior.operator,
      ...tokens,
      prior.notify.input.text,
      ...prior.jobs.flatMap((job) => [job.id, job.event, job.input.commit]),
    ])
    await mkdir(recipient, { mode: 0o700 })
    await receive(command(join(runtime, 'bin/orgkit.js'), recipient, env), folder, plan)
    phase = 'removing the temporary workspaces'
  } finally {
    await clean(temp)
  }
}

try {
  await proof()
  console.log('Web has one ticket and one notice. Mobile remains rejected. Support is still waiting.')
  console.log('The recipient verified 12 components and six approval rules with no execution grants.')
} catch {
  // Never log child output, private login cards or API responses.
  console.error('The portfolio check failed while ' + phase + '.')
  process.exitCode = 1
}
