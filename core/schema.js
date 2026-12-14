import Ajv from 'ajv/dist/2020.js'
import { serviceURL } from './http.js'
import { ensure, inspect, read, sha } from './io.js'

const ajv = new Ajv({ strict: true, strictRequired: false, ownProperties: true, addUsedSchema: false })
const manifest = await read(new URL('../spec/manifest.schema.json', import.meta.url))
const policy = ajv.compile(await read(new URL('../spec/policy.schema.json', import.meta.url)))
const checks = new Map(
  manifest.oneOf.map((branch) => [
    branch.$ref.split('/').pop(),
    ajv.compile({ $defs: manifest.$defs, ...branch }),
  ]),
)
// Catalog refreshes parse new objects even when the signed bytes have not
// changed. Reuse compiled checks by value and bound the working set.
const cache = new Map()
let bytesCached = 0

function validate(check, value, label) {
  if (!check(value)) throw new Error(label + ' ' + ajv.errorsText(check.errors, { dataVar: '' }))
  return value
}

function canonicalDestination(value) {
  try {
    return serviceURL(value).href === value
  } catch {
    // URL parse errors can retain the original input, including credentials.
    return false
  }
}

function validateMigrationRoutes(grant, packages) {
  const contracts = new Set(grant.migrate)
  const durable = new Set(grant.durableApply)
  const permitted = (ref) => {
    const [name] = ref.split('@')
    return packages.has(name) && durable.has(name)
  }
  for (const { contract, from, to } of grant.migrationRoutes) {
    ensure(from !== to, 'Migration route requires distinct component releases')
    ensure(contracts.has(contract), 'Migration route contract outside migrate grant')
    ensure(
      permitted(from) || permitted(to),
      'Migration route requires an endpoint in both packages and durableApply',
    )
  }
}

export function validatePolicy(value) {
  const parsed = validate(policy, inspect(value), 'Operator policy')
  let assignments = 0
  for (const source of Object.values(parsed.behaviorSuites || {})) {
    assignments += source.outputs ? Object.keys(source.outputs).length : 1
    ensure(assignments <= 256, 'Too many approved behavior suites')
  }
  for (const grant of Object.values(parsed.providers)) {
    if (!grant.connections && !grant.migrationRoutes?.length && !grant.checkpointSources?.length)
      continue
    const packages = new Set(grant.packages)
    if (grant.checkpointSources?.length) {
      ensure(grant.runner !== 'remote' || grant.workerPin, 'Remote checkpoint source requires workerPin')
      const durable = new Set(grant.durableApply)
      for (const name of grant.checkpointSources)
        ensure(
          packages.has(name) && durable.has(name),
          'Checkpoint source must be in both packages and durableApply',
        )
    }
    if (grant.migrationRoutes?.length) validateMigrationRoutes(grant, packages)
    for (const connection of Object.values(grant.connections || {})) {
      ensure(packages.has(connection.package), 'Connection package outside provider grant')
      if (connection.destination !== undefined)
        ensure(canonicalDestination(connection.destination), 'Invalid connection destination')
      const aliases = new Set()
      for (const group of [connection.secrets, connection.secretFiles, connection.paths])
        for (const alias of Object.keys(group || {})) {
          ensure(!aliases.has(alias), 'Duplicate connection secret alias')
          aliases.add(alias)
        }
    }
  }
  for (const [ns, s] of Object.entries(parsed.sources)) {
    ensure(
      Object.keys(s.snapshot || {}).every((ref) => ref.startsWith(ns + '/')),
      'Snapshot namespace mismatch',
    )
    if (s.transition) {
      const { publicKey, fingerprint, until, releases } = s.transition
      ensure(
        publicKey !== s.publicKey && fingerprint !== s.fingerprint,
        'Expected distinct publisher keys',
      )
      const time = Date.parse(until)
      ensure(
        Number.isFinite(time) &&
          new Date(time).toISOString() === (until.includes('.') ? until : until.slice(0, -1) + '.000Z'),
        'Invalid publisher transition deadline',
      )
      for (const [ref, hash] of Object.entries(releases))
        ensure(s.snapshot[ref] === hash, 'Transition release outside snapshot ' + ref)
    }
  }
  return parsed
}

