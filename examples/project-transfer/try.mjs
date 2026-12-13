// SPDX-License-Identifier: MIT
// A recipient uses only Node built-ins, the CLI and the Hub HTTP API.
// Use a trusted runtime. The sample hash and public keys travel together for this exercise.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string' }, check: { type: 'boolean' } },
})
assert(positionals.length <= 1, 'Use try.mjs [runtime] [--check] [--port 4410]')
const port = Number(values.port ?? (values.check ? 0 : 4410))
assert(Number.isInteger(port) && port >= 0 && port <= 65535)
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('../..', import.meta.url)))
const sample = (name) => fileURLToPath(new URL('sample/' + name, import.meta.url))
const cli = resolve(runtime, 'bin/orgkit.js')
if (!values.check) await access(resolve(runtime, 'dist/index.html'))
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const save = (path, data) =>
  writeFile(path, typeof data === 'string' ? data : JSON.stringify(data), { flag: 'wx', mode: 0o600 })
const base = await mkdtemp(resolve(tmpdir(), 'orgkit-transfer-'))
const file = (name) => resolve(base, name)
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  GIT_CONFIG_NOSYSTEM: '1',
  TMPDIR: base,
  TEMP: base,
  TMP: base,
}
const options = { cwd: base, env, windowsHide: true, encoding: 'utf8', timeout: 60000 }
const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], options))

