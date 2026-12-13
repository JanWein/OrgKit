// An isolated measurement, not a production capacity guarantee.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scratch } from '../tests/support.js'
import { launch } from '../tests/team.js'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, write } from '../core/io.js'
test('concurrent projects with independently locked deployments', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  await new Promise((ok) => team.server.close(ok))
  const cfg = await read(team.file)
  for (let n = 1; n < 4; n++) {
    cfg.projects['pilot-' + n] = cfg.projects.sales
    cfg.identities.owner.projects['pilot-' + n] = cfg.identities.owner.projects.sales
  }
  await write(team.file, cfg)
  const server = await hub(team.file)
  const clients = Object.keys(cfg.identities.owner.projects).map((id) =>
    client('http://127.0.0.1:' + server.address().port, id, team.keys.owner),
  )
  try {
    async function measure(name, n, fn) {
      const start = performance.now(),
        times = []
      await Promise.all(
        clients.map(async (api) => {
          for (let i = 0; i < n; i++) {
            const now = performance.now()
            await fn(api)
            times.push(performance.now() - now)
          }
        }),
      )
      times.sort((a, b) => a - b)
      console.log(
        JSON.stringify({
          name,
          concurrent: clients.length,
          count: times.length,
          elapsedMs: Math.round(performance.now() - start),
          p50Ms: Math.round(times[Math.ceil(times.length * 0.5) - 1]),
          p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
        }),
      )
    }
    await measure('catalog', 10, (api) => api('workspace'))
    const { root } = await clients[0]('workspace')
    await measure('plan', 10, (api) => api('plan', { root }))
    await measure('deploy', 1, async (api) => {
      const { review } = await api('plan', { root })
      const result = await api('apply', { review })
      assert.equal(result.outputs.file.rows, 3)
    })
    await measure('status', 3, async (api) => assert((await api('status')).every((row) => row.healthy)))
    await measure('locked reconciliation', 2, (api) => api('reconcile', {}))
    await measure('decommission', 1, async (api) => {
      const { review } = await api('plan', { destroy: true })
      const project = Object.keys(cfg.identities.owner.projects)[clients.indexOf(api)]
      assert.equal((await api('apply', { review, confirm: project })).removed.length, 4)
    })
  } finally {
    await new Promise((ok) => server.close(ok))
    await team.close()
  }
})
