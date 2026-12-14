// Run beside history.mjs against a trusted CLI runtime. Only loopback and disposable data.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { rename } from 'node:fs/promises'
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
const digest = (value) => sha(JSON.stringify(value))
let child, exited, port, workerPin, route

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
const preflights = [],
  imports = [],
  readbacks = []
let denied = false,
  interrupted = false
let failBeforeTracker, failedApply, retriedApply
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
    if (['check-migration', 'snapshot'].includes(request.op) || request.migration) {
      assert.deepEqual(message.migrationRoute, route)
      assert.equal(request.migrationPin, digest(route))
      assert.equal(request.package + '@' + request.version, route.to)
      assert.equal(message.packageDigest, route.toSha256)
      assert.equal(message.contracts[route.contract], route.contractSha256)
      const { port, contract } = request.migration ?? request
      assert.equal(port, route.port)
      assert.equal(contract, route.contract)
      if (request.op === 'check-migration') {
        assert.deepEqual(Object.keys(request).sort(), [
          'apiVersion',
          'contract',
          'id',
          'migrationPin',
          'op',
          'package',
          'port',
          'version',
        ])
      } else {
        assert.equal(preflights.at(-1), instance)
        if (request.migration) assert.equal(preflights.length, imports.length + 1)
      }
    } else {
      assert.ok(!Object.hasOwn(message, 'migrationRoute') && !Object.hasOwn(request, 'migrationPin'))
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      // Never send a credential to a port while our worker is absent.
      assert.equal(request.op, 'snapshot')
      interrupted = true
      return reply(503, { error: 'Worker stopped after import' })
    }
    if (failBeforeTracker && request.op === 'apply') {
      assert(!request.migration && request.operationId)
      assert.deepEqual(request.dependencies, { head: failBeforeTracker })
      const attempt = { instance, operation: request.operationId, input: request.dependencies }
      if (!failedApply) {
        failedApply = attempt
        return reply(503, { error: 'Interrupted before tracker apply' })
      }
      assert.deepEqual(attempt, failedApply)
      retriedApply = true
      failBeforeTracker = undefined
    }
    const response = await fetch(endpoint(port), {
      method: 'POST',
      headers: { authorization: req.headers.authorization, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    const result = await response.json()
    if (!denied) {
      assert.equal(request.op, 'check-migration')
      assert.equal(response.status, 400)
      assert.equal(result.error, 'Worker migration route denied')
      denied = true
      return reply(response.status, result)
    }
    assert.equal(response.status, 200)
    assert.equal(result.ok, true)
    if (request.op === 'check-migration') {
      assert.deepEqual(result, { ok: true, checked: 'migration', route: digest(route) })
      preflights.push(instance)
    }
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
      imports.push({ instance, operation: request.operationId, digest: digest(snapshot) })
      if (imports.length === 1) await stopWorker()
    }
    if (request.op === 'snapshot') {
      assert.deepEqual(result, { ok: true, snapshotDigest: imports[0].digest })
      readbacks.push({ instance, digest: result.snapshotDigest })
    }
    return reply(200, result)
  } catch {
    return reply(502, { error: 'Trial relay failure' })
  }
})