// A bounded structural profile keeps remote references, custom code and regexes
// out of publisher-controlled schemas. The full vocabulary is in docs/spec.md.
function checkDepth(schema, depth = 0) {
  ensure(depth <= 10, 'Value schema exceeds maximum depth 10')
  if (schema.items) checkDepth(schema.items, depth + 1)
  for (const child of Object.values(schema.properties || {})) checkDepth(child, depth + 1)
}
function compile(schema) {
  const key = JSON.stringify(schema)
  if (cache.has(key)) {
    const check = cache.get(key)
    cache.delete(key)
    cache.set(key, check)
    return check
  }
  checkDepth(schema)
  let check
  try {
    check = ajv.compile(schema)
  } finally {
    ajv.removeSchema(schema)
  }
  const size = Buffer.byteLength(key)
  while (cache.size && (cache.size >= 128 || bytesCached + size > 2 * 1024 * 1024)) {
    const oldest = cache.keys().next().value
    cache.delete(oldest)
    bytesCached -= Buffer.byteLength(oldest)
  }
  cache.set(key, check)
  bytesCached += size
  return check
}
export function conform(schema, value, label) {
  return validate(compile(schema), value, label)
}

// A signed capability may describe a private transfer representation separately
// from its ordinary port value. The latter remains the default for v1 providers.
export function conformSnapshot(capability, snapshot) {
  const profile = capability.metadata?.['orgkit.snapshot']
  ensure(capability.kind === 'Capability', 'Expected a migration capability')
  return conform(profile ? profile.schema : capability.schema, snapshot, 'Migration snapshot')
}

export function validateManifest(m) {
  inspect(m)
  const check = checks.get(m?.kind)
  ensure(check, 'Expected Capability, Component or Blueprint')
  validate(check, m, m.name || m.kind)
  if (m.kind === 'Adapter') {
    const bytes = Buffer.from(m.content, 'base64')
    ensure(
      bytes.length && bytes.toString('base64') === m.content && sha(bytes) === m.sha256,
      'Invalid adapter content or digest',
    )
  } else if (m.kind === 'Capability') {
    compile(m.schema)
    if (m.metadata?.['orgkit.snapshot']) compile(m.metadata['orgkit.snapshot'].schema)
    for (const op of Object.values(m.actions || {})) {
      compile(op.input)
      compile(op.output)
      for (const example of op.examples || []) {
        conform(op.input, example.input, 'Contract example input')
        conform(op.output, example.expected, 'Contract example expectation')
      }
    }
    for (const schema of Object.values(m.events || {})) compile(schema)
  } else {
    if (m.inputs) {
      compile(m.inputs)
      for (const [k, s] of Object.entries(m.inputs.properties || {})) {
        if (Object.hasOwn(s, 'default')) conform(s, s.default, 'Default for ' + k)
      }
    }
    if (m.kind === 'Blueprint') {
      const provided = Object.keys(m.provides || {}).sort()
      ensure(
        JSON.stringify(provided) === JSON.stringify(Object.keys(m.exports || {}).sort()),
        m.name + ': exports must match provided ports',
      )
    }
  }
  return m
}
export function configure(m, values, where) {
  const inputs = { ...values }
  if (!m.inputs) {
    ensure(!Object.keys(inputs).length, where + ': no inputs allowed')
    return inputs
  }
  for (const [key, s] of Object.entries(m.inputs.properties || {})) {
    if (!Object.hasOwn(inputs, key) && Object.hasOwn(s, 'default')) inputs[key] = s.default
  }
  return conform(m.inputs, inputs, where + ' inputs')
}
