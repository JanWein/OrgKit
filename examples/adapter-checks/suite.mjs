// SPDX-License-Identifier: MIT
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const slug = /^[a-z][a-z0-9-]{0,47}$/
const sha = /^[a-f0-9]{64}$/
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value)
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function check(condition, message) {
  if (!condition) throw new Error('Invalid adapter check suite: ' + message)
}

function fields(value, ...keys) {
  check(
    object(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key)),
    'missing or unexpected fields',
  )
}

function unique(ids, id) {
  check(matches(slug, id) && !ids.has(id), 'invalid or duplicate ID')
  ids.add(id)
}

// Only v2 expected invoke outputs interpret markers. Never substitute values
// into requests, or assume two adapters use the same receipt format.
function expand(value, resolve) {
  if (Array.isArray(value)) return value.map((item) => expand(item, resolve))
  if (!object(value)) return value
  if (Object.hasOwn(value, '$receipt')) {
    fields(value, '$receipt')
    return resolve(value.$receipt)
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v, resolve)]))
}

function registerOutput(step, action, receipts, outputs, compile) {
  const { request, expect, id } = step
  const schema = compile(action.output)
  if (action.effect === 'write') {
    fields(expect.output, '$receipt')
    const ref = expect.output.$receipt
    const first = receipts.deliveries.get(request.delivery)
    if (first) {
      check(
        ref === first.id && isDeepStrictEqual(request, first.request),
        'retry must match the first write',
      )
    } else {
      check(ref === id, 'a write must name its own receipt')
      receipts.deliveries.set(request.delivery, step)
      receipts.ports.set(id, request.port)
    }
    // Step IDs are the public example values checked at planning time.
    // Actual values must independently satisfy the same schema.
    check(schema(ref), 'receipt outside reviewed schema')
    outputs.set(step, (value, captured) => {
      if (typeof value !== 'string' || !value.trim() || [...value].length > 400 || !schema(value))
        return false
      if (first) return captured.get(ref) === value
      if ([...captured.values()].includes(value)) return false
      captured.set(id, value)
      return true
    })
  } else {
    const example = expand(expect.output, (ref) => {
      check(
        receipts.ports.get(ref) === request.port && receipts.ports.has(ref),
        'unknown receipt on this port',
      )
      return ref
    })
    check(schema(example), 'value outside reviewed schema')
    outputs.set(
      step,
      (value, captured) =>
        schema(value) &&
        isDeepStrictEqual(
          value,
          expand(expect.output, (ref) => captured.get(ref)),
        ),
    )
  }
}

