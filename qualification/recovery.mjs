// Cold recovery of real control and worker stores on an independent host.
// Only the synthetic fixture and its public verification material leave the job.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, cp, mkdir, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { initStack } from '../core/stack.js'
import { backup, restore, inventory } from '../core/artifacts.js'
import { read, write, sha } from '../core/io.js'
import { client } from '../core/client.js'

const [mode, folder, expected] = process.argv.slice(2)
assert(['local', 'checkpoint', 'recover'].includes(mode))
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-recovery-'))
const checkpoint = mode === 'local' ? resolve(temp, 'handoff') : resolve(folder)
const boot = mode === 'local' ? 'local' : sha(await readFile('/proc/sys/kernel/random/boot_id'))
const port = 47840
const out = async (key, value) => {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, key + '=' + value + '\n')
}
async function initialize(name) {
  const dir = resolve(temp, name)
  const { variables } = await initStack(dir, port)
  const config = await read(resolve(dir, 'hub.json'))
  const project = config.projects.sales
  project.dualControl = true
  delete project.deliverySeconds
  delete project.reconcileSeconds
  await write(resolve(dir, 'hub.json'), config)
  for (const name of variables) process.env[name] = randomBytes(32).toString('hex')
  return dir
}
async function start(dir) {
  const children = []
  async function stop(crash = false) {
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      const ended = once(child, 'exit')
      child.kill(crash ? 'SIGKILL' : 'SIGTERM')
      await ended
    }
  }
  try {
    for (const [name, names] of [
      ['registry', ['READER']],
      ['worker', ['WORKER']],
      ['hub', ['WORKER', 'READER', 'OPERATOR', 'PLANNER', 'AGENT']],
    ]) {
      const env = {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMPDIR: process.env.TMPDIR,
      }
      for (const field of names) env['ORGKIT_' + field] = process.env['ORGKIT_' + field]
      const child = spawn(
        process.execPath,
        [resolve('bin/orgkit.js'), name, resolve(dir, name + '.json')],
        { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true },
      )
      children.push(child)
      await new Promise((ok, fail) => {
        const timeout = setTimeout(() => fail(Error(name + ' startup timeout')), 30000)
        child.once('error', (e) => {
          clearTimeout(timeout)
          fail(e)
        })
        child.once('exit', () => {
          clearTimeout(timeout)
          fail(Error(name + ' stopped before readiness'))
        })
        child.stdout.on('data', (data) => {
          if (data.toString().includes('listening on port')) {
            clearTimeout(timeout)
            ok()
          }
        })
      })
    }
    const api = (role) => client('http://127.0.0.1:' + port, 'sales', 'ORGKIT_' + role)
    const owner = api('OPERATOR')
    const deploy = async (root) => {
      const ticket = await api('PLANNER')('plan', { root, propose: true })
      return owner('apply', { review: ticket.review })
    }
    return { owner, deploy, stop }
  } catch (e) {
    await stop(true)
    throw e
  }
}
async function withStore(dir, name, operation) {
  const paths = await inventory(resolve(dir, 'workloads'))
  const files = paths.filter(([path]) => path.endsWith('/' + name))
  assert.equal(files.length, 1)
  const db = new DatabaseSync(resolve(dir, 'workloads', files[0][0]))
  try {
    return operation(db)
  } finally {
    db.close()
  }
}
async function produce() {
  const dir = await initialize('source')
  const root = await read('examples/follow-up.json')
  const services = await start(dir)
  const { owner, deploy } = services
  let completed, pending, lastAudit
  try {
    await deploy(root)
    const [job] = await owner('deliveries')
    completed = job.id
    await owner('decide', { id: completed, decision: 'approve' })
    assert.equal((await owner('dispatch', {}))[0].status, 'done')
    await withStore(dir, 'crm.sqlite', (db) =>
      db.exec("UPDATE contacts SET name='Recovery fixture',stage='Lead' WHERE id='c01'"),
    )
    assert.equal((await deploy(root)).outputs.file.rows, 2)
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 2)
    pending = jobs.find((j) => j.status === 'waiting').id
    lastAudit = (await owner('audit')).items.at(-1).hash
  } finally {
    await services.stop()
  }
  // Public material is copied by allowlist. Worker credentials and signing
  // keys are regenerated at the destination and are never in the checkpoint.
  const pub = resolve(dir, 'public')
  await mkdir(pub)
  await cp(resolve(dir, 'publisher/registries'), resolve(pub, 'registries'), { recursive: true })
  for (const ns of ['north', 'atlas', 'relay'])
    await cp(resolve(dir, 'publisher/keys', ns + '.pub'), resolve(pub, ns + '.pub'))
  await write(resolve(pub, 'evidence.json'), { boot, completed, pending, lastAudit })
  const file = resolve(dir, 'stores.json')
  await write(file, { control: 'control', workloads: 'workloads', public: 'public' })
  const result = await backup(file, checkpoint)
  const paths = await inventory(checkpoint)
  assert(!paths.some(([name]) => /\.(key|pem|secret|env)$/.test(name)))
  const checkpointAt = Date.parse((await read(resolve(checkpoint, 'manifest.json'))).created)
  const live = await start(dir)
  try {
    // One known post-checkpoint update is intentionally lost, never claimed as recovered.
    await withStore(dir, 'crm.sqlite', (db) =>
      db.exec("UPDATE contacts SET name='After checkpoint' WHERE id='c01'"),
    )
    await live.owner('reconcile', {})
    assert.equal(
      (
        await live.owner('invoke', {
          id: 'sales',
          port: 'contacts',
          action: 'search',
          input: { query: 'After checkpoint' },
        })
      ).output.length,
      1,
    )
  } finally {
    await live.stop(true)
  }
  const outage = Date.now()
  console.log(
    JSON.stringify({
      checkpoint: result.sha256,
      recoveryPointAgeMs: outage - checkpointAt,
      postCheckpointUpdates: 1,
    }),
  )
  await out('digest', result.sha256)
  await out('outage', outage)
  return result.sha256
}
async function recover(trusted) {
  const started = Date.now()
  const dir = await initialize('destination')
  const store = resolve(dir, 'recovered')
  await restore(checkpoint, store, trusted)
  const {
    boot: prior,
    completed,
    pending,
    lastAudit,
  } = await read(resolve(store, 'public/evidence.json'))
  if (mode === 'recover') assert.notEqual(prior, boot, 'Recovery must use a different kernel boot')
  for (const ns of ['north', 'atlas', 'relay']) {
    await cp(resolve(store, 'public', ns + '.pub'), resolve(dir, 'publisher/keys', ns + '.pub'))
  }
  const registry = await read(resolve(dir, 'registry.json'))
  registry.storage = 'recovered/public/registries'
  await write(resolve(dir, 'registry.json'), registry)
  const policyFile = resolve(dir, 'publisher/policy.json')
  const policy = await read(policyFile)
  for (const [ns, source] of Object.entries(policy.sources))
    source.location = '../recovered/public/registries/' + ns
  await write(policyFile, policy)
  for (const [service, path] of [
    ['hub', 'control'],
    ['worker', 'workloads'],
  ]) {
    const file = resolve(dir, service + '.json')
    await write(file, { ...(await read(file)), storage: 'recovered/' + path })
  }
  const { owner, stop } = await start(dir)
  try {
    assert.equal((await owner('audit')).items.at(-1).hash, lastAudit)
    assert.equal((await owner('history')).revisions[0].n, 2)
    assert.equal((await owner('status')).filter((r) => r.healthy).length, 5)
    assert.deepEqual(
      (await owner('events')).items.map((e) => e.data.rows),
      [3, 2],
    )
    await owner('reconcile', {})
    const search = async (query) =>
      (await owner('invoke', { id: 'sales', port: 'contacts', action: 'search', input: { query } }))
        .output
    assert.deepEqual(
      (await search('Recovery fixture')).map((c) => c.id),
      ['c01'],
    )
    assert.equal((await search('After checkpoint')).length, 0)
    const tasks = () =>
      withStore(store, 'tasks.sqlite', (db) =>
        db
          .prepare('SELECT id FROM tasks ORDER BY id')
          .all()
          .map((row) => row.id),
      )
    assert.deepEqual(await tasks(), [completed])
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 2)
    assert.equal(jobs.find((j) => j.id === pending).status, 'waiting')
    assert.deepEqual(await owner('dispatch', {}), [])
    const healthy = Date.now()
    await owner('decide', { id: pending, decision: 'approve' })
    assert.equal((await owner('dispatch', {}))[0].status, 'done')
    await owner('reconcile', {})
    assert.deepEqual(await owner('dispatch', {}), [])
    assert.deepEqual(await tasks(), [pending, completed].sort())
    const report = {
      differentBoot: prior !== boot,
      restoreAndCheckMs: healthy - started,
      checkpointUpdatesLost: 0,
      postCheckpointUpdatesLost: 1,
      healthyResources: 5,
      distinctTasks: 2,
    }
    if (process.env.OUTAGE_AT) report.elapsedSinceOutageMs = healthy - Number(process.env.OUTAGE_AT)
    console.log(JSON.stringify(report))
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(
        process.env.GITHUB_STEP_SUMMARY,
        '## Cold recovery\n\n' +
          Object.entries(report)
            .map(([k, v]) => '- ' + k + ' = ' + v)
            .join('\n') +
          '\n',
      )
  } finally {
    await stop()
  }
}
try {
  if (mode === 'local') await recover(await produce())
  else if (mode === 'checkpoint') await produce()
  else await recover(expected)
} finally {
  await rm(temp, { recursive: true, force: true })
}
