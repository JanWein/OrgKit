import { resolve } from 'node:path'
import { digest, ensure } from './io.js'
import { executionPin } from './registry.js'

// The wire representation takes fully resolved references, so a client
// can verify a worker's test vectors even on a different operating system.
export function connectionPin(provider, name, id, { secrets, secretFiles, paths }) {
  const refs = (map) =>
    Object.keys(map || {})
      .sort()
      .map((key) => [key, map[key]])
  return digest([
    'orgkit/connection-v1',
    provider,
    name,
    id,
    refs(secrets),
    refs(secretFiles),
    refs(paths),
  ])
}

// The worker exports an opaque reference digest and the public URL separately.
// Both parties bind the two values before locking the selected resource.
export function destinationPin(pin, destination) {
  return destination === undefined ? pin : digest(['orgkit/connection-destination-v1', pin, destination])
}

// Only the operator chooses references. No input, alias port, workflow name
// or value supplied by an adapter can select another resource's connection.
export function bindConnection(base, grant, provider, name, id) {
  if (!grant.connections) return grant
  const { connections, ...shared } = grant
  const entry = Object.hasOwn(connections, id) && connections[id]
  ensure(entry && entry.package === name, 'Connection denied for ' + id)
  if (entry.destination !== undefined) {
    ensure(shared.destination === undefined, 'Ambiguous connection destination')
    shared.destination = entry.destination
  }
  if (grant.runner === 'remote') {
    ensure(grant.workerPin && entry.pin, 'Expected a pinned worker connection')
    return { ...shared, connection: destinationPin(entry.pin, entry.destination) }
  }
  ensure(
    ['node', 'python'].includes(grant.runner) &&
      !grant.container &&
      !grant.secrets &&
      !grant.secretFiles,
    'Invalid connection grant',
  )
  // Alias order does not affect a connection. Pin the source of each
  // credential, never its current contents. Relative paths belong to the
  // policy directory, which can differ between a worker and its Hub.
  const absolute = (map) =>
    Object.fromEntries(Object.entries(map || {}).map(([key, path]) => [key, resolve(base, path)]))
  const selected = {
    secrets: entry.secrets,
    secretFiles: absolute(entry.secretFiles),
    paths: absolute(entry.paths),
  }
  const pin = connectionPin(provider, name, id, selected)
  return { ...shared, ...selected, connection: destinationPin(pin, entry.destination) }
}

// An older worker ignores extension fields. The extra digest domain also
// changes its mandatory execution pin, so the call fails before execution.
export function workerBinding(workerPin, connection) {
  return connection ? digest(['orgkit/worker-connection-v1', workerPin, connection]) : workerPin
}

export function connectionPins(base, policy) {
  const providers = {}
  for (const [provider, grant] of Object.entries(policy.providers)) {
    if (!grant.connections || grant.runner === 'remote') continue
    const connections = {}
    for (const [id, { package: name, destination }] of Object.entries(grant.connections)) {
      const selected = bindConnection(base, grant, provider, name, id)
      const pin = connectionPin(provider, name, id, selected)
      connections[id] = { package: name, pin, ...(destination ? { destination } : {}) }
    }
    providers[provider] = { workerPin: executionPin(grant), connections }
  }
  return { providers }
}
