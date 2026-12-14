// SPDX-License-Identifier: MIT
import { isDeepStrictEqual } from 'node:util'
import { checkpointSourceIssue } from './compose.js'
import { bindConnection } from './connections.js'
import { serviceURL } from './http.js'
import { digest, ensure, MAX_BYTES } from './io.js'

const keys = (o) => Object.keys(o || {}).sort()

function target(location) {
  try {
    // URL parsing can silently discard control characters. The adapter
    // would receive the original string in its environment.
    ensure(
      /^https?:\/\/(?!\/)(?![^/]*@)[^\\?#\s\u0000-\u001f\u007f-\u009f]+$/i.test(location),
      'Invalid activation destination',
    )
    const url = serviceURL(location)
    return { origin: url.origin, digest: digest(location) }
  } catch {
    throw Error('Invalid activation destination')
  }
}

function bindings(base, grant, resource, charge) {
  const { provider, id, package: name } = resource
  const bound = bindConnection(base, grant, provider, name, id)
  const aliases = new Set()
  const item = {
    id,
    package: name,
    perResource: !!grant.connections,
    credentials: [],
    ...(bound.destination ? { destination: target(bound.destination) } : {}),
  }
  charge(item)
  // Only expose the alias and source kind. Values, file references and
  // environment variable names remain private to the candidate policy.
  for (const [field, kind] of [
    ['secrets', 'environment'],
    ['secretFiles', 'file'],
    ['paths', 'path'],
  ]) {
    for (const alias of keys(bound[field])) {
      ensure(!bound[field][alias].includes('\0'), 'Invalid credential reference')
      ensure(!aliases.has(alias), 'Duplicate activation alias')
      aliases.add(alias)
      const credential = { alias, kind }
      charge(credential)
      item.credentials.push(credential)
    }
  }
  return item
}

// Review only this provider's selected endpoint. The peer may be absent from
// the installation and must authorize the route separately at transfer time.
function scopedMigrations(catalog, resources, routes, durableApply, charge) {
  if (routes === undefined) return {}
  const selected = new Map(resources.map((r) => [r.id, r]))
  const durable = new Set(durableApply)
  const migrationRoutes = routes.filter((route) => {
    const r = selected.get(route.resource)
    if (
      !r ||
      !durable.has(r.package) ||
      r.provides[route.port] !== route.contract ||
      catalog.packages.get(route.contract)?.sha256 !== route.contractSha256
    )
      return false
    const ref = r.package + '@' + r.version
    const sha256 = catalog.packages.get(ref)?.sha256
    return (
      (route.from === ref && route.fromSha256 === sha256) ||
      (route.to === ref && route.toSha256 === sha256)
    )
  })
  const result = { migrationRoutes, unusedMigrationRoutes: routes.length - migrationRoutes.length }
  charge(result)
  return result
}

function grantReview(catalog, graph, provider, installed, grant, targets, charge) {
  const {
    actions = [],
    readOnly = [],
    durableApply = [],
    checkpointSources,
    retainOnPrune = [],
    migrate = [],
    migrationRoutes,
    connections,
    destination,
    secrets,
    secretFiles,
    container,
    ...fixed
  } = grant
  ensure(
    isDeepStrictEqual({ ...fixed, actions: [] }, installed),
    'Installed provider identity or input flows changed',
  )
  ensure(['node', 'python', 'wasm'].includes(grant.runner), 'Unsupported activation runner')
  if (container)
    ensure(
      grant.runner !== 'wasm' && grant.inventoryRoot && !grant.inventoryRoot.includes(','),
      'Container requires a native bundle and supported mount path',
    )
  // compose rejects even empty secret maps on isolated providers.
  if (container || grant.runner === 'wasm')
    ensure(
      !secrets && !secretFiles && !connections && !destination,
      'Isolated adapter cannot use credentials or a destination',
    )
  const resources = graph.resources.filter((r) => r.provider === provider)
  if (connections)
    ensure(
      isDeepStrictEqual(keys(connections), resources.map((r) => r.id).sort()),
      'Activation connections differ from resources',
    )
  const selections = resources.map((r) => bindings(catalog.base, grant, r, charge))
  const matched = new Set()
  const enabled = []
  const missing = []
  const permitted = new Set(actions)
  ensure(actions.length === permitted.size, 'Duplicate activation action')
  const reads = new Set(readOnly)
  const writes = new Set()
  const migratable = resources.filter((r) => !checkpointSources?.includes(r.package))
  const contracts = new Set()
  for (const r of migratable) {
    for (const ref of Object.values(r.provides)) contracts.add(ref)
  }
  for (const r of resources) {
    for (const [port, contract] of Object.entries(r.provides)) {
      const record = catalog.packages.get(contract)
      ensure(record, 'Unknown selected contract')
      const leaf = r.id + '.' + port
      for (const [action, spec] of Object.entries(record.manifest.actions || {})) {
        const rule = record.manifest.name + '#' + action
        const endpoint = leaf + '.' + action
        const workflows = targets.get(endpoint) || []
        const allowed = permitted.has(rule)
        if (!allowed && !workflows.length) continue
        const item = { rule, endpoint, workflows, aliases: [] }
        if (allowed) {
          matched.add(rule)
          // One rule can match several versions with different effects.
          if (spec.effect === 'write') writes.add(rule)
          item.contract = contract
          item.effect = spec.effect !== 'write' && reads.has(rule) ? 'read' : 'write'
        }
        charge(item)
        for (const alias of graph.aliases.get(leaf) || []) {
          const route = alias + '.' + action
          charge(route)
          item.aliases.push(route)
        }
        item.aliases.sort()
        if (allowed) enabled.push(item)
        else missing.push(item)
      }
    }
  }
  // migrate and readOnly accept arbitrary strings. Report unmatched values
  // as counts, never as operator-provided text.
  const migrationContracts = migrate.filter((ref) => contracts.has(ref))
  const packages = new Set(installed.packages)
  const outOfScope = (name) => !packages.has(name)
  // Count each unsuitable grant once, including a package shared by several
  // resources when only one instance has a binding or grants a write.
  const unsuitableSources = (checkpointSources || []).filter((name) => {
    const selected = resources.filter((r) => r.package === name)
    return !selected.length || selected.some((r) => checkpointSourceIssue(catalog, grant, r))
  })
  return {
    provider,
    resources: selections,
    enabled,
    missing,
    unusedActions: actions.filter((a) => !matched.has(a)),
    ineffectiveReadOnly: readOnly.filter((a) => !matched.has(a) || writes.has(a)).length,
    durableApply,
    ...(checkpointSources && { checkpointSources }),
    retainOnPrune,
    outOfScopeLifecycle:
      durableApply.filter(outOfScope).length +
      retainOnPrune.filter(outOfScope).length +
      unsuitableSources.length,
    migrations: migrate.length,
    migrationContracts,
    unusedMigrations: migrate.length - migrationContracts.length,
    ...scopedMigrations(catalog, migratable, migrationRoutes, durableApply, charge),
    ...(container ? { container } : {}),
  }
}

// The caller checks the provider set and validates both policies. Bound
// repeated credentials, actions and aliases while building the report, before
// the complete document's serialized size can be measured.
export function reviewGrants(catalog, graph, installedPolicy, candidatePolicy) {
  let bytes = 0
  function charge(value) {
    bytes += Buffer.byteLength(JSON.stringify(value))
    ensure(bytes <= 2 * MAX_BYTES, 'Activation report too large')
  }
  const targets = new Map()
  for (const workflow of graph.workflows) {
    if (!targets.has(workflow.target)) targets.set(workflow.target, [])
    targets.get(workflow.target).push(workflow.name)
  }
  return keys(candidatePolicy.providers).map((provider) =>
    grantReview(
      catalog,
      graph,
      provider,
      installedPolicy.providers[provider],
      candidatePolicy.providers[provider],
      targets,
      charge,
    ),
  )
}
