// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtime } from './checks.mjs'
import { validateSuite } from './suite.mjs'

const pin = { ref: 'example/channel@1.0.0', sha256: 'a'.repeat(64), signer: 'b'.repeat(64) }
const channel = { ...pin, request: pin.ref }
const review = { requires: {}, provides: { billing: channel, stock: channel } }
const component = { provides: { billing: pin.ref, stock: pin.ref } }
const record = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const project = { type: 'string' }
const ticket = { type: 'integer', minimum: 1 }
const contracts = {
  ...review,
  definitions: {
    [pin.ref]: {
      kind: 'Capability',
      name: 'example/channel',
      version: '1.0.0',
      schema: { type: 'integer' },
      actions: {
        post: {
          effect: 'write',
          input: record({ project, ticket }),
          output: { type: 'string', minLength: 2 },
        },
        recent: {
          effect: 'read',
          input: { type: 'null' },
          output: record({
            project,
            messages: {
              type: 'array',
              items: record({ ticket, reference: { type: 'string', maxLength: 64 } }),
            },
          }),
        },
        echo: { effect: 'read', input: {}, output: {} },
      },
    },
  },
}

const marker = ($receipt) => ({ $receipt })
const messages = (first, second) => ({
  project: 'billing',
  messages: [
    { ticket: 1, reference: first },
    { ticket: 2, reference: second },
  ],
})

function fixture() {
  const write = (id, number, ref = id) => ({
    id,
    request: {
      op: 'invoke',
      port: 'billing',
      action: 'post',
      delivery: String(number).repeat(64),
      input: { project: 'billing', ticket: number },
    },
    expect: { output: marker(ref) },
  })
  const steps = [
    {
      id: 'setup',
      request: {
        op: 'apply',
        operationId: '00000000-0000-4000-8000-000000000001',
        inputs: {},
        dependencies: {},
      },
      expect: { outputs: { billing: 0, stock: 0 }, events: [] },
    },
    write('first', 1),
    write('retry', 1, 'first'),
    write('second', 2),
    {
      id: 'read',
      request: { op: 'invoke', port: 'billing', action: 'recent', input: null },
      expect: { output: messages(marker('first'), marker('second')) },
    },
    { id: 'close', request: { op: 'destroy' }, expect: {} },
    { id: 'close-again', request: { op: 'destroy' }, expect: {} },
  ]
  return {
    apiVersion: 'orgkit/adapter-checks-v2',
    requires: {},
    provides: { billing: pin, stock: pin },
    cases: [{ id: 'one', steps }],
  }
}

function compile(suite) {
  const checks = new Map()
  assert.equal(validateSuite(suite, review, contracts, component, runtime, checks), suite)
  return checks
}

function rejects(...edits) {
  for (const edit of edits) {
    const suite = fixture()
    edit(suite.cases[0].steps)
    assert.throws(() => compile(suite), /Invalid adapter check suite/, String(edit))
  }
}

test('two adapters can use different receipts for the same suite without sharing state', () => {
  const suite = fixture()
  const original = structuredClone(suite)
  const checks = compile(suite)
  const [, first, retry, second, read] = suite.cases[0].steps
  const local = new Map(),
    remote = new Map()
  assert.equal(checks.get(first)('local-1', local), true)
  assert.equal(checks.get(first)('$event:one', remote), true)
  assert.equal(checks.get(retry)('$event:one', local), false)
  assert.equal(checks.get(retry)('local-1', local), true)
  assert.equal(checks.get(retry)('$event:one', remote), true)
  assert.equal(checks.get(second)('$event:two', remote), true)
  assert.equal(checks.get(second)('local-2', local), true)
  const recent = checks.get(read)
  const expected = messages('local-1', 'local-2')
  assert.equal(recent(expected, local), true)
  assert.equal(recent(messages('$event:one', '$event:two'), remote), true)
  for (const actual of [
    messages('local-2', 'local-1'),
    messages('$event:one', '$event:two'),
    { ...expected, project: 'stock' },
    { ...expected, messages: expected.messages.slice(1) },
    messages(marker('first'), marker('second')),
    messages('local-1', null),
  ])
    assert.equal(recent(actual, local), false)
  assert.deepEqual(suite, original)
})

