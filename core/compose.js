import semver from 'semver'
import { isDeepStrictEqual } from 'node:util'
import { resolve, sep } from 'node:path'
import { treeDigest } from './artifacts.js'
import { readFile, open } from 'node:fs/promises'
import { digest, ensure, inspect, pretty, sha } from './io.js'
import { validateManifest, configure } from './schema.js'
import { resolver, executionPin, publisherKeys, fingerprint, checkPublisher } from './registry.js'
import { serviceURL, secret } from './http.js'
import { dependencies, scopedSelection } from './pins.js'
import { bindConnection } from './connections.js'

// Renew a workload token by replacing the file. The file contents never
// enter a grant, a plan, an execution pin, provider input or an error message.
export async function workerCredential(base, grant) {
  if (!grant.tokenFile) return secret(grant.tokenEnv)
  let file
  try {
    file = await open(resolve(base, grant.tokenFile), 'r')
    const stat = await file.stat()
    ensure(stat.isFile() && stat.size <= 8192, 'Invalid credential')
    const bytes = Buffer.alloc(8193)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    const token = bytes.subarray(0, bytesRead).toString('utf8').trim()
    ensure(
      bytesRead === stat.size && token.length >= 24 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token),
      'Invalid credential',
    )
    return token
  } catch {
    throw Error('Missing or invalid worker token file')
  } finally {
    await file?.close()
  }
}
export async function authorize(catalog, provider, name, id) {
  const policy = catalog.policy.providers[provider]
  ensure(policy?.packages.includes(name), 'Provider denied: ' + provider + ' for ' + name)
  const grant = bindConnection(catalog.base, policy, provider, name, id)
  if (grant.destination) {
    serviceURL(grant.destination)
    ensure(
      !grant.container && grant.runner !== 'wasm',
      'Isolated adapters cannot use a network destination',
    )
  }
  if (grant.origin) {
    const source = catalog.policy.sources[grant.origin.namespace]
    ensure(
      source && (!source.expires || Date.parse(source.expires) > Date.now()),
      'Untrusted or expired adapter source',
    )
    ensure(!source.revoked?.includes(grant.origin.release), 'Revoked adapter release')
    if (source.snapshot)
      ensure(Object.values(source.snapshot).includes(grant.origin.release), 'Adapter outside snapshot')
    if (source.fingerprint) ensure(grant.origin.signer, 'Reinstall adapter with a pinned signer')
    if (grant.origin.signer) {
      ensure(
        (await publisherKeys(catalog.base, source)).some((k) => fingerprint(k) === grant.origin.signer),
        'Retired adapter signer',
      )
      checkPublisher(source, grant.origin.signer, grant.origin.release)
    }
  }
  if (grant.runner === 'remote') {
    serviceURL(grant.endpoint)
    await workerCredential(catalog.base, grant)
    return grant
  }
  ensure(
    !(grant.secrets || grant.secretFiles) || (grant.runner !== 'wasm' && !grant.container),
    'Isolated providers cannot access secrets',
  )
  for (const name of Object.keys(grant.secretFiles || {}))
    ensure(!Object.hasOwn(grant.secrets || {}, name), 'Duplicate secret alias')
  for (const name of Object.values(grant.secrets || {}))
    ensure(process.env[name], 'Missing adapter secret')
  const file = resolve(catalog.base, grant.file)
  const secretFiles = Object.fromEntries(
    Object.entries(grant.secretFiles || {}).map(([k, path]) => [k, resolve(catalog.base, path)]),
  )
  ensure(sha(await readFile(file)) === grant.sha256, 'Provider digest mismatch: ' + provider)
  if (grant.inventory) {
    const inventoryRoot = resolve(catalog.base, grant.inventoryRoot)
    ensure(
      file.startsWith(inventoryRoot + sep) && (await treeDigest(inventoryRoot)) === grant.inventory,
      'Provider inventory changed',
    )
    return { ...grant, file, inventoryRoot, secretFiles }
  }
  return { ...grant, file, secretFiles }
}

