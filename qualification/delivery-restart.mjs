// Real CLI process loss between adapter calls, after a committed HTTP 202.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { client } from '../core/client.js'
import { read, write } from '../core/io.js'
import { executionPin } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'

const base = await mkdtemp(resolve(tmpdir(), 'orgkit-restart-'))
const file = (name) => resolve(base, name)
const cli = fileURLToPath(new URL('../bin/orgkit.js', import.meta.url))
const loopback = 'http://127.0.0.1:'
const secret = () => randomBytes(32).toString('hex')
const token = secret()
const workerKey = secret()
const owner = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
process.env[owner] = secret()
const children = new Set()
let stage = 'setup'

async function start(service) {
  stage = 'start ' + service
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TMPDIR: base,
    TMP: base,
    TEMP: base,
    ORGKIT_RESTART_WORKER: workerKey,
  }
  if (service === 'hub') env[owner] = process.env[owner]
  const child = spawn(process.execPath, [cli, service, file(service + '.json')], {
    cwd: base,
    windowsHide: true,
    env,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  children.add(child)
  child.once('close', () => children.delete(child))
  return new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(new Error('Startup timeout')), 20000)
    let line = ''
    child.once('error', fail)
    child.once('close', () => {
      clearTimeout(timeout)
      fail(new Error('Service stopped'))
    })
    child.stdout.on('data', (data) => {
      line = (line + data).slice(-512)
      const match = /listening on port (\d+)\r?\n/.exec(line)
      if (match) {
        clearTimeout(timeout)
        ok(Number(match[1]))
      }
    })
  })
}

async function stop() {
  await Promise.all(
    [...children].map(async (child) => {
      const closed = once(child, 'close')
      if (child.exitCode === null && child.signalCode === null) assert.ok(child.kill('SIGKILL'))
      const [code, signal] = await closed
      assert.ok(signal === 'SIGKILL' || (process.platform === 'win32' && code !== 0))
    }),
  )
}

let active = 0
const calls = []
let id
let body = ''
const receiver = createServer(async (req, res) => {
  active++
  res.once('finish', () => active--)
  calls.push(req.method)
  if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
  if (req.method === 'POST' && req.url === '/tasks/' && req.headers['idempotency-key'] === id) {
    for await (const chunk of req) body += chunk
    return res.writeHead(202, { Location: '/tasks/operations/' + id, 'Retry-After': '1' }).end()
  }
  if (req.method !== 'GET' || req.url !== '/tasks/operations/' + id) return res.writeHead(400).end()
  res
    .writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ id, status: 'succeeded' }))
})

try {
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  const destination = loopback + receiver.address().port + '/tasks/'
  const { policy } = await demo(file('publisher'))
  const hubPolicy = await read(policy)
  const grant = {
    ...hubPolicy.providers['north/tasks'],
    destination,
    secretFiles: { TOKEN: 'task.secret' },
  }
  await writeFile(file('publisher/task.secret'), token, { mode: 0o600 })
  await write(file('publisher/worker-policy.json'), {
    sources: hubPolicy.sources,
    providers: { 'north/tasks': grant },
  })
  const worker = {
    apiVersion: 'orgkit/worker-v1',
    storage: 'workloads',
    clients: { sales: { tokenEnv: 'ORGKIT_RESTART_WORKER', policy: 'publisher/worker-policy.json' } },
  }
  await write(file('worker.json'), worker)
  const port = await start('worker')
  // Pin the OS-assigned endpoint before the project is deployed.
  await write(file('worker.json'), { ...worker, port })
  hubPolicy.providers['north/tasks'] = {
    runner: 'remote',
    endpoint: loopback + port + '/v1/execute',
    tokenEnv: 'ORGKIT_RESTART_WORKER',
    workerPin: executionPin(grant),
    destination,
    sha256: grant.sha256,
    packages: grant.packages,
    actions: grant.actions,
  }
  await write(policy, hubPolicy)
  const root = await read(resolve(examples, 'follow-up.json'))
  root.workflows.followup.attempts = 1
  await write(file('root.json'), root)
  const sales = {
    root: 'root.json',
    policy,
    trustedLocal: true,
    routes: { 'export.file.exported->inbox.queue.open': 'review' },
    // No reconcileSeconds or deliverySeconds. Every dispatch is explicit.
  }
  const access = {
    permissions: ['plan', 'deploy', 'audit', 'deliveries'],
    actions: ['inbox.queue.open'],
  }
  await write(file('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects: { sales },
    identities: { operator: { tokenEnv: owner, projects: { sales: access } } },
  })
  const connect = async () => client(loopback + (await start('hub')), 'sales', owner)
  const first = await connect()
  stage = 'deploy'
  await first('apply', { review: (await first('plan', { root })).review })
  const [job] = await first('deliveries')
  id = job.id
  assert.match(id, /^[a-f0-9]{64}$/)
  stage = 'accept'
  await first('decide', { id, decision: 'approve' })
  await first('dispatch', {})
  const [waiting] = await first('deliveries')
  assert.equal(waiting.id, id)
  assert.equal(waiting.status, 'checking')
  assert.equal(waiting.checks, 1)
  assert.equal(waiting.approver, 'operator')
  assert.ok(Number.isSafeInteger(waiting.due))
  assert.deepEqual(calls, ['POST'])
  assert.deepEqual(JSON.parse(body), job.input)
  assert.equal(active, 0)
  stage = 'interrupt'
  assert.equal(children.size, 2)
  await stop()
  assert.equal(children.size, 0)

  stage = 'offline checkpoint'
  const db = new DatabaseSync(file('control/project-sales/events.sqlite'), { readOnly: true })
  try {
    const row = db.prepare('SELECT status, due, approver FROM jobs WHERE id=?').get(id)
    assert.deepEqual({ ...row }, { status: 'checking', due: waiting.due, approver: 'operator' })
  } finally {
    db.close()
  }

  assert.equal(await start('worker'), port)
  const second = await connect()
  stage = 'resume'
  assert.deepEqual(await second('deliveries'), [waiting])
  await delay(Math.max(0, waiting.due - Date.now()) + 10)
  await second('dispatch', {})
  const [completed] = await second('deliveries')
  assert.equal(completed.id, id)
  assert.equal(completed.status, 'done')
  assert.equal(completed.approver, 'operator')
  assert.deepEqual(await second('dispatch', {}), [])
  assert.deepEqual(calls, ['POST', 'GET'])
  assert.equal(active, 0)
  stage = 'audit'
  const audit = (await second('audit')).items.filter((e) => e.target === id)
  const outcomes = (op) => audit.filter((e) => e.operation === op).map((e) => e.outcome)
  assert.deepEqual(outcomes('approveDelivery'), ['started', 'succeeded'])
  assert.deepEqual(outcomes('delivery'), ['checking', 'done'])
} catch {
  console.error('Delivery restart probe failed at ' + stage)
  process.exitCode = 1
} finally {
  await stop()
  delete process.env[owner]
  if (receiver.listening) await new Promise((done) => receiver.close(done))
  if ((await readdir(base, { recursive: true })).some((name) => name.endsWith('.lock'))) {
    console.error('Lock retained in isolated probe directory')
    process.exitCode = 1
  } else await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
if (!process.exitCode)
  console.log(
    JSON.stringify({
      interrupted: 'checking',
      servicesRestarted: 2,
      posts: 1,
      reads: 1,
      approvals: 1,
      status: 'done',
    }),
  )
