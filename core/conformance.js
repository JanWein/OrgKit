import { mkdir } from 'node:fs/promises'
import { compose } from './compose.js'
import { ensure } from './io.js'
import { openCatalog } from './registry.js'
import { runtime } from './runtime.js'

// The caller supplies an explicit new state directory. No existing deployment
// can be selected by mistake. External providers still need test credentials.
export async function verify({ policy, root, inputs = {}, cases = [], directory }) {
  ensure(directory, 'Use --state with a new test directory')
  const catalog = await openCatalog(policy)
  const plan = await compose(catalog, root, inputs)
  const pinned = await compose(catalog, root, inputs, plan.lock)
  await mkdir(directory, { mode: 0o700 })
  const engine = runtime(catalog, directory)
  try {
    await engine.apply(plan)
    const preview = await engine.plan(pinned)
    ensure(
      preview.changes.every((r) => r.operation === 'check'),
      'Changed desired state on second application',
    )
    await engine.apply(pinned)
    const health = await engine.status()
    ensure(
      health.every((r) => r.healthy),
      'Provider health check failed',
    )
    for (const c of cases) await engine.invoke(c.id, c.port, c.action, c.input)
    return { valid: true, steps: health.map((r) => r.id), actionsChecked: cases.length, lock: plan.lock }
  } finally {
    await engine.destroy()
    ensure(
      !(await engine.destroy()).length && !(await engine.status()).length,
      'Teardown left resources',
    )
  }
}
