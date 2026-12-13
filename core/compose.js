import semver from 'semver'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { digest, ensure, inspect, sha } from './io.js'
import { validateManifest, configure } from './schema.js'
import { resolver } from './registry.js'
import { serviceURL, secret } from './http.js'

export async function authorize(catalog, provider, name) {
  const grant = catalog.policy.providers[provider]
  ensure(grant?.packages.includes(name), 'Provider denied: ' + provider + ' for ' + name)
  if (grant.runner === 'remote') {
    serviceURL(grant.endpoint)
    secret(grant.tokenEnv)
    return grant
  }
  ensure(!grant.secrets || grant.runner !== 'wasm', 'Wasm providers cannot access secrets')
  for (const name of Object.values(grant.secrets || {}))
    ensure(process.env[name], 'Missing adapter secret ' + name)
  const file = resolve(catalog.base, grant.file)
  ensure(sha(await readFile(file)) === grant.sha256, 'Provider digest mismatch: ' + provider)
  return { ...grant, file }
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

// Locally authored roots and registry blueprints go through the same expansion.
// An exported port is a reference to a leaf, so nesting adds no runtime proxy.
export async function compose(catalog, root, inputs = {}, locked) {
  validateManifest(root)
  ensure(root.kind === 'Blueprint', 'Root must be a Blueprint')
  inspect(inputs)
  ensure(inputs && typeof inputs === 'object' && !Array.isArray(inputs), 'Expected object inputs')
  const { select, selections } = resolver(catalog, locked)
  const steps = [],
    providers = {}
  const lock = { apiVersion: 'orgkit/lock-v1', root: digest({ root, inputs }), selections, providers }
  if (locked !== undefined)
    ensure(
      locked?.apiVersion === lock.apiVersion && locked.root === lock.root,
      'Root or inputs differ from lock',
    )
  let count = 0

  async function expand(m, id, values, bindings, ancestors) {
    ensure(++count <= 256 && ancestors.length <= 24, 'Composition exceeds limits')
    const ref = m.name + '@' + m.version
    ensure(!ancestors.includes(ref), 'Recursive package cycle at ' + id + ' (' + ref + ')')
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
      const grant = await authorize(catalog, m.provider, m.name)
      providers[m.provider] =
        grant.runner === 'remote' ? digest([grant.endpoint, grant.sha256]) : grant.sha256
      steps.push({
        id,
        package: m.name,
        version: m.version,
        provider: m.provider,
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
      const outputs = await expand(child, path, resolveInputs(node.inputs, config), links, [
        ...ancestors,
        ref,
      ])
      active.delete(key)
      done.set(key, outputs)
      return outputs
    }
    for (const key of Object.keys(m.nodes).sort()) await visit(key)
    const outputs = {}
    for (const [port, link] of Object.entries(m.exports || {})) {
      const bound = await lookup(link)
      ensure(
        bound.contract === provides[port],
        id + ' exports ' + port + ' as ' + provides[port] + ' but got ' + bound.contract,
      )
      outputs[port] = bound
    }
    return outputs
  }
  const outputs = await expand(root, '/', inputs, {}, [])
  if (locked)
    ensure(isDeepStrictEqual(lock, locked), 'Lock does not match resolved packages or providers')
  return { steps, outputs, lock }
}