// Status and teardown can be offline. Check the component's own namespace
// and recorded manifest digest, independently of the adapter's origin.
export function checkComponent(policy, grant, name, version, packageDigest) {
  const source = policy.sources[name.split('/')[0]]
  if (!grant.releases && !source?.snapshot && !source?.revoked?.length) return
  ensure(
    typeof packageDigest === 'string' && /^[a-f0-9]{64}$/.test(packageDigest),
    'Missing or invalid component digest',
  )
  ensure(!source?.revoked?.includes(packageDigest), 'Revoked component release')
  if (source?.snapshot)
    ensure(source.snapshot[name + '@' + version] === packageDigest, 'Component outside snapshot')
  if (grant.releases) ensure(grant.releases.includes(packageDigest), 'Component release denied')
}

// A replayed observation may supply the next component's input. Nothing else
// in this graph may move its storage, feed it values or write through its ports.
export function checkpointSourceIssue(catalog, grant, resource, moves = {}) {
  const { id, package: name, bindings, provides } = resource
  if (
    !grant.checkpointSources?.includes(name) ||
    !grant.packages.includes(name) ||
    !grant.durableApply?.includes(name)
  )
    return 'Checkpoint source requires an explicit durableApply grant'
  if (Object.keys(bindings || {}).length) return 'Checkpoint source cannot have bindings'
  if (resource.transfer || Object.hasOwn(moves, id) || Object.values(moves).includes(id))
    return 'Checkpoint source cannot move or transfer'
  for (const ref of Object.values(provides || {})) {
    const cap = catalog.packages.get(ref)?.manifest
    if (cap?.kind !== 'Capability') return 'Unknown checkpoint source contract'
    for (const [action, spec] of Object.entries(cap.actions || {})) {
      const rule = cap.name + '#' + action
      if (grant.actions?.includes(rule) && (spec.effect === 'write' || !grant.readOnly?.includes(rule)))
        return 'Checkpoint source requires read-only actions'
    }
  }
}

export function checkCheckpointSource(catalog, grant, resource, moves) {
  const issue = checkpointSourceIssue(catalog, grant, resource, moves)
  if (issue) throw new Error(issue + ' for ' + resource.id)
}

function resolveInputs(values = {}, parent) {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => {
      if (v && typeof v === 'object' && Object.hasOwn(v, '$input')) {
        ensure(
          Object.keys(v).length === 1 && typeof v.$input === 'string' && Object.hasOwn(parent, v.$input),
          'Unknown or invalid parent input ' + v.$input,
        )
        return [k, parent[v.$input]]
      }
      return [k, v]
    }),
  )
}
export function compatible(expected, actual) {
  const [cap, range] = expected.split('@')
  const [name, version] = actual.split('@')
  return name === cap && semver.satisfies(version, range)
}

// Both the static transfer check and an authorized plan validate these contracts.
export function validateWorkflowMapping(rule, source, target) {
  if (rule.map) {
    ensure(source.type === 'object' && target.type === 'object', 'Workflow mapping requires objects')
    for (const [to, from] of Object.entries(rule.map)) {
      ensure(
        source.properties?.[from] && target.properties?.[to]?.type === source.properties[from].type,
        'Incompatible workflow mapping',
      )
    }
    for (const key of target.required || [])
      ensure(Object.hasOwn(rule.map, key), 'Missing workflow field ' + key)
  } else ensure(source.type === target.type, 'Workflow event and action types differ')
  for (const field of Object.keys(rule.when || {}))
    ensure(source.properties?.[field], 'Unknown workflow condition ' + field)
}

