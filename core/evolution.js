import { isDeepStrictEqual as equal } from 'node:util'
import semver from 'semver'
import { behaviorSchema } from './behavior.js'
import { ensure, inspect, MAX_BYTES } from './io.js'
import { conform, validateManifest } from './schema.js'

const levels = ['breaking', 'review', 'additive']
const limit = 32
const union = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
const pointer = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1')

function accepts(schema, value) {
  try {
    conform(schema, value, 'Contract value')
    return true
  } catch {
    return false
  }
}

function bounds(schema) {
  switch (schema.type) {
    case 'string':
      return [schema.minLength ?? 0, schema.maxLength ?? Infinity]
    case 'array':
      return [schema.minItems ?? 0, schema.maxItems ?? Infinity]
    case 'integer':
      return [Math.ceil(schema.minimum ?? -Infinity), Math.floor(schema.maximum ?? Infinity)]
    default:
      return [schema.minimum ?? -Infinity, schema.maximum ?? Infinity]
  }
}

// Prove inclusion in one direction for the structural profile in docs/spec.md.
// Requests come from the old caller. Results and events come from the new provider.
function shape(source, target, path, input, note) {
  if (equal(source, target)) return
  const reason = input
    ? 'An existing request may be rejected'
    : 'An existing consumer may reject this value'
  const risk = (at, why) => note('breaking', at, reason + ' · ' + why)
  for (const key of ['title', 'description', 'default'])
    if (!equal(source[key], target[key]))
      note('review', path + '/' + key, 'Check the changed annotation or default with the domain owner')
  const [lo, hi] = bounds(source)
  const [min, max] = bounds(target)
  if (lo > hi || min > max)
    return note('review', path, 'Conflicting bounds need correction before comparison')
  if (source.enum || target.enum) {
    // Enum choices can themselves be invalid under the surrounding type and bounds.
    const choices = source.enum || { boolean: [true, false], null: [null] }[source.type]
    if (!choices)
      return note('review', path + '/enum', 'Check the unrestricted values against the enumeration')
    const values = choices.filter((v) => accepts(source, v))
    if (!values.length)
      return note('review', path + '/enum', 'No usable source value in the enumeration')
    if (values.some((v) => !accepts(target, v))) return risk(path + '/enum', 'excluded choice')
    if (!equal(source.enum, target.enum) || source.type !== target.type || lo !== min || hi !== max)
      note('additive', path, 'The receiving schema accepts the enumerated values')
    return
  }
  if (source.type !== target.type) {
    if (source.type !== 'integer' || target.type !== 'number')
      return risk(path + '/type', 'changed type')
    note('additive', path + '/type', 'The receiving number type accepts integers')
  }
  if (lo < min || hi > max) risk(path, 'range or length outside prior guarantees')
  else if (lo !== min || hi !== max) note('additive', path, 'Values fit the receiving bounds')

  if (source.type === 'array') {
    if (hi === 0 && !equal(source.items, target.items))
      return note('review', path + '/items', 'Only empty arrays are allowed by the sending schema')
    if (source.items && target.items) shape(source.items, target.items, path + '/items', input, note)
    else if (target.items) risk(path + '/items', 'previously unconstrained items')
    else if (source.items) note('additive', path + '/items', 'The receiving array accepts any item')
  }
  if (source.type !== 'object') return
  const required = new Set(source.required || [])
  const needed = new Set(target.required || [])
  const from = source.properties || {}
  const to = target.properties || {}
  const open = source.additionalProperties !== false
  const permitsExtras = target.additionalProperties !== false
  if (open && !permitsExtras) risk(path + '/additionalProperties', 'unknown fields are forbidden')
  if (!open && permitsExtras)
    note('additive', path + '/additionalProperties', 'Extra fields are accepted')
  for (const key of needed)
    if (!required.has(key)) risk(path + '/required', 'missing guarantee for ' + key)
  for (const key of required)
    if (!needed.has(key))
      note(
        'additive',
        path + '/required',
        (input ? 'Caller may omit field · ' : 'Provider guarantees field · ') + key,
      )
  for (const key of union(from, to)) {
    const field = path + '/properties/' + pointer(key)
    if (!Object.hasOwn(from, key)) {
      if (open) risk(field, 'unknown field now has constraints')
      else if (!input) note('review', field, 'A previously documented result field disappeared')
      else note('additive', field, 'New request field')
    } else if (!Object.hasOwn(to, key)) {
      if (!permitsExtras) risk(field, 'field excluded from a closed record')
      else if (input) note('review', field, 'A documented request field has lost its definition')
      else note('additive', field, 'New result field allowed by an open record')
    } else shape(from[key], to[key], field, input, note)
  }
}