async function configure() {
  const policy = await read(path('approved.json'))
  const grant = policy.providers[python]
  const [forward, reverse] = grant.migrationRoutes
  route = forward
  assert.equal(route.resource, 'tracker')
  assert.equal(route.from, reverse.to)
  assert.equal(route.to, reverse.from)
  const workerPolicy = (migrationRoutes) => ({
    sources: policy.sources,
    providers: { [python]: { ...grant, migrationRoutes } },
  })
  // Start with just the reverse grant on the worker, independently of Hub approval.
  await save(path('worker-policy.json'), workerPolicy([reverse]))
  await save(path('forward.json'), workerPolicy([forward]))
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

async function orderedRecovery(changes) {
  // The reader commits the next revision locally, but the tracker never gets
  // its first request. No review may appear until its input has been observed.
  const jobs = await call('deliveries')
  const events = await call('events')
  failBeforeTracker = changes.incoming[0]
  const failure = await call('reconcile', {}, owner, 400)
  assert.match(failure.error, /tracker apply: Service HTTP 503: Interrupted before tracker apply/)
  assert.ok(failedApply)
  assert.deepEqual(await call('deliveries'), jobs)
  assert.deepEqual(await call('events'), events)
  await stop()
  await start('restored.json', credentials)
  const report = await changes.catchUp()
  assert.equal(retriedApply, true)
  return { ...report, retriedAfterRestart: true }
}

async function recover({ root, original, nodeDigest, showRecovery, duringPause }) {
  await stop()
  try {
    await configure()
    const active = await call('history')
    assert.ok(!active.paused && !Object.hasOwn(active, 'recovery'))
    const refused = await call('plan', { root, propose: true }, planner)
    assert.deepEqual(refused.changes.find((c) => c.operation === 'transfer').migrationRoute, route)
    const denial = await call('apply', { review: refused.review }, owner, 400)
    assert.match(
      denial.error,
      /tracker check-migration: Service HTTP 400: Worker migration route denied/,
    )
    assert.equal(denied, true)
    assert.equal(preflights.length + imports.length + readbacks.length, 0)
    assert.deepEqual(await call('history'), active)
    await verify(1)
    await rename(path('forward.json'), path('worker-policy.json'))
    const first = await call('plan', { root, propose: true }, planner)
    assert.equal(first.dualControl, true)
    assert.notEqual(first.review, refused.review)
    const transfers = first.changes.filter((c) => c.operation === 'transfer')
    assert.equal(transfers.length, 1)
    assert.equal(transfers[0].package, python)
    assert.equal(transfers[0].retained, true)
    assert.deepEqual(transfers[0].migrationRoute, route)
    const old = { review: first.review }
    const failed = await call('apply', old, owner, 400)
    assert.match(failed.error, /tracker snapshot: Service HTTP 503: Worker stopped after import/)
    assert.equal(interrupted, true)
    assert.equal(imports.length, 1)
    assert.deepEqual(preflights, [imports[0].instance])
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
    const changes = await duringPause?.()
    if (changes) assert.deepEqual(await call('history'), paused)
    // Both upstream commits are now present in the ordered exercise. Leave
    // the Hub paused for the two Studio users without any further fault.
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
    if (changes) assert.deepEqual(result.outputs.head, changes.prior)
    assert.deepEqual(result.outputs.queue, { opened: 2 })
    assert.deepEqual(result.outputs.channel, { tickets: 2, messages: 1 })
    assert.doesNotMatch(JSON.stringify(result), /"(?:observed|delivery|emitted|snapshot)":/)
    assert.equal(imports.length, 2)
    assert.deepEqual(imports[0], imports[1])
    assert.deepEqual(preflights, [imports[0].instance, imports[1].instance])
    assert.deepEqual(readbacks, [{ instance: imports[0].instance, digest: imports[0].digest }])
    const finished = await call('history')
    assert.ok(!finished.paused && !Object.hasOwn(finished, 'recovery'))
    assert.deepEqual(
      finished.revisions.map((r) => r.n),
      [2, 1],
    )
    await verify(1)
    assert.equal((await call('deliveries')).length, 3)
    let report
    if (changes) report = await orderedRecovery(changes)
    else {
      await notifyTeam()
      await open('C')
      await notifyTeam()
      report = { tickets: 3, notices: 3, approvals: 6 }
    }
    assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
    assert.equal(imports.length, 2)
    const last = await backup('finished', true, original, nodeDigest)
    assert.equal(last.database, snapshot.database)
    assert.notEqual(last.digest, snapshot.digest)
    return {
      passed: true,
      deniedBeforePause: true,
      scopedPreflights: preflights.length,
      workerInterrupted: true,
      restoredStores: 2,
      oldReviewRejected: true,
      sameOperation: true,
      verifiedReadback: true,
      digestOnlyReadback: true,
      retainedSource: true,
      ...report,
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
