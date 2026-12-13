import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, write } from '../core/io.js'
import { executionPin } from '../core/registry.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'
import { launch } from './team.js'

async function close(server) {
  if (server?.listening) await new Promise((done) => server.close(done))
}

test('a remote workflow resumes after restart and enforces withdrawal and rejection during polling', async (t) => {
  const base = await scratch(t)
  const token = randomBytes(32).toString('hex')
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const calls = new Map()
  let longId
  const receiver = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
    if (req.method === 'POST' && req.url === '/tasks/') {
      const id = req.headers['idempotency-key']
      let raw = ''
      for await (const chunk of req) raw += chunk
      if (calls.has(id)) {
        calls.get(id).posts++
        return res.writeHead(409).end()
      }
      calls.set(id, { raw, posts: 1, reads: [] })
      return res.writeHead(202, { Location: '/tasks/operations/' + id, 'Retry-After': '1' }).end()
    }
    const id = /^\/tasks\/operations\/([a-f0-9]{64})$/.exec(req.url)?.[1]
    if (req.method !== 'GET' || !calls.has(id)) return res.writeHead(400).end()
    const { reads } = calls.get(id)
    reads.push(Date.now())
    const status = id === longId && reads.length === 1 ? 'running' : 'succeeded'
    res.writeHead(200, { 'Content-Type': 'application/json', 'Retry-After': '16' })
    res.end(JSON.stringify({ id, status }))
  })
  let team, gateway, executor
  try {
    receiver.listen(0, '127.0.0.1')
    await once(receiver, 'listening')
    const destination = 'http://127.0.0.1:' + receiver.address().port + '/tasks/'
    team = await launch(base, { routes: { 'export.file.exported->inbox.queue.open': 'review' } })
    gateway = team.server
    process.env[tokenEnv] = randomBytes(32).toString('hex')
    const policyFile = resolve(base, 'demo/policy.json')
    const workerPolicy = resolve(base, 'demo/worker-policy.json')
    const workerFile = resolve(base, 'worker.json')
    const policy = await read(policyFile)
    const grant = {
      ...policy.providers['north/tasks'],
      destination,
      secretFiles: { TOKEN: 'task.secret' },
    }
    await writeFile(resolve(base, 'demo/task.secret'), token, { mode: 0o600 })
    const permit = (actions) =>
      write(workerPolicy, {
        sources: policy.sources,
        providers: { 'north/tasks': { ...grant, actions } },
      })
    await permit(grant.actions)
    await write(workerFile, {
      apiVersion: 'orgkit/worker-v1',
      storage: 'workloads',
      clients: { sales: { tokenEnv, policy: workerPolicy } },
    })
    executor = await worker(workerFile)
    const port = executor.address().port
    policy.providers['north/tasks'] = {
      runner: 'remote',
      endpoint: 'http://127.0.0.1:' + port + '/v1/execute',
      tokenEnv,
      workerPin: executionPin(grant),
      destination,
      sha256: grant.sha256,
      packages: grant.packages,
      actions: grant.actions,
    }
    await write(policyFile, policy)

    // Three independently approved deliveries share an event but have distinct identities.
    const root = await read('examples/follow-up.json')
    const rule = { ...root.workflows.followup, attempts: 1 }
    root.workflows = { followup: rule, cancel: rule, restricted: rule }
    let api = team.owner
    await api('apply', { review: (await api('plan', { root })).review })
    const initial = await api('deliveries')
    assert.equal(initial.length, 3)
    const { followup, cancel, restricted } = Object.fromEntries(initial.map((j) => [j.name, j.id]))
    longId = followup
    const decide = (id, decision) => api('decide', { id, decision })
    const dispatch = () => api('dispatch', {})
    const current = async (id) => (await api('deliveries')).find((j) => j.id === id)
    // Even the same credential under a different static alias requires review.
    // Switching worker accounts can otherwise select a new receipt database.
    const alias = tokenEnv + '_NEW'
    process.env[alias] = process.env[tokenEnv]
    try {
      const rebound = structuredClone(policy)
      rebound.providers['north/tasks'].tokenEnv = alias
      await write(policyFile, rebound)
      await assert.rejects(decide(restricted, 'approve'), /binding changed/)
      await assert.rejects(api('reconcile', {}), /binding changed/)
      assert.equal(calls.size, 0)
    } finally {
      await write(policyFile, policy)
      delete process.env[alias]
    }
    const due = async (id) => {
      const job = await current(id)
      assert.equal(job.status, 'checking')
      assert.ok(Number.isSafeInteger(job.due) && job.due <= Date.now() + 16000)
      await delay(Math.max(0, job.due - Date.now()) + 10)
    }

    // A worker-side denial stops even a status check. Explicit retry resumes with a GET.
    await decide(restricted, 'approve')
    await dispatch()
    await permit([])
    await due(restricted)
    await dispatch()
    assert.equal((await current(restricted)).status, 'failed')
    assert.deepEqual(calls.get(restricted).reads, [])
    await permit(grant.actions)
    await decide(restricted, 'retry')
    await dispatch()
    assert.equal((await current(restricted)).status, 'done')
    assert.equal(calls.get(restricted).reads.length, 1)

    await decide(followup, 'approve')
    await decide(cancel, 'approve')
    const submitted = Date.now()
    await dispatch()
    const accepted = await current(followup)
    assert.equal(accepted.status, 'checking')
    assert.equal(accepted.checks, 1)
    assert.ok(accepted.due >= submitted + 1000)
    assert.ok(accepted.due <= Date.now() + 1000)
    assert.equal((await current(cancel)).status, 'checking')
    await decide(cancel, 'reject')

    // Restart both services on the same stores with only the receiver left running.
    await close(gateway)
    await close(executor)
    await write(workerFile, { ...(await read(workerFile)), port })
    executor = await worker(workerFile)
    gateway = await hub(team.file)
    api = client('http://127.0.0.1:' + gateway.address().port, 'sales', team.keys.owner)
    assert.deepEqual(await current(followup), accepted)
    await due(followup)
    await dispatch()
    const pending = await current(followup)
    assert.equal(pending.status, 'checking')
    assert.equal(pending.checks, 2)
    const { reads } = calls.get(followup)
    assert.equal(reads.length, 1)
    assert.ok(pending.due >= reads[0] + 16000)
    assert.equal((await api('metrics')).deliveries.checking, 1)
    assert.deepEqual(await dispatch(), [])
    assert.equal(reads.length, 1)

    // The external job outlives the 15-second process limit. No adapter stays alive waiting.
    await due(followup)
    await dispatch()
    assert.equal((await current(followup)).status, 'done')
    assert.equal(reads.length, 2)
    assert.ok(reads[1] >= pending.due)
    assert.equal((await current(cancel)).status, 'rejected')
    assert.deepEqual(calls.get(cancel).reads, [])
    assert.equal(calls.size, 3)
    const audit = (await api('audit')).items
    const outcomes = (id) =>
      audit.filter((e) => e.operation === 'delivery' && e.target === id).map((e) => e.outcome)
    assert.deepEqual(outcomes(restricted), ['checking', 'failed', 'done'])
    assert.deepEqual(outcomes(cancel), ['checking'])
    assert.deepEqual(outcomes(followup), ['checking', 'checking', 'done'])
    for (const job of initial) {
      assert.equal(calls.get(job.id).posts, 1)
      assert.deepEqual(JSON.parse(calls.get(job.id).raw), job.input)
    }
    assert.deepEqual(await dispatch(), [])
  } finally {
    await close(gateway)
    await close(executor)
    await close(receiver)
    await team?.close()
    delete process.env[tokenEnv]
  }
})
