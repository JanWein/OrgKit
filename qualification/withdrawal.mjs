// Cold recovery of a previously approved delivery with stale operator policies.
// Run standalone. Only child processes receive the temporary credentials and baseline.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { backup, inventory, restore } from '../core/artifacts.js'
import { request } from '../core/http.js'
import { parse, read, sha, write } from '../core/io.js'
import { publicFingerprint } from '../core/registry.js'
import { projects } from '../examples/projects/setup.mjs'

const cli = fileURLToPath(new URL('../bin/orgkit.js', import.meta.url))
const run = promisify(execFile)
const base = await mkdtemp(resolve(tmpdir(), 'orgkit-withdrawal-'))
const file = (name) => resolve(base, name)
const lab = file('fixture')
const original = file('active')
const restored = file('restored')
const baseline = file('operator/revocations.json')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: base,
  TMP: base,
  TMPDIR: base,
}
const tokens = {}
const services = new Set()
let stage = 'setup'

async function start(service, config, names) {
  const childEnv = { ...env, ORGKIT_REVOCATIONS: baseline }
  for (const name of names) childEnv[name] = tokens[name]
  const child = spawn(process.execPath, [cli, service, config], {
    windowsHide: true,
    cwd: base,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  services.add(child)
  child.once('close', () => services.delete(child))
  return new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error(service + ' timed out')), 30000)
    child.once('error', fail)
    child.once('close', () => {
      clearTimeout(timeout)
      fail(Error(service + ' stopped before readiness'))
    })
    let line = ''
    child.stdout.on('data', (data) => {
      line = (line + data).slice(-512)
      const match = /listening on port (\d+)\r?\n/.exec(line)
      if (match) {
        clearTimeout(timeout)
        ok('http://127.0.0.1:' + match[1])
      }
    })
  })
}
async function stop() {
  for (const child of [...services].reverse()) {
    const closed = once(child, 'close')
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    await closed
  }
}

// A trusted operator confirms the unsigned notice against the fixture's current key.
async function review(policy, release) {
  const path = file('operator/notice.json')
  const source = (await read(policy)).sources.forge
  const fingerprint = publicFingerprint(await readFile(source.publicKey))
  await write(path, { namespace: 'forge', fingerprint, revoked: [release] })
  const command = [cli, 'record-revocations', path, baseline, '--policy', policy]
  const invoke = async (...extra) => {
    const options = { windowsHide: true, cwd: base, env, timeout: 30000 }
    return parse((await run(process.execPath, [...command, ...extra], options)).stdout)
  }
  const preview = await invoke()
  assert.equal(preview.input, sha(await readFile(path)))
  assert.deepEqual(preview.additions, [release])
  assert.equal(preview.providerGrantsAdded, 0)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  return () => invoke('--review', preview.review)
}

async function provision() {
  const { variables } = await projects(lab)
  for (const key of variables) tokens[key] = randomBytes(32).toString('hex')
  const fixture = (name) => resolve(lab, name)
  const config = (name) => resolve(original, 'config', name)
  // Back up the actual active policies and service configuration. Keep trusted code,
  // credentials, public keys, local worker mirror and Git checkout outside the stores.
  const policy = await read(fixture('policy.json'))
  for (const s of Object.values(policy.sources)) s.publicKey = fixture(s.publicKey)
  const operator = config('policy.json')
  await write(operator, policy)
  const seed = await review(operator, sha('reserved synthetic release'))
  await seed()
  const registry = fixture('registry.json')
  await write(registry, { ...(await read(registry)), port: 0 })
  const url = await start('registry', registry, ['ORGKIT_READER'])
  for (const [ns, source] of Object.entries(policy.sources)) source.location = url + '/' + ns
  const local = await read(fixture('publisher/policy.json'))
  const trusted = (path) => resolve(lab, 'publisher', path)
  for (const source of Object.values(local.sources)) {
    source.publicKey = trusted(source.publicKey)
    source.location = trusted(source.location)
  }
  for (const grant of Object.values(local.providers)) {
    grant.file = trusted(grant.file)
    for (const name of Object.keys(grant.secretFiles || {}))
      grant.secretFiles[name] = trusted(grant.secretFiles[name])
  }
  await write(config('worker-policy.json'), local)
  const worker = await read(fixture('worker.json'))
  worker.clients.sales.policy = 'worker-policy.json'
  worker.storage = '../workloads'
  worker.port = 0
  await write(config('worker.json'), worker)
  const endpoint = await start('worker', config('worker.json'), ['ORGKIT_WORKER'])
  worker.port = Number(new URL(endpoint).port)
  await write(config('worker.json'), worker)
  for (const grant of Object.values(policy.providers)) grant.endpoint = endpoint + '/v1/execute'
  await write(operator, policy)
  const hub = await read(fixture('hub.json'))
  hub.port = 0
  hub.storage = '../control'
  for (const options of Object.values(hub.projects)) {
    options.root = fixture(options.root)
    assert.ok(!options.deliverySeconds && !options.reconcileSeconds)
  }
  await write(config('hub.json'), hub)
  await write(resolve(original, 'stores.json'), {
    control: 'control',
    workloads: 'workloads',
    config: 'config',
  })
}

