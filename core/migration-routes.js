import { isDeepStrictEqual } from 'node:util'
import { digest, ensure } from './io.js'

function pins(catalog, resource, port, contract, from, fromSha256, to) {
  return {
    resource,
    port,
    contract,
    contractSha256: catalog.packages.get(contract).sha256,
    from,
    fromSha256,
    to,
    toSha256: catalog.packages.get(to).sha256,
  }
}

// Only constructs a candidate. The catalog need not have executable grants.
export function proposeRoute(catalog, resource, port, from, to) {
  const a = catalog.packages.get(from)
  const b = catalog.packages.get(to)
  ensure(
    a?.manifest.kind === 'Component' && b?.manifest.kind === 'Component',
    'Choose two signed component releases',
  )
  ensure(
    a.manifest.name !== b.manifest.name || a.manifest.provider !== b.manifest.provider,
    'An in-place update does not use a migration route',
  )
  const contract = a.manifest.provides?.[port]
  ensure(
    contract &&
      b.manifest.provides?.[port] === contract &&
      catalog.packages.get(contract)?.manifest.kind === 'Capability',
    'Expected the same signed capability on both component ports',
  )
  return pins(catalog, resource, port, contract, from, a.sha256, to)
}

// The controller derives the route from the signed graph and retained state.
// No blueprint author or adapter can choose a peer or supply its own pins.
export function migrationRoute(catalog, source, step, sourceDigest) {
  const providers = catalog.policy.providers
  const from = providers[source.provider]
  const to = providers[step.provider]
  if (from.migrationRoutes === undefined && to.migrationRoutes === undefined) return
  const port = step.transfer
  const contract = step.provides[port]
  const target = step.package + '@' + step.version
  const route = pins(
    catalog,
    step.id,
    port,
    contract,
    source.package + '@' + source.version,
    sourceDigest,
    target,
  )
  ensure(
    step.durableApply &&
      !source.storageId &&
      from.durableApply?.includes(source.package) &&
      to.durableApply?.includes(step.package) &&
      permits(from, route) &&
      permits(to, route),
    'Migration route not approved for ' + step.id,
  )
  return route
}

function permits(grant, route) {
  return grant.migrationRoutes?.some((entry) => isDeepStrictEqual(entry, route))
}

// A worker authenticates its own end of the transfer. The controller remains
// responsible for the other end and for the private snapshot in transit.
export function workerMigration(grant, message) {
  const { request: r, migrationRoute: route, packageDigest, contracts } = message
  const data = r.op === 'apply' ? r.migration : r
  if (grant.migrationRoutes === undefined && route === undefined && r.op !== 'check-migration') {
    ensure(!Object.hasOwn(r, 'migrationPin'), 'Unexpected migration pin')
    return
  }
  const ref = r.package + '@' + r.version
  const source = route?.from === ref && route?.fromSha256 === packageDigest
  const target = route?.to === ref && route?.toSha256 === packageDigest
  ensure(
    route &&
      permits(grant, route) &&
      r.migrationPin === digest(route) &&
      route.resource === r.id &&
      route.port === data?.port &&
      route.contract === data?.contract &&
      route.contractSha256 === contracts?.[route.contract] &&
      grant.durableApply?.includes(r.package) &&
      (source || target) &&
      (r.op !== 'apply' || (target && r.operationId)),
    'Worker migration route denied',
  )
  return source ? 'source' : 'target'
}
