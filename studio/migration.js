const release = /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/
const digests = ['fromSha256', 'toSha256', 'contractSha256']
const routeFields = ['resource', 'port', 'contract', 'from', 'to', ...digests]
const changeFields = [
  'id',
  'from',
  'package',
  'version',
  'port',
  'contract',
  'retained',
  'separateSnapshot',
  'destination',
]

// The planner checks policy. Studio checks that the reported route describes
// the same change before showing its pins or offering confirmation.
export function validMigrationRoute(change) {
  const route = change.migrationRoute
  if (route === undefined) return true
  return Boolean(
    route &&
    Object.keys(route).length === routeFields.length &&
    routeFields.every((field) => typeof route[field] === 'string') &&
    /^[a-z][a-z0-9-]{0,47}(\/[a-z][a-z0-9-]{0,47}){0,23}$/.test(route.resource) &&
    /^[a-z][a-z0-9-]{0,47}$/.test(route.port) &&
    route.resource === change.id &&
    route.port === change.port &&
    route.contract === change.contract &&
    route.from.split('@')[0] === change.from &&
    route.to === change.package + '@' + change.version &&
    route.from !== route.to &&
    [route.from, route.to, route.contract].every((ref) => release.test(ref)) &&
    digests.every((field) => /^[a-f0-9]{64}$/.test(route[field])),
  )
}

export function transferBlocked(plan) {
  return plan.changes.some((change) => change.operation === 'transfer' && !validMigrationRoute(change))
}

// Use the runtime's decision even for a check. A transfer on a different row
// does not tell us whether this source already has a confirmed observation.
export function sourceCheckpoint(change) {
  if (change.checkpoint === undefined) return null
  switch (change.checkpoint) {
    case 'start':
      return 'Start · Read this source for the first time.'
    case 'hold':
      return 'Hold · Reuse the last confirmed value without emitting new events.'
    case 'retry':
      return 'Retry · Repeat the unfinished read with the same operation ID.'
    default:
      return false
  }
}

export function reviewBlocked(plan) {
  return transferBlocked(plan) || plan.changes.some((change) => sourceCheckpoint(change) === false)
}

export function sameTransfer(prior, current) {
  return (
    current.operation === 'transfer' &&
    changeFields.every((field) => prior[field] === current[field]) &&
    validMigrationRoute(prior) &&
    validMigrationRoute(current) &&
    routeFields.every((field) => prior.migrationRoute?.[field] === current.migrationRoute?.[field])
  )
}