async function connect(dir, restart = true) {
  const config = (name) => resolve(dir, 'config', name + '.json')
  if (restart) await start('worker', config('worker'), ['ORGKIT_WORKER'])
  const url = await start('hub', config('hub'), Object.keys(tokens))
  const api =
    (project, actor = 'OPERATOR') =>
    (op, data) =>
      request(url + '/v1/projects/' + project + '/' + op, tokens['ORGKIT_' + actor], data, 90000)
  const owner = api('project')
  const other = api('access-review')
  const recent = async () =>
    (await owner('invoke', { id: 'team', port: 'channel', action: 'recent', input: {} })).output
  const findings = async () =>
    (await other('invoke', { id: 'access', port: 'findings', action: 'list', input: {} })).output
  return { api, owner, other, recent, findings }
}

async function prepare() {
  const { api, owner, other, recent } = await connect(original, false)
  const deploy = async (id) => {
    const { root } = await api(id)('workspace')
    const { review } = await api(id, 'PLANNER')('plan', { root, propose: true })
    return api(id)('apply', { review, confirm: id })
  }
  const { outputs } = await deploy('project')
  await deploy('access-review')
  const [report] = await other('deliveries')
  assert.equal(report.target, 'vault.store.save')
  await other('decide', { id: report.id, decision: 'approve' })
  assert.deepEqual(await other('dispatch', {}), [{ id: report.id, status: 'done' }])
  const [ticket] = await owner('deliveries')
  assert.equal(ticket.input.commit, outputs.head.commit)
  await owner('decide', { id: ticket.id, decision: 'approve' })
  assert.deepEqual(await owner('dispatch', {}), [{ id: ticket.id, status: 'done' }])
  await owner('reconcile', {})
  const [notice] = await owner('deliveries')
  assert.equal(notice.target, 'team.channel.post')
  assert.equal(notice.input.number, 1)
  await owner('decide', { id: notice.id, decision: 'approve' })
  const jobs = await owner('deliveries')
  assert.equal(jobs.find((j) => j.id === notice.id).status, 'pending')
  assert.deepEqual(await recent(), [])
  const { lock } = await owner('workspace')
  const release = lock.selections['forge/channel-log@1.0.0'].sha256
  const issue = await owner('invoke', { id: 'tracker', port: 'queue', action: 'recent', input: {} })
  assert.deepEqual(issue.output, [{ ...outputs.head, number: 1 }])
  return { release, jobs }
}

// Exercise the Worker's own checks independently of a denial at the Hub.
async function workerHealth(dir) {
  const { resources } = await read(resolve(dir, 'control/project-project/state.json'))
  const item = resources.find((r) => r.id === 'team')
  const grant = (await read(resolve(dir, 'config/policy.json'))).providers[item.provider]
  return request(grant.endpoint, tokens.ORGKIT_WORKER, {
    request: {
      apiVersion: 'orgkit/provider-v1',
      op: 'status',
      id: item.id,
      package: item.package,
      version: item.version,
    },
    provider: item.provider,
    instance: item.remote.instance,
    packageDigest: item.packageDigest,
    sha256: grant.sha256,
    workerPin: grant.workerPin,
  })
}

