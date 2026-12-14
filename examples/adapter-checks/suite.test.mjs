// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtime } from './checks.mjs'
import { validateSuite } from './suite.mjs'

const head = { ref: 'example/revision@1.2.0', sha256: 'a'.repeat(64), signer: 'b'.repeat(64) }
const queue = { ref: 'example/queue@1.0.0', sha256: 'c'.repeat(64), signer: 'd'.repeat(64) }
const component = {
  requires: { head: 'example/revision@^1.0.0' },
  provides: { queue: queue.ref },
}
const review = {
  requires: { head: { ...head, request: component.requires.head } },
  provides: { queue: { ...queue, request: queue.ref } },
}
const count = { type: 'integer', minimum: 0 }
const revision = { type: 'string', minLength: 2 }
const contracts = {
  ...review,
  definitions: {
    [head.ref]: { kind: 'Capability', name: 'example/revision', version: '1.2.0', schema: revision },
    [queue.ref]: {
      kind: 'Capability',
      name: 'example/queue',
      version: '1.0.0',
      schema: count,
      actions: {
        open: { effect: 'write', input: revision, output: count },
        count: { effect: 'read', input: { type: 'null' }, output: count },
        unknown: { input: revision, output: count },
      },
      events: { created: count },
    },
  },
}

function fixture() {
  const apply = {
    id: 'configure',
    request: {
      op: 'apply',
      operationId: '00000000-0000-4000-8000-000000000001',
      inputs: {},
      dependencies: { head: 'aa' },
    },
    expect: { outputs: { queue: 0 }, events: [] },
  }
  const open = { op: 'invoke', port: 'queue', action: 'open', input: 'aa' }
  const steps = [
    apply,
    { id: 'no-delivery', request: open, reject: true },
    { id: 'write', request: { ...open, delivery: 'e'.repeat(64) }, expect: { output: 1 } },
    {
      id: 'read',
      request: { op: 'invoke', port: 'queue', action: 'count', input: null },
      expect: { output: 1 },
    },
    { id: 'replay', ...structuredClone({ request: apply.request, expect: apply.expect }) },
    {
      id: 'publish',
      request: {
        ...structuredClone(apply.request),
        operationId: '00000000-0000-4000-8000-000000000002',
      },
      expect: { outputs: { queue: 1 }, events: [{ port: 'queue', event: 'created', data: 1 }] },
    },
    { id: 'healthy', request: { op: 'status' }, expect: { healthy: true } },
    { id: 'disconnect', request: { op: 'destroy' }, expect: {} },
    { id: 'repeat', request: { op: 'destroy' }, expect: {} },
  ]
  return {
    apiVersion: 'orgkit/adapter-checks-v1',
    requires: { head: { ...head } },
    provides: { queue: { ...queue } },
    cases: [{ id: 'sample', steps }],
  }
}

const validate = (suite) => validateSuite(suite, review, contracts, component, runtime)
function rejects(...edits) {
  for (const edit of edits) {
    const suite = fixture()
    edit(suite.cases[0].steps, suite)
    assert.throws(() => validate(suite), /Invalid adapter check suite/, String(edit))
  }
}

test('validates the original JSON without mutating cases, pins or requests', () => {
  const suite = fixture()
  const original = structuredClone(suite)
  assert.equal(validate(suite), suite)
  assert.deepEqual(suite, original)
  assert.throws(() => validateSuite(suite, review, contracts, component, '.'), /absolute runtime/)
})

test('both sides require exact reviewed pins, including ranges resolved at review', () => {
  rejects(
    (_, s) => delete s.requires.head,
    (_, s) => (s.requires.extra = s.requires.head),
    (_, s) => (s.provides.queue.request = queue.ref),
    (_, s) => (s.requires.head.ref = component.requires.head),
    (_, s) => (s.requires.head.sha256 = queue.sha256),
    (_, s) => (s.provides.queue.signer = head.signer),
    (_, s) => (s.provides.queue.ref = head.ref),
  )
  const altered = structuredClone(contracts)
  altered.requires.head.request = head.ref
  assert.throws(() => validateSuite(fixture(), review, altered, component, runtime), /contract mismatch/)
})

