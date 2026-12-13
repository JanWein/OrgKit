import Ajv from 'ajv/dist/2020.js'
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
const cache = new WeakMap()

function validate(check, value, label) {
  if (!check(value)) throw new Error(label + ' ' + ajv.errorsText(check.errors, { dataVar: '' }))
  return value
}

export function validatePolicy(value) {
  return validate(policy, inspect(value), 'Operator policy')
}

// A bounded structural profile keeps remote references, custom code and regexes
// out of publisher-controlled schemas. The full vocabulary is in docs/spec.md.
function checkDepth(schema, depth = 0) {
  ensure(depth <= 10, 'Value schema exceeds maximum depth 10')
  if (schema.items) checkDepth(schema.items, depth + 1)
  for (const child of Object.values(schema.properties || {})) checkDepth(child, depth + 1)
}
function compile(schema) {
  if (!cache.has(schema)) {
    checkDepth(schema)
    cache.set(schema, ajv.compile(schema))
    // Let long-running Studio sessions release old registry snapshots.
    ajv.removeSchema(schema)
  }
  return cache.get(schema)
}
export function conform(schema, value, label) {
  return validate(compile(schema), value, label)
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
