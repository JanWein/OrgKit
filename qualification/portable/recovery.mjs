// Run beside history.mjs against a trusted CLI runtime. Only loopback and disposable data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import {
  cli,
  env,
  operator,
  path,
  read,
  save,
  sha,
  receive,
  start,
  stop,
  call,
  planner,
  owner,
  python,
  project,
  verify,
  notifyTeam,
  open,
  runHistory,
} from './history.mjs'

const loopback = '127.0.0.1'
const endpoint = (port) => 'http://' + loopback + ':' + port + '/v1/execute'
const tokenEnv = 'ORGKIT_RECOVERY_WORKER'
const token = randomBytes(32).toString('hex')
const credentials = { [tokenEnv]: token }
let child, exited, port, workerPin

async function startWorker(storage) {
  const config = port ? 'restored-worker.json' : 'worker.json'
  await save(path(config), {
    apiVersion: 'orgkit/worker-v1',
    host: loopback,
    port: port ?? 0,
    storage,
    clients: { engineering: { tokenEnv, policy: 'worker-policy.json' } },
  })
  child = spawn(process.execPath, [cli, 'worker', config], {
    cwd: operator,
    env: { ...env, ...credentials },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  exited = once(child, 'exit')
  const [line] = await Promise.race([
    exited,
    once(child.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
  ])
  const ready = /^OrgKit worker listening on port (\d+)$/.exec(String(line).trim())
  assert.ok(ready)
  port ??= Number(ready[1])
  assert.equal(Number(ready[1]), port)
}

async function stopWorker() {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    assert.ok(child.kill('SIGKILL'))
    const [code, signal] = await exited
    assert.ok(signal === 'SIGKILL' || (process.platform === 'win32' && code !== 0))
  }
}

// Keep the Hub endpoint stable. Stop our actual worker only after the adapter
// has committed, returned and released its lock, before the Hub can read back.
const imports = [],
  readbacks = []
let interrupted = false
const relay = createServer(async (req, res) => {
  const reply = (status, data) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
  try {
    if (
      req.url !== '/v1/execute' ||
      req.method !== 'POST' ||
      req.headers.authorization !== 'Bearer ' + token
    )
      return reply(403, { error: 'Denied' })
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const message = JSON.parse(body)
    const { instance, request } = message
    assert.equal(message.workerPin, workerPin)
    assert.equal(message.provider, python)
    assert.equal(request.id, 'tracker')
    if (child.exitCode !== null || child.signalCode !== null) {
      // Never send a credential to a port while our worker is absent.
      assert.equal(request.op, 'snapshot')
      interrupted = true
      return reply(503, { error: 'Worker stopped after import' })
    }
    const response = await fetch(endpoint(port), {
      method: 'POST',
      headers: { authorization: req.headers.authorization, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    const result = await response.json()
    assert.equal(response.status, 200)
    assert.equal(result.ok, true)
    if (request.migration) {
      const { snapshot } = request.migration
      assert.equal(request.op, 'apply')
      assert.ok(instance && request.operationId)
      assert.deepEqual(
        snapshot.tickets.map((t) => [t.number, t.emitted]),
        [
          [1, true],
          [2, false],
        ],
      )
      assert.deepEqual(result.outputs, { queue: { opened: 2 }, history: { pending: 1 } })
      assert.deepEqual(result.events, [])
      imports.push({ instance, operation: request.operationId, digest: sha(JSON.stringify(snapshot)) })
      if (imports.length === 1) await stopWorker()
    }
    if (request.op === 'snapshot')
      readbacks.push({ instance, digest: sha(JSON.stringify(result.snapshot)) })
    return reply(200, result)
  } catch {
    return reply(502, { error: 'Trial relay failure' })
  }
})

async function configure() {
  const policy = await read(path('approved.json'))
  const grant = policy.providers[python]
  await save(path('worker-policy.json'), { sources: policy.sources, providers: { [python]: grant } })
  const pin = await receive('pin', python, '--policy', 'worker-policy.json')
  workerPin = pin.workerPin
  assert.match(workerPin, /^[a-f0-9]{64}$/)
  await startWorker('w')
  relay.listen(0, loopback)
  await once(relay, 'listening')
  const { file, inventory, inventoryRoot, ...remote } = grant
  assert.ok(file && inventory && inventoryRoot && remote.runner === 'python')
  policy.providers[python] = {
    ...remote,
    runner: 'remote',
    endpoint: endpoint(relay.address().port),
    workerPin,
    tokenEnv,
  }
  await save(path('remote.json'), policy)
  const hub = await read(path('hub.json'))
  hub.identities.planner.projects[project].permissions.push('history')
  hub.projects[project].policy = 'remote.json'
  await save(path('live.json'), hub)
  await save(path('restored.json'), { ...hub, storage: 'r/control' })
  await start('live.json', credentials)
}

async function backup(label, prefix, original, nodeDigest) {
  await stop()
  await stopWorker()
  const file = label + '.json'
  await save(
    path(file),
    prefix ? { control: 'r/control', worker: 'r/worker' } : { control: 'c', worker: 'w' },
  )
  const { sha256 } = await receive('backup', file, label)
  const manifest = await read(path(label + '/manifest.json'))
  assert.equal(sha(JSON.stringify(manifest)), sha256)
  assert.equal(new Map(manifest.stores.control).get(original), nodeDigest)
  const pythonFiles = manifest.stores.worker.filter(([key]) => key.endsWith('/tickets.sqlite'))
  assert.equal(pythonFiles.length, 1)
  const [[database, digest]] = pythonFiles
  return { sha256, database, digest }
}

async function recover({ root, original, nodeDigest, showRecovery }) {
  await stop()
  try {
    await configure()
    const first = await call('plan', { root, propose: true }, planner)
    assert.equal(first.dualControl, true)
    const transfers = first.changes.filter((c) => c.operation === 'transfer')
    assert.equal(transfers.length, 1)
    assert.equal(transfers[0].package, python)
    assert.equal(transfers[0].retained, true)
    const old = { review: first.review }
    const failed = await call('apply', old, owner, 400)
    assert.match(failed.error, /tracker snapshot: Service HTTP 503: Worker stopped after import/)
    assert.equal(interrupted, true)
    assert.equal(imports.length, 1)
    assert.equal(readbacks.length, 0)
    const paused = await call('history')
    assert.ok(paused.paused)
    assert.equal(paused.recovery.operation, 'apply')
    assert.equal(paused.recovery.revision, 1)
    assert.equal(paused.recovery.transfers, 1)
    assert.match(paused.recovery.id, /^[a-f0-9-]{36}$/)
    assert.equal(new Date(paused.recovery.at).toISOString(), paused.recovery.at)
    assert.equal((await call('deliveries')).length, 3)

    const snapshot = await backup('lost', false, original, nodeDigest)
    const restored = await receive('restore', 'lost', 'r', '--review', snapshot.sha256)
    assert.deepEqual(restored.restored.sort(), ['control', 'worker'])
    await startWorker('r/worker')
    await start('restored.json', credentials)
    const state = await call('history', {}, planner)
    assert.deepEqual(state, paused)
    assert.match((await call('apply', old, owner, 400)).error, /Unknown, expired or consumed review/)
    // Leave the restored project paused. Only the two Studio users can resume.
    if (showRecovery) return await showRecovery()
    const intent = await call('plan', { recovery: state.recovery.id, propose: true }, planner)
    assert.deepEqual(intent.recovery, state.recovery)
    assert.deepEqual(intent.originalTransfers, transfers)
    assert.equal(intent.resuming, true)
    assert.deepEqual(intent.root, root)
    assert.deepEqual(intent.inputs, {})
    assert.notEqual(intent.review, first.review)
    const approval = { review: intent.review }
    await call('apply', approval, planner, 403)
    assert.equal(imports.length, 1)
    const result = await call('apply', approval)
    assert.equal(result.revision, 2)
    assert.deepEqual(result.outputs.queue, { opened: 2 })
    assert.deepEqual(result.outputs.channel, { tickets: 2, messages: 1 })
    assert.doesNotMatch(JSON.stringify(result), /"(?:observed|delivery|emitted|snapshot)":/)
    assert.equal(imports.length, 2)
    assert.deepEqual(imports[0], imports[1])
    assert.deepEqual(readbacks, [{ instance: imports[0].instance, digest: imports[0].digest }])
    const finished = await call('history')
    assert.ok(!finished.paused && !Object.hasOwn(finished, 'recovery'))
    assert.deepEqual(
      finished.revisions.map((r) => r.n),
      [2, 1],
    )
    await verify(1)
    assert.equal((await call('deliveries')).length, 3)
    await notifyTeam()
    await open('C')
    await notifyTeam()
    assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
    assert.equal(imports.length, 2)
    const last = await backup('finished', true, original, nodeDigest)
    assert.equal(last.database, snapshot.database)
    assert.notEqual(last.digest, snapshot.digest)
    return {
      passed: true,
      workerInterrupted: true,
      restoredStores: 2,
      oldReviewRejected: true,
      sameOperation: true,
      verifiedReadback: true,
      retainedSource: true,
      tickets: 3,
      notices: 3,
      approvals: 6,
    }
  } finally {
    await stop()
    await stopWorker()
    if (relay.listening) {
      relay.closeAllConnections()
      await new Promise((resolve) => relay.close(resolve))
    }
  }
}

await runHistory(recover)
