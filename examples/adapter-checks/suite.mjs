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

// The caller supplies the same starter files that passed review-adapter.
// The suite can select reviewed ports, but cannot supply schemas or code.
export function validateSuite(suite, review, contracts, component, runtime) {
  fields(suite, 'apiVersion', 'requires', 'provides', 'cases')
  check(suite.apiVersion === 'orgkit/adapter-checks-v1', 'unsupported apiVersion')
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

  function invoke(request, expect, reject) {
    const supplied = Object.hasOwn(request, 'delivery')
    fields(request, 'op', 'port', 'action', 'input', ...(supplied ? ['delivery'] : []))
    const action = member(request.port, 'actions', request.action)
    check(action.effect === 'read' || action.effect === 'write', 'unclassified action')
    if (supplied) check(action.effect === 'write' && matches(sha, request.delivery), 'invalid delivery')
    else check(action.effect === 'read' || reject, 'successful write requires delivery')
    conform(action.input, request.input)
    if (!reject) {
      fields(expect, 'output')
      conform(action.output, expect.output)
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
      else if (op === 'invoke') invoke(request, expect, reject)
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
