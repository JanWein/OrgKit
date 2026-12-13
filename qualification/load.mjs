import { mkdtemp, rm, appendFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHistogram } from 'node:perf_hooks'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { client } from '../core/client.js'
import { read, write } from '../core/io.js'
import { launch } from '../tests/team.js'

const seconds = Number(process.env.ORGKIT_LOAD_SECONDS || 180)
const count = Number(process.env.ORGKIT_LOAD_PROJECTS || 4)
assert(Number.isInteger(seconds) && seconds >= 10 && seconds <= 86400)
assert(Number.isInteger(count) && count > 0 && count <= 32)
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-load-'))
let team, server
const close = (s) => new Promise((ok) => s.close(ok))
function receive(op) {
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => done(new Error('Load server timeout during ' + op)), 30000)
    const exited = () => done(new Error('Load server exited during ' + op))
    const reply = (message) =>
      done(message.op === op ? null : new Error('Unexpected monitor reply'), message)
    function done(error, message) {
      clearTimeout(timer)
      server.off('exit', exited)
      server.off('error', done)
      server.off('message', reply)
      if (error) fail(error)
      else ok(message)
    }
    server.once('exit', exited)
    server.once('error', done)
    server.once('message', reply)
  })
}
try {
  team = await launch(temp)
  await close(team.server)
  const cfg = await read(team.file)
  const project = cfg.projects.sales
  const scope = cfg.identities.owner.projects.sales
  cfg.projects = {}
  cfg.identities = { owner: { ...cfg.identities.owner, projects: {} } }
  for (let i = 0; i < count; i++) {
    cfg.projects['p' + i] = project
    cfg.identities.owner.projects['p' + i] = scope
  }
  await write(team.file, cfg)
  server = fork(new URL('./load-hub.mjs', import.meta.url), [team.file], {
    windowsHide: true,
    execArgv: [],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMPDIR: process.env.TMPDIR,
      [team.keys.owner]: process.env[team.keys.owner],
    },
  })
  const { port } = await receive('listening')
  const clients = Object.keys(cfg.projects).map((p) =>
    client('http://127.0.0.1:' + port, p, team.keys.owner),
  )
  const { root } = await clients[0]('workspace')
  const stages = ['Customer', 'Lead']
  await Promise.all(
    clients.map(async (api, i) => {
      const desired = structuredClone(root)
      desired.nodes.audience.inputs.stage = stages[i % 2]
      await api('apply', { review: (await api('plan', { root: desired })).review })
    }),
  )
  const samples = new Map()
  server.send({ op: 'start', seconds })
  await receive('started')
  const started = performance.now()
  async function measure(name, run) {
    const from = performance.now()
    const result = await run()
    if (!samples.has(name)) samples.set(name, createHistogram({ figures: 3 }))
    samples.get(name).record(Math.max(1, Math.round((performance.now() - from) * 1000)))
    return result
  }
  let requests = 0
  await Promise.all(
    clients.flatMap((api, i) =>
      [0, 1].map(async (stream) => {
        const rows = i % 2 ? 2 : 3
        do {
          if (stream === 0) {
            const { root, lock } = await measure('catalog', () => api('workspace'))
            assert.equal(root.nodes.audience.inputs.stage, stages[i % 2])
            const review = await measure('plan', () => api('plan', { root, lock }))
            assert(review.changes.every((r) => r.operation === 'check'))
            await measure('reconcile', () => api('reconcile', {}))
          } else {
            assert((await measure('status', () => api('status'))).every((r) => r.healthy))
            const action = await measure('invoke', () =>
              api('invoke', { id: 'export', port: 'file', action: 'summary', input: {} }),
            )
            assert.equal(action.output.rows, rows)
            const events = await measure('events', () => api('events'))
            assert.equal(events.items.length, 1)
            assert.equal(events.items[0].data.rows, rows)
          }
          requests += 3
        } while (performance.now() - started < seconds * 1000)
      }),
    ),
  )
  const elapsedMs = Math.round(performance.now() - started)
  server.send({ op: 'report' })
  const { metrics: monitor } = await receive('report')
  assert.equal(monitor.memory.scope, 'hub-only')
  assert.ok(monitor.memory.windows.length >= 2 && monitor.memory.windows.length <= 12)
  const latency = {}
  for (const [operation, data] of samples) {
    const p = (q) => Math.round(data.percentile(q) / 1000)
    latency[operation] = { count: data.count, p50: p(50), p95: p(95), p99: p(99), max: p(100) }
  }
  assert.equal(
    Object.values(latency).reduce((n, s) => n + s.count, 0),
    requests,
  )
  const metrics = await Promise.all(clients.map((api) => api('metrics')))
  assert(
    metrics.every(
      (m) => !m.paused && m.queue.depth === 0 && !m.operations.some((row) => row.outcome === 'failed'),
    ),
  )
  const report = {
    projects: count,
    clients: 2 * count,
    elapsedMs,
    requests,
    errors: 0,
    ...monitor,
    maxQueue: Math.max(...metrics.map((m) => m.queue.peak)),
    latencyMs: latency,
  }
  console.log(JSON.stringify(report))
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      '## Sustained mixed project workload\n\n    ' + JSON.stringify(report) + '\n',
    )
  for (const [i, api] of clients.entries()) {
    const ticket = await api('plan', { destroy: true })
    assert.equal((await api('apply', { review: ticket.review, confirm: 'p' + i })).removed.length, 4)
  }
} finally {
  if (server?.connected) {
    const finished = once(server, 'exit')
    server.disconnect()
    const [exit, signal] = await finished
    assert.equal(signal, null)
    assert.equal(exit, 0)
  }
  await team?.close()
  await rm(temp, { recursive: true, force: true })
}