test('bounds cases and steps globally, keeping step IDs local to a case', () => {
  const suite = fixture()
  const original = suite.cases[0].steps
  suite.cases = Array.from({ length: 16 }, (_, n) => ({
    id: 'scenario-' + n,
    steps: structuredClone([original[0], ...original.slice(-3)]),
  }))
  assert.equal(validate(suite), suite)
  suite.cases[0].steps.splice(1, 0, original[2])
  assert.throws(() => validate(suite), /64 steps/)
  suite.cases.push({ id: 'extra', steps: original })
  assert.throws(() => validate(suite), /16 cases/)
  rejects(
    (_, s) => (s.cases = []),
    (_, s) => s.cases.push(structuredClone(s.cases[0])),
    (_, s) => (s.cases[0].id = 'Upper'),
    (steps) => (steps[1].id = steps[0].id),
    (steps) => (steps[1].id = 'a'.repeat(49)),
    (steps) => (steps[1].id = ['coerced']),
  )
})

test('rejects unknown fields and enforces a successful apply and two final destroys', () => {
  rejects(
    (_, s) => (s.apiVersion = 'orgkit/adapter-checks-v2'),
    (_, s) => (s.runtime = '/tmp'),
    (_, s) => (s.cases[0].extra = true),
    (steps) => (steps[0].command = 'extra'),
    (steps) => (steps[0].request.package = 'other/code'),
    (steps) => (steps[3].expect.ok = true),
    (steps) => (steps[6].request.details = true),
    (steps) => (steps[6].expect.healthy = false),
    (steps) => (steps[7].expect.removed = true),
    (steps) => (steps[8].request.inputs = {}),
    (steps) => steps.shift(),
    (steps) => steps.pop(),
    (steps) => steps.splice(1, 0, { ...steps[7], id: 'early' }),
    (steps) => (steps[6].request.op = 'snapshot'),
    (steps) => (steps[6] = { id: 'no-status', request: { op: 'status' }, reject: true }),
  )
})

test('apply values, dependencies, event names and payloads follow the reviewed schemas', () => {
  rejects(
    (steps) => (steps[0].request.inputs.extra = 1),
    (steps) => (steps[0].request.operationId = 'a'.repeat(36)),
    (steps) => (steps[4].request.dependencies.head = 'changed'),
    (steps) => delete steps[0].request.dependencies.head,
    (steps) => (steps[0].request.dependencies.head = 'x'),
    (steps) => (steps[0].request.dependencies.extra = 'x'),
    (steps) => (steps[0].expect.outputs.queue = -1),
    (steps) => (steps[0].expect.outputs.extra = 0),
    (steps) => delete steps[0].expect.outputs.queue,
    (steps) => delete steps[0].expect.events,
    (steps) => (steps[5].expect.events[0].event = 'missing'),
    (steps) => (steps[5].expect.events[0].port = 'head'),
    (steps) => (steps[5].expect.events[0].data = '1'),
    (steps) => (steps[5].expect.events[0].extra = true),
    (steps) => (steps[5].expect.events = Array(101).fill(steps[5].expect.events[0])),
  )
  const configured = {
    ...component,
    inputs: {
      type: 'object',
      properties: { limit: count },
      required: ['limit'],
      additionalProperties: false,
    },
  }
  const suite = fixture()
  const run = () => validateSuite(suite, review, contracts, configured, runtime)
  assert.throws(run, /outside reviewed schema/)
  for (const step of suite.cases[0].steps) if (step.request.op === 'apply') step.request.inputs.limit = 3
  assert.equal(run(), suite)
})

test('invocation failures still require valid actions, inputs and delivery shapes', () => {
  rejects(
    (steps) => (steps[1].expect = { output: 1 }),
    (steps) => (steps[1].reject = false),
    (steps) => (steps[1].request.input = 1),
    (steps) => (steps[1].request.action = 'unknown'),
    (steps) => (steps[1].request.action = 'absent'),
    (steps) => (steps[1].request.delivery = ''),
    (steps) => (steps[2].request.action = ['open']),
    (steps) => (steps[2].request.port = ['queue']),
    (steps) => (steps[2].request.delivery = 'A'.repeat(64)),
    (steps) => delete steps[2].request.delivery,
    (steps) => (steps[2].expect.output = -1),
    (steps) => (steps[3].request.input = {}),
    (steps) => (steps[3].request.delivery = '0'.repeat(64)),
  )
})