test('receipts are bounded, nonempty, schema-checked and unique across deliveries', () => {
  const suite = fixture()
  const checks = compile(suite)
  const [, first, retry, second, read] = suite.cases[0].steps
  const receipts = new Map()
  for (const invalid of [undefined, null, 0, {}, [], marker('first'), '', '   ', 'x', 'x'.repeat(401)])
    assert.equal(checks.get(first)(invalid, receipts), false)
  assert.equal(receipts.size, 0)
  assert.equal(checks.get(retry)('missing', receipts), false)
  const longest = '📬'.repeat(400)
  assert.equal(checks.get(first)(longest, receipts), true)
  assert.equal(checks.get(second)(longest, receipts), false)
  assert.equal(receipts.size, 1)
  assert.equal(checks.get(second)('another', receipts), true)
  // Matching the captured values is insufficient when the read has a narrower schema.
  assert.equal(checks.get(read)(messages(longest, 'another'), receipts), false)
})

test('a successful retry must repeat the exact delivered write and original marker', () => {
  rejects(
    (s) => delete s[1].request.delivery,
    (s) => (s[1].expect.output = 'literal'),
    (s) => (s[1].expect.output = marker('other')),
    (s) => (s[1].expect.output.extra = true),
    (s) => {
      s[1].id = 'x'
      s[1].expect.output = marker('x')
      s.splice(2, 3)
    },
    (s) => (s[2].request.input.project = 'stock'),
    (s) => (s[2].request.input.ticket = 2),
    (s) => (s[2].request.port = 'stock'),
    (s) => (s[2].expect.output = marker('retry')),
    (s) => (s[3].expect.output = marker('first')),
    (s) => (s[3].request.delivery = s[1].request.delivery),
  )
})

test('nested markers resolve only earlier successful writes on this case and port', () => {
  const nested = (s) => s[4].expect.output.messages[0]
  rejects(
    (s) => (nested(s).reference = marker('unknown')),
    (s) => (nested(s).reference = marker('retry')),
    (s) => (nested(s).reference = marker(['first'])),
    (s) => (nested(s).reference.extra = 'bad'),
    (s) => (nested(s).ticket = marker('first')),
    (s) => (nested(s).ticket = 0),
    (s) => (s[4].request.port = 'stock'),
    (s) => s.splice(3, 0, s.splice(4, 1)[0]),
  )
  const suite = fixture()
  const other = structuredClone(suite.cases[0])
  other.id = 'two'
  suite.cases.push(other)
  assert.equal(compile(suite).size, 8)
  other.steps.splice(1, 2)
  assert.throws(() => compile(suite), /unknown receipt/)
})

test('a rejected write has no output and registers no receipt', () => {
  const suite = fixture()
  const steps = suite.cases[0].steps
  const recent = steps[4]
  const missing = { id: 'missing', request: structuredClone(steps[1].request), reject: true }
  delete missing.request.delivery
  const conflict = { id: 'conflict', request: structuredClone(steps[1].request), reject: true }
  conflict.request.input.project = 'stock'
  steps.splice(1, 0, missing)
  steps.splice(3, 0, conflict)
  const checks = compile(suite)
  assert(!checks.has(missing))
  assert(!checks.has(conflict))
  recent.expect.output.messages[0].reference = marker('conflict')
  assert.throws(() => compile(suite), /unknown receipt/)
  rejects((s) => (s[1].reject = true))
})

test('v1 treats markers as literal JSON and v2 never interpolates a request', () => {
  const suite = fixture()
  const echo = {
    id: 'echo',
    request: { op: 'invoke', port: 'billing', action: 'echo', input: marker('missing') },
    expect: { output: marker('missing') },
  }
  suite.cases[0].steps.splice(1, 4, echo)
  suite.apiVersion = 'orgkit/adapter-checks-v1'
  assert.equal(compile(suite).size, 0)
  suite.apiVersion = 'orgkit/adapter-checks-v2'
  assert.throws(() => compile(suite), /unknown receipt/)
  echo.expect.output = 'ok'
  assert.equal(compile(suite).get(echo)('ok', new Map()), true)
  assert.deepEqual(echo.request.input, marker('missing'))
})