function compareOperations(before, after, key, note) {
  const prior = before[key] || {}
  const next = after[key] || {}
  for (const id of union(prior, next)) {
    const path = '/' + key + '/' + id
    const old = prior[id],
      current = next[id]
    if (key === 'actions' && current?.examples?.length && current.effect !== 'read')
      note(
        'review',
        path + '/examples',
        'The lifecycle verifier requires an explicitly read-only action',
      )
    if (!old) note('additive', path, 'New ' + (key === 'events' ? 'event' : 'action'))
    else if (!current) note('breaking', path, 'Existing declaration removed')
    else if (key === 'events') shape(current, old, path, false, note)
    else {
      if (old.effect !== current.effect) {
        const newlyRead = old.effect === undefined && current.effect === 'read'
        note(
          newlyRead ? 'review' : 'breaking',
          path + '/effect',
          'Check changed side effects and read-only grants',
        )
      }
      if (old.description !== current.description)
        note('review', path + '/description', 'Check the intended action semantics')
      if (!equal(old.examples, current.examples))
        note(
          'review',
          path + '/examples',
          'Compare example requests, expected results and repeat checks',
        )
      shape(old.input, current.input, path + '/input', true, note)
      shape(current.output, old.output, path + '/output', false, note)
    }
  }
}

// Values with fixtures need a real harness. Literal vectors must still fit a
// revised contract even if the publisher left the suite itself unchanged.
function hasFixture(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    (Object.hasOwn(value, '$fixture') || Object.values(value).some(hasFixture))
  )
}

function compareMetadata(before, after, note) {
  const old = before.metadata || {}
  const current = after.metadata || {}
  const key = 'orgkit.behavior'
  const path = '/metadata/' + key
  if (!equal(old[key], current[key])) {
    note('review', path, 'Behavior checks changed. Exercise both releases with the same fixtures')
  }
  for (const item of [before, after]) {
    const suite = item.metadata?.[key]
    if (suite === undefined) continue
    if (Buffer.byteLength(JSON.stringify(suite)) > 65536 || !behaviorSchema.safeParse(suite).success) {
      note('review', path, 'Invalid or oversized behavior suite in ' + item.version)
      continue
    }
    const ids = new Set()
    for (const [i, scenario] of suite.cases.entries()) {
      const position = path + '/cases/' + i
      if (ids.has(scenario.id)) note('review', position, 'Duplicate behavior case ID in ' + item.version)
      ids.add(scenario.id)
      const check = (schema, value, field) => {
        if (!hasFixture(value) && !accepts(schema, value))
          note('review', position + '/' + field, 'Literal behavior value conflicts with ' + item.version)
      }
      check(item.schema, scenario.expected, 'expected')
      for (const [j, read] of (scenario.reads || []).entries()) {
        const op = item.actions?.[read.action]
        if (op?.effect !== 'read')
          note('review', position + '/reads/' + j, 'Unknown or non-read action in ' + item.version)
        else {
          check(op.input, read.input, 'reads/' + j + '/input')
          check(op.output, read.expected, 'reads/' + j + '/expected')
        }
      }
      for (const [j, event] of (scenario.events || []).entries()) {
        const schema = item.events?.[event.event]
        if (!schema)
          note('review', position + '/events/' + j, 'Unknown behavior event in ' + item.version)
        else check(schema, event.data, 'events/' + j + '/data')
      }
    }
  }
  const snapshot = 'orgkit.snapshot'
  if (!equal(old[snapshot], current[snapshot]))
    note(
      'breaking',
      '/metadata/' + snapshot,
      'Transfer representation changed. Review export, import and readback on both implementations',
    )
  for (const field of union(old, current))
    if (field !== key && field !== snapshot && !equal(old[field], current[field]))
      note(
        'review',
        '/metadata/' + pointer(field),
        'Review meaning, ownership and migration conventions',
      )
}

export function compareCapabilities(before, after) {
  for (const manifest of [before, after]) {
    ensure(manifest?.kind === 'Capability', 'Expected two Capability manifests')
    ensure(Buffer.byteLength(JSON.stringify(inspect(manifest))) <= MAX_BYTES, 'Capability exceeds 1 MiB')
    validateManifest(manifest)
  }
  ensure(before.name === after.name, 'Compare releases of the same capability')
  const counts = { additive: 0, review: 0, breaking: 0 }
  const buckets = { additive: [], review: [], breaking: [] }
  function note(level, path, message) {
    counts[level]++
    if (buckets[level].length < limit)
      buckets[level].push({ level, path: path.slice(0, 256), message: message.slice(0, 192) })
  }
  for (const key of ['title', 'description'])
    if (before[key] !== after[key]) note('review', '/' + key, 'Review the revised contract meaning')
  shape(after.schema, before.schema, '/schema', false, note)
  compareOperations(before, after, 'actions', note)
  compareOperations(before, after, 'events', note)
  compareMetadata(before, after, note)
  const impact = levels.find((level) => counts[level]) || 'unchanged'
  const minimumBump = { breaking: 'major', review: 'review', additive: 'minor', unchanged: 'patch' }[
    impact
  ]
  const from = semver.parse(before.version)
  const to = semver.parse(after.version)
  let version = 'sufficient'
  if (!semver.gt(to, from)) version = 'insufficient'
  else if (!from.major) version = 'review'
  else if (to.major === from.major && (counts.breaking || (counts.additive && to.minor === from.minor)))
    version = 'insufficient'
  else if (impact === 'review') version = 'review'
  return {
    name: before.name,
    before: before.version,
    after: after.version,
    impact,
    version,
    minimumBump,
    counts,
    findings: levels.flatMap((level) => buckets[level]).slice(0, limit),
    truncated: Object.values(counts).reduce((a, b) => a + b, 0) > limit,
  }
}
