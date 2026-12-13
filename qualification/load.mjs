import { mkdtemp, rm, appendFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import assert from 'node:assert/strict'
import { hub } from '../core/hub.js'
import { client } from '../core/client.js'
import { read, write } from '../core/io.js'
import { launch } from '../tests/team.js'

const seconds = Number(process.env.ORGKIT_LOAD_SECONDS || 180)
const count = Number(process.env.ORGKIT_LOAD_PROJECTS || 4)
assert(Number.isInteger(seconds) && seconds >= 10 && seconds <= 86400)
assert(Number.isInteger(count) && count > 0 && count <= 32)
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-load-'))
let team, server
const lag = monitorEventLoopDelay()
const close = (s) => new Promise((ok) => s.close(ok))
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
  server = await hub(team.file)
  const clients = Object.keys(cfg.projects).map((p) =>
    client('http://127.0.0.1:' + server.address().port, p, team.keys.owner),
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
  const started = performance.now()
  lag.enable()
  const initialRss = process.memoryUsage().rss
  let maxRss = initialRss
  async function measure(name, run) {
    const from = performance.now()
    const result = await run()
    if (!samples.has(name)) samples.set(name, [])
    samples.get(name).push(performance.now() - from)
    maxRss = Math.max(maxRss, process.memoryUsage().rss)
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
  lag.disable()
  const latency = {}
  for (const [operation, data] of samples) {
    data.sort((a, b) => a - b)
    const p = (q) => Math.round(data[Math.ceil(data.length * q) - 1])
    latency[operation] = { count: data.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) }
  }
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
    peakRssMiB: Math.round(maxRss / 1048576),
    initialRssMiB: Math.round(initialRss / 1048576),
    finalRssMiB: Math.round(process.memoryUsage().rss / 1048576),
    loopDelayP99Ms: Math.round(lag.percentile(99) / 1e6),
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
  lag.disable()
  if (server?.listening) await close(server)
  await team?.close()
  await rm(temp, { recursive: true, force: true })
}