// The caller supplies the same starter files that passed review-adapter.
// The suite can select reviewed ports, but cannot supply schemas or code.
export function validateSuite(suite, review, contracts, component, runtime, outputs = new Map()) {
  fields(suite, 'apiVersion', 'requires', 'provides', 'cases')
  const receiptsV2 = suite.apiVersion === 'orgkit/adapter-checks-v2'
  check(receiptsV2 || suite.apiVersion === 'orgkit/adapter-checks-v1', 'unsupported apiVersion')
  check(
    Array.isArray(suite.cases) && suite.cases.length >= 1 && suite.cases.length <= 16,
    'expected 1–16 cases',
  )

  function ports(side) {
    const reviewed = review[side]
    check(object(reviewed) && isDeepStrictEqual(reviewed, contracts[side]), 'starter contract mismatch')
    const names = Object.keys(reviewed)
    fields(suite[side], ...names)
    fields(component[side] ?? {}, ...names)
    const result = new Map()
    for (const name of names) {
      const { request, ref, sha256, signer } = reviewed[name]
      const pin = suite[side][name]
      fields(pin, 'ref', 'sha256', 'signer')
      check(
        component[side][name] === request &&
          matches(sha, sha256) &&
          matches(sha, signer) &&
          isDeepStrictEqual(pin, { ref, sha256, signer }),
        'contract pin mismatch',
      )
      const cap = contracts.definitions[ref]
      check(
        cap?.kind === 'Capability' && ref === cap.name + '@' + cap.version,
        'missing contract definition',
      )
      result.set(name, cap)
    }
    return result
  }
  const required = ports('requires')
  const provided = ports('provides')
  check(typeof runtime === 'string' && isAbsolute(runtime), 'absolute runtime path required')
  const Ajv = createRequire(join(runtime, 'package.json'))('ajv/dist/2020')
  const ajv = new Ajv({ strict: true, strictRequired: false, ownProperties: true, addUsedSchema: false })
  const conform = (schema, value) => check(ajv.compile(schema)(value), 'value outside reviewed schema')
  function values(map, data) {
    fields(data, ...map.keys())
    for (const [name, cap] of map) conform(cap.schema, data[name])
  }
  function member(port, kind, name) {
    const entries = provided.get(port)?.[kind]
    check(
      typeof name === 'string' && entries && Object.hasOwn(entries, name),
      'undeclared action or event',
    )
    return entries[name]
  }

  const operations = new Map()
  function apply(request, expect) {
    fields(request, 'op', 'operationId', 'inputs', 'dependencies')
    const { operationId, inputs, dependencies } = request
    check(matches(uuid, operationId), 'invalid operationId')
    check(
      !operations.has(operationId) || isDeepStrictEqual(operations.get(operationId), request),
      'operationId reused with a different request',
    )
    operations.set(operationId, request)
    if (component.inputs) conform(component.inputs, inputs)
    else fields(inputs)
    values(required, dependencies)
    fields(expect, 'outputs', 'events')
    values(provided, expect.outputs)
    check(Array.isArray(expect.events) && expect.events.length <= 100, 'expected up to 100 events')
    for (const event of expect.events) {
      fields(event, 'port', 'event', 'data')
      conform(member(event.port, 'events', event.event), event.data)
    }
  }

  function invoke(step, receipts) {
    const { request, expect, reject } = step
    const supplied = Object.hasOwn(request, 'delivery')
    fields(request, 'op', 'port', 'action', 'input', ...(supplied ? ['delivery'] : []))
    const action = member(request.port, 'actions', request.action)
    check(action.effect === 'read' || action.effect === 'write', 'unclassified action')
    if (supplied) check(action.effect === 'write' && matches(sha, request.delivery), 'invalid delivery')
    else check(action.effect === 'read' || reject, 'successful write requires delivery')
    conform(action.input, request.input)
    if (!reject) {
      fields(expect, 'output')
      if (receiptsV2) registerOutput(step, action, receipts, outputs, (schema) => ajv.compile(schema))
      else conform(action.output, expect.output)
    }
  }

  const cases = new Set()
  let total = 0
  for (const item of suite.cases) {
    fields(item, 'id', 'steps')
    unique(cases, item.id)
    const { steps } = item
    check(Array.isArray(steps) && steps.length >= 3, 'expected apply and two destroys')
    total += steps.length
    check(total <= 64, 'more than 64 steps')
    const ids = new Set()
    const receipts = { deliveries: new Map(), ports: new Map() }
    for (const [index, step] of steps.entries()) {
      const reject = step?.reject === true
      fields(step, 'id', 'request', reject ? 'reject' : 'expect')
      unique(ids, step.id)
      const { request, expect } = step
      check(object(request) && (!reject || request.op === 'invoke'), 'only invoke may reject')
      const { op } = request
      check(index !== 0 || op === 'apply', 'first step must apply')
      const ending = index >= steps.length - 2
      check(ending === (op === 'destroy'), 'end with exactly two destroys')
      if (op === 'apply') apply(request, expect)
      else if (op === 'invoke') invoke(step, receipts)
      else if (op === 'status') {
        fields(request, 'op')
        fields(expect, 'healthy')
        check(expect.healthy === true, 'status must expect healthy')
      } else {
        check(op === 'destroy', 'unsupported operation')
        fields(request, 'op')
        fields(expect)
      }
    }
  }
  return suite
}