async function receive() {
  const sha = (await readFile(sample('SHA256.txt'), 'utf8')).trim()
  const trust = ['--policy', sample('trust.json'), '--sha256', sha]
  const args = ['unpack-blueprint', sample('review.json'), 'out', ...trust]
  const preview = run(...args)
  assert.equal(preview.root, 'lab/review@1.0.0')
  assert.deepEqual(preview.adapters, ['forge/project-adapter@1.0.0', 'lab/check-adapter@1.0.0'])
  assert.equal(preview.providerGrantsAdded, 0)
  let { output } = run(...args, '--review', preview.review)
  assert.deepEqual((await read(output)).providers, {})

  // Each reviewed grant applies to one exact component release. Only the two
  // bundled native programs, without extra files, are eligible for this demo.
  for (const [name, action, write] of [
    ['forge/git', 'revision#current'],
    ['forge/tickets', 'queue#recent', 'queue#open'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
    ['lab/local-check', 'commit-status#current'],
  ]) {
    const lab = name === 'lab/local-check'
    const source = lab ? 'project-lab/adapter.mjs' : 'projects/provider.mjs'
    const stage = file('stage-' + name.split('/')[1])
    const adapter = preview.adapters[lab ? 1 : 0]
    const install = ['install', name + '@1.0.0', adapter, stage, '--policy', output]
    const plan = run(...install)
    assert.equal(plan.provider, name)
    assert.equal(plan.runner, 'node')
    assert.equal(plan.files.length, 1)
    assert.equal(plan.files[0][0], 'adapter.mjs')
    const trusted = await readFile(resolve(runtime, 'examples', source))
    const bytes = await readFile(resolve(stage, 'code/adapter.mjs'))
    assert(trusted.equals(bytes), 'Adapter differs from ' + source)
    output = run(...install, '--review', plan.review).output
    const policy = await read(output)
    const grant = policy.providers[name]
    grant.readOnly = ['forge/' + action]
    grant.actions = write ? [...grant.readOnly, 'forge/' + write] : grant.readOnly
    grant.durableApply = [name]
    if (lab) grant.secretFiles = { REPORT: file('report.path') }
    if (name === 'forge/git') grant.secretFiles = { REPOSITORY: file('repo.path') }
    output = file('out/approved-' + Object.keys(policy.providers).length + '.json')
    await save(output, policy)
  }
  return output
}

async function revision() {
  const repo = file('repo')
  const git = (...args) => execFileSync('git', args, options).trim()
  git('init', '--quiet', '--initial-branch=main', repo)
  const project = 'werkstatt'
  await save(resolve(repo, 'projekt.json'), { name: project, owner: 'Team', plan: ['Check delivery'] })
  git('-C', repo, 'add', '--', 'projekt.json')
  const author = ['-c', 'user.name=OrgKit Demo', '-c', 'user.email=test@example.org']
  git('-C', repo, ...author, 'commit', '-qm', 'Test plan')
  const commit = git('-C', repo, 'rev-parse', 'HEAD')
  // Only run the test from the trusted runtime. It reads JSON from this exact Git revision.
  execFileSync(process.execPath, ['--test', resolve(runtime, 'examples/project-lab/verify.mjs')], {
    ...options,
    cwd: repo,
    env: { ...env, SAMPLE_REVISION: commit },
  })
  const check = { project, commit, creator: 'local-ci', context: 'project/verify', state: 'success' }
  await save(file('report.json'), check)
  await save(file('report.path'), file('report.json'))
  await save(file('repo.path'), repo)
  return commit
}

async function configure(policy) {
  const root = await read(sample('company.json'))
  assert.deepEqual(root.nodes, { technik: { use: 'lab/review@1.0.0' } })
  const manual = { ...root, name: 'workspace/werkstatt', title: 'Eigene Ticketfreigabe' }
  await save(file('manual.json'), manual)
  const common = {
    policy,
    dualControl: true,
    trustedLocal: true,
    routes: {
      'technik/check.result.passed->technik/desk.queue.open': 'review',
      'technik/desk.queue.created->technik/desk.channel.post': 'review',
    },
  }
  function account(tokenEnv, permissions, actions = []) {
    const access = { permissions: ['catalog', 'plan', 'history', ...permissions], actions }
    if (values.check) access.permissions.push('destroy')
    return { tokenEnv, projects: { beispiel: access, werkstatt: access } }
  }
  const reads = ['head.current', 'result.current', 'queue.recent', 'channel.recent']
  const actions = [
    ...reads.map((op) => 'technik.' + op),
    'technik/desk.queue.open',
    'technik/desk.channel.post',
  ]
  const permissions = ['deploy', 'status', 'deliveries', 'reconcile', 'audit', 'events']
  await save(file('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port,
    storage: 'control',
    projects: {
      beispiel: { ...common, root: sample('company.json') },
      werkstatt: { ...common, root: 'manual.json' },
    },
    identities: {
      planner: account('PLANNER', []),
      operator: account('OPERATOR', permissions, actions),
    },
  })
}

const token = () => randomBytes(32).toString('base64url')
const planner = token(),
  operator = token()
async function exercise(url, project, commit) {
  async function call(route, data = {}, auth = operator, status = 200) {
    const response = await fetch(url + '/v1/projects/' + project + '/' + route, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    })
    const body = await response.json()
    assert.equal(response.status, status, route + ' ' + (body.error || 'failed'))
    return body
  }
  const action = async (port, action = 'recent') =>
    (await call('invoke', { id: 'technik', port, action, input: {} })).output
  const { root, packages } = await call('workspace', {}, planner)
  // The receiving organization explicitly adopts the signed blueprint's domain model.
  const item = packages.find(({ manifest }) => manifest.name === 'lab/review')
  root.metadata['orgkit.domains'] = item.manifest.metadata['orgkit.domains']
  const model = await call('model', { root }, planner)
  assert.equal(model.systems.length, 4)
  assert.equal(model.workflows.filter((w) => w.approval).length, 2)
  assert(JSON.stringify(model).includes('urn:example:roles:quality-lead'))
  const { review } = await call('plan', { root, propose: true }, planner)
  const { resources } = await call('apply', { review })
  assert.equal(resources.length, 4)
  const result = await action('result', 'current')
  assert.equal(result.commit, commit)
  assert.equal(result.state, 'success')
  const manual = project === 'werkstatt'
  const waiting = async () => (await call('deliverypage', { status: 'waiting' })).items
  for (const [rule, port] of Object.entries({ review: 'queue', notify: 'channel' })) {
    const jobs = await waiting()
    assert.equal(jobs.length, 1)
    const [{ id, name, input }] = jobs
    assert.equal(name, 'technik/' + rule)
    assert.equal(input.commit, commit)
    assert.deepEqual(await action(port), [])
    const decision = { id, decision: 'approve' }
    await call('decide', decision, planner, 403)
    assert.deepEqual(await call('dispatch'), [])
    if (manual) break
    await call('decide', decision)
    assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
    await call('reconcile')
  }
  const tickets = await action('queue')
  const messages = await action('channel')
  assert.equal(tickets.length, manual ? 0 : 1)
  assert.equal(messages.length, tickets.length)
  if (!manual) {
    assert.equal(tickets[0].commit, commit)
    assert(messages[0].text.includes(commit))
  }
  const pending = (await waiting()).length
  assert.equal(pending, manual ? 1 : 0)
  if (values.check) {
    const plan = await call('plan', { destroy: true, propose: true }, planner)
    const { removed } = await call('apply', { review: plan.review, confirm: project })
    assert.equal(removed.length, 4)
  }
  return { tickets: tickets.length, notices: messages.length, waiting: pending }
}

let hub, exited
const stop = new Promise((done) => {
  process.once('SIGINT', done)
  process.once('SIGTERM', done)
})
try {
  const policy = await receive()
  const commit = await revision()
  await configure(policy)
  hub = spawn(process.execPath, [cli, 'hub', 'hub.json'], {
    cwd: base,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...env, PLANNER: planner, OPERATOR: operator },
  })
  exited = once(hub, 'exit')
  const [line] = await Promise.race([
    exited,
    once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
  ])
  const ready = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
  assert(ready, 'Could not start the local Hub')
  const url = 'http://127.0.0.1:' + ready[1]
  const example = await exercise(url, 'beispiel', commit)
  const manual = await exercise(url, 'werkstatt', commit)
  console.log(JSON.stringify({ components: 4, check: 'success', example, manual }))
  if (!values.check) {
    const card = file('Zugang.txt')
    await save(
      card,
      [url, 'Operator', operator, '', 'Planner', planner, '', 'Geprüfter Git-Commit', commit].join('\n'),
    )
    console.log(url + '\n' + card + '\nCtrl+C to discard this local demo.')
    await Promise.race([stop, exited])
  }
} finally {
  if (hub?.pid) {
    hub.kill()
    await exited
  }
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
