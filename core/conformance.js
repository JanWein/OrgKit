import { mkdir } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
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
  return verifyPlan({ catalog, root, inputs, plan, directory, cases })
}
export async function verifyPlan({ catalog, root, inputs, plan, directory, cases = [], observe }) {
  const pinned = await compose(catalog, root, inputs, plan.lock)
  await mkdir(directory, { mode: 0o700 })
  const engine = runtime(catalog, directory)
  try {
    const first = await engine.apply(plan)
    if (observe) await observe(engine, first)
    let before = await engine.events()
    while (before.items.length) before = await engine.events(before.cursor)
    const preview = await engine.plan(pinned)
    ensure(
      preview.changes.every((r) => r.operation === 'check'),
      'Changed desired state on second application',
    )
    const repeat = await engine.apply(pinned)
    ensure(
      isDeepStrictEqual(first.outputs, repeat.outputs),
      'Outputs changed on identical reapplication',
    )
    ensure(
      !(await engine.events(before.cursor)).items.length,
      'Repeated apply emitted additional events',
    )
    const health = await engine.status()
    ensure(
      health.every((r) => r.healthy),
      'Provider health check failed',
    )
    const checks = []
    for (const c of cases) {
      ensure(Object.hasOwn(c, 'expected'), 'Behavioral verification requires an expected result')
      const actual = await engine.invoke(c.id, c.port, c.action, c.input)
      ensure(
        isDeepStrictEqual(actual, c.expected),
        'Unexpected result for ' + c.id + '.' + c.port + '.' + c.action,
      )
      if (c.repeat)
        ensure(
          isDeepStrictEqual(await engine.invoke(c.id, c.port, c.action, c.input), actual),
          'Repeated result differs',
        )
      checks.push(c.id + '.' + c.port + '.' + c.action)
    }
    for (const op of await engine.actions()) {
      if (!op.examples?.length) continue
      ensure(op.effect === 'read', 'Grant readOnly before executing publisher examples')
      for (const example of op.examples) {
        const result = await engine.invoke(op.id, op.port, op.action, example.input)
        ensure(
          isDeepStrictEqual(result, example.expected),
          'Contract example failed for ' + op.contract + '#' + op.action,
        )
        if (example.repeat)
          ensure(
            isDeepStrictEqual(await engine.invoke(op.id, op.port, op.action, example.input), result),
            'Repeated contract result differs',
          )
        checks.push(op.contract + '#' + op.action)
      }
    }
    return {
      valid: true,
      steps: health.map((r) => r.id),
      actionsChecked: checks.length,
      checks,
      lock: plan.lock,
    }
  } finally {
    await engine.destroy()
    ensure(
      !(await engine.destroy()).length && !(await engine.status()).length,
      'Teardown left resources',
    )
  }
}