const denied = /Revoked release forge\/channel-log/
async function verify(service, jobs) {
  const { owner, other, findings } = service
  const phase = stage
  stage = phase + ' dispatch'
  await assert.rejects(owner('dispatch', {}), denied)
  assert.deepEqual(await owner('deliveries'), jobs)
  stage = phase + ' health'
  const rows = await owner('status')
  const affected = rows.find((row) => row.id === 'team')
  assert.equal(affected.healthy, false)
  assert.match(affected.error, /Revoked component release/)
  assert.equal(rows.filter((row) => row.healthy).length, 2)
  stage = phase + ' independent project'
  assert.equal((await other('status')).filter((row) => row.healthy).length, 4)
  assert.deepEqual(await findings(), ['support-02'])
  stage = phase
}

async function trial() {
  await provision()
  stage = 'deploy and approve'
  const { release, jobs } = await prepare()
  await stop()
  stage = 'checkpoint'
  const checkpoint = file('checkpoint')
  const { sha256 } = await backup(resolve(original, 'stores.json'), checkpoint)
  const config = (dir) => inventory(resolve(dir, 'config'))
  const saved = await config(original)
  const evidence = async (dir) =>
    (await inventory(resolve(dir, 'workloads'))).filter(
      ([name]) => name.endsWith('/project.sqlite') || name.includes('/reports/'),
    )
  const before = await evidence(original)
  assert.equal(before.filter(([name]) => name.endsWith('/project.sqlite')).length, 3)
  assert.equal(before.filter(([name]) => name.endsWith('.md')).length, 1)

  // Both starts below leave the network registry down. Only the Hub's verified
  // cache and the Worker's previously installed local mirror are available.
  stage = 'offline before withdrawal'
  const active = await connect(original)
  const seed = sha(await readFile(baseline))
  const activate = await review(resolve(original, 'config/policy.json'), release)
  assert.equal(sha(await readFile(baseline)), seed)
  assert.equal((await workerHealth(original)).healthy, true)
  assert.deepEqual(await active.recent(), [])
  stage = 'live withdrawal'
  await activate()
  const acknowledged = performance.now()
  await assert.rejects(active.recent(), denied)
  const firstDenialMs = Math.ceil(performance.now() - acknowledged)
  await assert.rejects(workerHealth(original), /Revoked component release/)
  assert.notEqual(sha(await readFile(baseline)), seed)
  await verify(active, jobs)
  await stop()
  assert.deepEqual(await evidence(original), before)
  assert.deepEqual(await config(original), saved)

  stage = 'offline restore'
  await restore(checkpoint, restored, sha256)
  assert.deepEqual(await config(restored), saved)
  stage = 'restart'
  const cold = await connect(restored)
  stage = 'restored action'
  await assert.rejects(cold.recent(), denied)
  await assert.rejects(workerHealth(restored), /Revoked component release/)
  await verify(cold, jobs)
  stage = 'missing baseline'
  await rename(baseline, baseline + '.held')
  try {
    await assert.rejects(cold.findings(), /Missing revocation baseline/)
  } finally {
    await rename(baseline + '.held', baseline)
  }
  assert.deepEqual(await cold.findings(), ['support-02'])
  await stop()
  assert.deepEqual(await evidence(restored), before)
  assert.deepEqual(await config(restored), saved)
  return {
    controlled: true,
    firstDenialMs,
    registryOffline: true,
    stalePoliciesRestored: true,
    restoredDispatchDenied: true,
    workerDenied: true,
    retainedTickets: 1,
    retainedReports: 1,
    noticesSent: 0,
    unaffectedProjectHealthy: true,
    missingBaselineDenied: true,
  }
}

try {
  console.log(JSON.stringify(await trial()))
} catch (error) {
  const line = error.stack?.match(/withdrawal\.mjs:(\d+)/)?.[1]
  console.error('Withdrawal exercise failed at ' + stage + ' (line ' + line + ')')
  process.exitCode = 1
} finally {
  await stop()
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
