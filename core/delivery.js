import { digest, ensure } from './io.js'

// The runtime can distinguish this result from any JSON business value, including
// a valid action output that itself happens to contain a property named pending.
export class PendingDelivery {
  constructor(request, reply) {
    const seconds = reply.pending?.retryAfterSeconds
    ensure(
      request.op === 'invoke' &&
        typeof request.delivery === 'string' &&
        /^[0-9a-f]{64}$/.test(request.delivery) &&
        reply.ok === true &&
        Object.keys(reply).length === 2 &&
        Object.keys(reply.pending || {}).length === 1 &&
        Number.isSafeInteger(seconds) &&
        seconds >= 1 &&
        seconds <= 3600,
      'Expected a delivery with only a pending delay of 1 to 3600 seconds',
    )
    this.seconds = seconds
  }
}

// Include the concrete leaf behind each exported port and its dependency tree.
// A public alias can stay the same while it points to different software or data.
// Unrelated branches can still be updated independently.
export function routeBindings(plan, catalog) {
  const routes = new Map()
  if (!plan?.workflows.length) return routes
  const steps = new Map()
  const endpoints = new Map()
  function release(ref) {
    const record = catalog.packages.get(ref)
    ensure(record, 'Missing release for workflow binding')
    return [record.sha256, record.signer]
  }
  for (const step of plan.steps) {
    const grant = catalog.policy.providers[step.provider]
    const children = Object.entries(step.bindings).map(([key, bound]) => {
      ensure(steps.has(bound.id), 'Missing workflow dependency')
      return [key, bound, steps.get(bound.id)]
    })
    const identity = digest([
      step.id,
      step.package,
      step.version,
      release(step.package + '@' + step.version),
      step.provider,
      plan.lock.providers[step.provider],
      ...(step.connection ? [step.connection] : []),
      // Secret values can rotate. The selected account, installation and
      // publisher must remain the ones that were reviewed for this route.
      [grant.tokenEnv, grant.secrets, grant.secretFiles, grant.origin],
      step.inputs,
      Object.entries(step.provides).map(([port, ref]) => [port, ref, release(ref)]),
      children,
    ])
    steps.set(step.id, identity)
    for (const port of Object.keys(step.provides)) endpoints.set(step.id + '.' + port, [identity, port])
    for (const alias of step.aliases || [])
      endpoints.set(alias.id + '.' + alias.port, [identity, alias.target])
  }
  for (const rule of plan.workflows) {
    const leaves = [rule.on, rule.invoke].map((op) => {
      const bound = endpoints.get(op.slice(0, op.lastIndexOf('.')))
      ensure(bound, 'Unknown workflow endpoint')
      return bound
    })
    routes.set(rule.name, digest([rule, leaves]))
  }
  return routes
}
