import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { compareCapabilities as compare } from '../core/evolution.js'
import { conform } from '../core/schema.js'
import { read } from '../core/io.js'

const original = 'examples/packages/relay/table-1.0.0.json'
const updated = 'examples/packages/relay/table-1.1.0.json'
const table = await read(original)
const exported = await read(updated)
const contacts = await read('examples/packages/atlas/contacts-1.0.0.json')
const history = await read('examples/exchange/vocab/history.json')
const suite = 'orgkit.behavior'
const next = (m, version = '1.2.0') => ({ ...structuredClone(m), version })

test('real table versions, immutability, preview releases and CLI exit codes', async () => {
  const report = compare(table, exported)
  assert.equal(report.impact, 'additive')
  assert.equal(report.minimumBump, 'minor')
  assert.equal(report.version, 'sufficient')
  assert.equal(report.findings[0].path, '/events/exported')
  assert.equal(compare(table, next(exported, '1.0.1')).version, 'insufficient')
  assert.equal(compare(table, table).version, 'insufficient')
  assert.equal(compare(exported, table).version, 'insufficient')
  assert.equal(compare(next(table, '0.5.0'), next(exported, '0.6.0')).version, 'review')
  assert.equal(compare(table, next(table, '1.0.1')).impact, 'unchanged')
  const cli = (...args) =>
    promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), 'compare-capabilities', ...args], {
      windowsHide: true,
    })
  assert.deepEqual(JSON.parse((await cli(original, updated)).stdout), report)
  await assert.rejects(
    cli(updated, original),
    (err) => err.code === 2 && JSON.parse(err.stdout).impact === 'breaking',
  )
  await assert.rejects(
    cli(original, 'examples/packages/atlas/contacts-1.0.0.json'),
    (err) => err.code === 1,
  )
  assert.throws(() => compare(table, contacts), /same capability/)
  assert.throws(() => compare(table, { ...table, kind: 'Component' }), /Capability/)
  assert.throws(() => compare(table, next(table, '1.2.3-beta')))
  assert.throws(() => compare(table, { ...table, metadata: { huge: 'x'.repeat(1048576) } }), /1 MiB/)
})

test('old requests must still be accepted and new values must fit existing readers', () => {
  const old = structuredClone(contacts)
  const wide = next(contacts)
  wide.actions.search.input.properties.query.maxLength = 400
  wide.actions.search.input.properties.page = { type: 'integer', minimum: 1 }
  wide.actions.search.output.maxItems = 12
  wide.schema.items.properties.region.enum = ['Europe']
  assert.equal(compare(contacts, wide).impact, 'additive')
  const changed = next(contacts)
  changed.actions.search.input.properties.page = { type: 'integer', minimum: 1 }
  changed.actions.search.input.required.push('page')
  changed.actions.search.input.properties.query.maxLength = 120
  changed.actions.search.output.maxItems = 200
  changed.schema.items.properties.region.enum.push('Asia')
  changed.schema.items.properties.newfield = { type: 'string' }
  const report = compare(contacts, changed)
  assert.equal(report.impact, 'breaking')
  assert.equal(report.minimumBump, 'major')
  assert.equal(report.version, 'insufficient')
  for (const path of [
    '/actions/search/input/required',
    '/actions/search/input/properties/query',
    '/actions/search/output',
    '/schema/items/properties/region/enum',
    '/schema/items/properties/newfield',
  ])
    assert.ok(
      report.findings.some((f) => f.level === 'breaking' && f.path === path),
      path,
    )
  const major = compare(contacts, next(changed, '2.0.0'))
  assert.equal(major.version, 'sufficient')
  assert.equal(major.impact, 'breaking')
  assert.deepEqual(contacts, old)
})

test('closed records, open properties, integer bounds, events and actions preserve direction', () => {
  const changed = next(exported)
  changed.events.exported.required = ['rows']
  changed.schema.properties.rows.type = 'number'
  delete changed.actions.summary
  const report = compare(exported, changed)
  assert.equal(report.counts.breaking, 3)
  assert.equal(compare(changed, next(exported, '1.3.0')).impact, 'additive')
  const open = next(table)
  open.schema.additionalProperties = true
  assert.equal(compare(table, open).impact, 'breaking')
  const extra = next(open, '1.3.0')
  extra.schema.properties.cost = { type: 'number' }
  assert.equal(compare(open, extra).impact, 'additive')
  assert.equal(compare(extra, next(open, '1.4.0')).impact, 'breaking')
  const narrow = next(table)
  narrow.schema.properties.rows.minimum = 0.1
  assert.equal(compare(table, narrow).impact, 'additive')
  const empty = next(table)
  empty.schema.properties.rows.maximum = -1
  assert.equal(compare(table, empty).impact, 'review')
})