// Locally authored roots and registry blueprints go through the same expansion.
// An exported port is a reference to a leaf, so nesting adds no runtime proxy.
export async function compose(catalog, root, inputs = {}, locked, preferred) {
  validateManifest(root)
  ensure(root.kind === 'Blueprint', 'Root must be a Blueprint')
  // Match the exact prepared manifest bytes, independently of inputs and deployment state.
  const rootPins = dependencies(root)
  const blueprintSha256 = rootPins && sha(pretty(root))
  inspect(inputs)
  ensure(inputs && typeof inputs === 'object' && !Array.isArray(inputs), 'Expected object inputs')
  const { select: resolvePackage, selections } = resolver(catalog, locked, preferred)
  const moves = {},
    workflows = []
  const steps = [],
    providers = {},
    destinations = new Map()
  const lock = { apiVersion: 'orgkit/lock-v1', root: digest({ root, inputs }), selections, providers }
  if (locked !== undefined)
    ensure(
      locked?.apiVersion === lock.apiVersion && locked.root === lock.root,
      'Root or inputs differ from lock',
    )
  let count = 0

  async function expand(m, id, values, bindings, ancestors, inherited = []) {
    ensure(++count <= 256 && ancestors.length <= 24, 'Composition exceeds limits')
    const ref = m.name + '@' + m.version
    ensure(!ancestors.includes(ref), 'Recursive package cycle at ' + id + ' (' + ref + ')')
    const pins = id === '/' ? rootPins : dependencies(m)
    const scopes = pins ? [...inherited, pins] : inherited
    const select = (request) => resolvePackage(request, scopedSelection(scopes, request))
    const config = configure(m, values, id)
    for (const slot of Object.keys(bindings))
      ensure(Object.hasOwn(m.requires || {}, slot), id + ': unexpected binding ' + slot)
    for (const [slot, expected] of Object.entries(m.requires || {})) {
      const bound = bindings[slot]
      ensure(bound, id + ': missing binding ' + slot + ' (' + expected + ')')
      ensure(
        compatible(expected, bound.contract),
        `${id}.${slot} requires ${expected}, received ${bound.contract}`,
      )
    }
    const provides = m.provides || {}
    for (const offer of Object.values(provides))
      ensure(select(offer).kind === 'Capability', offer + ' is not a Capability')

    if (m.kind === 'Component') {
      const grant = await authorize(catalog, m.provider, m.name, id)
      checkComponent(catalog.policy, grant, m.name, m.version, catalog.packages.get(ref).sha256)
      // One provider can have many concrete targets. The shared provider pin
      // stays stable, while the per-resource pin binds its selected URL.
      providers[m.provider] = executionPin(catalog.policy.providers[m.provider])
      if (grant.destination) destinations.set(id, grant.destination)
      if (grant.connection) {
        lock.connections ??= {}
        lock.connections[id] = grant.connection
      }
      steps.push({
        id,
        package: m.name,
        version: m.version,
        provider: m.provider,
        ...(grant.connection ? { connection: grant.connection } : {}),
        ...(grant.durableApply?.includes(m.name) ? { durableApply: true } : {}),
        ...(grant.checkpointSources?.includes(m.name) ? { checkpointSource: true } : {}),
        inputs: config,
        bindings,
        provides,
      })
      return Object.fromEntries(
        Object.entries(provides).map(([port, contract]) => [port, { id, port, contract }]),
      )
    }
    ensure(m.kind === 'Blueprint', ref + ' cannot be instantiated')
    const active = new Set(),
      done = new Map()
    async function lookup(link) {
      const [node, port] = link.split('.')
      const outputs = node === '$parent' ? bindings : await visit(node)
      ensure(Object.hasOwn(outputs, port), id + ': unknown port ' + link)
      return outputs[port]
    }
    async function visit(key) {
      if (done.has(key)) return done.get(key)
      ensure(!active.has(key), id + ': dependency cycle through ' + key)
      ensure(Object.hasOwn(m.nodes, key), id + ': unknown node ' + key)
      active.add(key)
      const node = m.nodes[key]
      const child = select(node.use)
      const links = {}
      for (const [slot, link] of Object.entries(node.bindings || {})) links[slot] = await lookup(link)
      const path = id === '/' ? key : id + '/' + key
      const outputs = await expand(
        child,
        path,
        resolveInputs(node.inputs, config),
        links,
        [...ancestors, ref],
        scopes,
      )
      if (node.transfer) {
        const step = steps.find((s) => s.id === path)
        ensure(step && step.provides[node.transfer], 'Transfer requires a concrete provided port')
        step.transfer = node.transfer
      }
      active.delete(key)
      done.set(key, outputs)
      return outputs
    }
    for (const key of Object.keys(m.nodes).sort()) await visit(key)
    const prefix = id === '/' ? '' : id + '/'
    for (const [to, from] of Object.entries(m.moves || {})) {
      ensure(!moves[prefix + to] && to !== from, 'Ambiguous resource move')
      moves[prefix + to] = prefix + from
    }
    for (const [name, rule] of Object.entries(m.workflows || {})) {
      const endpoints = []
      for (const [route, kind] of [
        [rule.on, 'events'],
        [rule.invoke, 'actions'],
      ]) {
        const [node, port, op] = route.split('.')
        const bound = await lookup(node + '.' + port)
        const cap = select(bound.contract)
        ensure(Object.hasOwn(cap[kind] || {}, op), 'Unknown workflow port operation ' + route)
        const step = steps.find((s) => s.id === bound.id)
        if (kind === 'actions')
          ensure(
            catalog.policy.providers[step.provider].actions?.includes(cap.name + '#' + op),
            'Provider action denied',
          )
        endpoints.push({
          contract: bound.contract,
          provider: step.provider,
          package: step.package,
          version: step.version,
          adapter: providers[step.provider],
          ...(destinations.has(step.id) ? { destination: destinations.get(step.id) } : {}),
          inputs: digest(step.inputs),
        })
      }
      const source = select(endpoints[0].contract).events[rule.on.split('.')[2]]
      const target = select(endpoints[1].contract).actions[rule.invoke.split('.')[2]].input
      validateWorkflowMapping(rule, source, target)
      workflows.push({
        ...rule,
        name: prefix + name,
        on: prefix + rule.on,
        invoke: prefix + rule.invoke,
        endpoints,
      })
    }
    const outputs = {}
    for (const [port, link] of Object.entries(m.exports || {})) {
      const bound = await lookup(link)
      ensure(
        bound.contract === provides[port],
        id + ' exports ' + port + ' as ' + provides[port] + ' but got ' + bound.contract,
      )
      outputs[port] = bound
      if (id !== '/') {
        const step = steps.find((s) => s.id === bound.id)
        ;(step.aliases ??= []).unshift({ id, port, target: bound.port })
      }
    }
    if (pins)
      ensure(
        pins.used.size === Object.keys(pins.selections).length,
        'Unused blueprint dependency pin in ' + ref,
      )
    return outputs
  }
  const outputs = await expand(root, '/', inputs, {}, [])
  const ids = new Set(steps.map((s) => s.id))
  const sources = new Set()
  for (const [to, from] of Object.entries(moves)) {
    ensure(
      ids.has(to) && !ids.has(from) && !sources.has(from),
      'Invalid or ambiguous move ' + from + ' to ' + to,
    )
    sources.add(from)
  }
  for (const step of steps) {
    const grant = catalog.policy.providers[step.provider]
    if (step.checkpointSource) checkCheckpointSource(catalog, grant, step, moves)
    const { flows } = grant
    for (const source of Object.values(step.bindings))
      if (flows)
        ensure(
          flows.some((ref) => compatible(ref, source.contract)),
          'Data flow denied ' + source.contract,
        )
  }
  if (locked)
    ensure(isDeepStrictEqual(lock, locked), 'Lock does not match resolved packages or providers')
  return { steps, outputs, lock, moves, workflows, ...(blueprintSha256 ? { blueprintSha256 } : {}) }
}