test('semantic changes, action effects and behavioral evidence require independent review', () => {
  const changed = next(history)
  changed.actions.read.effect = 'write'
  assert.equal(compare(history, changed).impact, 'breaking')
  const edit = next(history)
  edit.metadata['orgkit.rules'].migration = 'Private test value'
  edit.metadata['orgkit.domain']['@id'] = 'urn:example:revised'
  edit.metadata[suite].cases[0].expected.count = 9
  const report = compare(history, edit)
  assert.equal(report.impact, 'review')
  assert.equal(report.version, 'review')
  assert.equal(report.counts.review, 3)
  assert.ok(!JSON.stringify(report).includes('Private test value'))
  const examples = next(history)
  examples.actions.read.examples = [
    { input: {}, expected: { project: 'team', commit: 'a'.repeat(40), count: 1 } },
  ]
  assert.equal(compare(history, examples).impact, 'review')
  const invalid = next(history)
  invalid.metadata[suite].cases[0].events = [{ event: 'missing', data: {} }]
  invalid.metadata[suite].cases.push(invalid.metadata[suite].cases[0])
  const warnings = compare(history, invalid)
    .findings.map((f) => f.message)
    .join(' ')
  assert.match(warnings, /Duplicate behavior/)
  assert.match(warnings, /Unknown behavior event/)
  invalid.metadata[suite] = {}
  assert.match(
    compare(history, invalid)
      .findings.map((f) => f.message)
      .join(' '),
    /Invalid or oversized/,
  )
  const literal = structuredClone(table)
  literal.metadata = {
    [suite]: {
      apiVersion: 'orgkit/behavior-v1',
      cases: [{ id: 'one', inputs: {}, expected: { file: 'test', rows: 1 } }],
    },
  }
  const constrained = next(literal)
  constrained.schema.properties.rows.minimum = 2
  assert.equal(compare(literal, constrained).impact, 'review')
})

test('bounded findings prioritize breaks and escape property paths', () => {
  const after = next(table)
  for (let i = 0; i < 80; i++) after.actions['added-' + i] = table.actions.summary
  after.schema.properties['a~/b'] = { type: 'number' }
  delete after.actions.summary
  const report = compare(table, after)
  assert.equal(report.findings.length, 32)
  assert.equal(report.truncated, true)
  assert.equal(report.counts.additive, 80)
  assert.equal(report.counts.breaking, 2)
  assert.equal(report.findings[0].path, '/schema/properties/a~0~1b')
  assert.equal(report.findings[1].path, '/actions/summary')
})

test('automatic results preserve acceptance on a finite sample of v1 values', () => {
  const shapes = [
    { type: 'boolean' },
    { type: 'boolean', enum: [true] },
    { type: 'string', minLength: 1 },
    { type: 'string', enum: ['', 'a'] },
    { type: 'integer' },
    { type: 'number' },
    { type: 'integer', minimum: 0 },
    { type: 'array' },
    { type: 'array', items: { type: 'string' } },
    { type: 'array', maxItems: 0 },
    { type: 'object' },
    { type: 'object', additionalProperties: false },
    { type: 'object', properties: { p: { type: 'integer' } } },
    { type: 'object', properties: { p: { type: 'integer' } }, additionalProperties: false },
    {
      type: 'object',
      properties: { p: { type: 'integer' } },
      required: ['p'],
      additionalProperties: false,
    },
  ]
  const values = [
    null,
    false,
    true,
    '',
    'a',
    'ab',
    -1,
    0,
    1.5,
    [],
    [1],
    ['a'],
    {},
    { p: 1 },
    { p: 'a' },
    { q: 1 },
  ]
  const accepts = (s, value) => {
    try {
      conform(s, value, 'probe')
      return true
    } catch {
      return false
    }
  }
  for (const old of shapes)
    for (const candidate of shapes) {
      const report = compare({ ...table, schema: old }, { ...next(table), schema: candidate })
      if (['unchanged', 'additive'].includes(report.impact))
        for (const value of values)
          if (accepts(candidate, value))
            assert.ok(accepts(old, value), JSON.stringify({ old, candidate, value }))
    }
})
