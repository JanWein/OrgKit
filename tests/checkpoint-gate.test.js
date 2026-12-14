import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { emit } from '../core/events.js'
import { activateRoutes, blockedSources, jobs } from '../core/workflows.js'
import { scratch } from './support.js'

const contract = 'example/revision@1.0.0'
const record = {
  sha256: 'a'.repeat(64),
  manifest: {
    name: 'example/revision',
    version: '1.0.0',
    events: { changed: { type: 'string' } },
  },
}
const catalog = { packages: new Map([[contract, record]]) }
const event = { port: 'head', event: 'changed', data: 'private' }
const reader = (id) => ({
  id,
  checkpointSource: true,
  provides: { head: contract },
  contracts: { [contract]: record.sha256 },
})
const billing = {
  ...reader('source/engineering/repo-a'),
  aliases: [
    { id: 'source', port: 'billing', target: 'head' },
    { id: 'source/engineering', port: 'git-a', target: 'head' },
  ],
}
const stock = reader('source/engineering/repo-b')
const steps = [billing, stock, { id: 'tracker' }]
const rule = (name, port) => ({
  name,
  on: port + '.changed',
  invoke: 'tracker.queue.open',
  approval: true,
  endpoints: [{ contract }, {}],
})
const direct = rule('source/engineering/review-a', billing.id + '.head')
const alias = rule('source/second-review', 'source/engineering.git-a')
const other = rule('source/engineering/review-b', stock.id + '.head')
const downstream = rule('notify', 'tracker.queue')
const scope = { actions: [direct.invoke] }
const activate = (dir, rules) => activateRoutes(dir, new Map(rules.map((r) => [r.name, r.on])))

test('checkpoint holds follow physical ports and exported aliases independently of the visible event subject', async (t) => {
  const dir = await scratch(t)
  const rules = [direct, alias, other, downstream]
  activate(dir, rules)
  const queue = jobs(dir, () => 'operator')
  try {
    const held = () => blockedSources(dir, steps, rules)
    emit(dir, catalog, billing, [event], rules)
    const entries = queue.list(scope, rules)
    assert.equal(entries.length, 2)
    assert.deepEqual(held(), new Set([billing.id]))
    const id = (rule) => entries.find((j) => j.name === rule.name).id
    queue.decide(id(direct), 'reject', 'operator', scope, rules)
    assert.deepEqual(held(), new Set([billing.id]))
    queue.decide(id(alias), 'approve', 'operator', scope, rules)
    assert.deepEqual(held(), new Set([billing.id]))
    const db = new DatabaseSync(resolve(dir, 'events.sqlite'))
    try {
      for (const status of ['running', 'checking', 'failed']) {
        db.prepare('UPDATE jobs SET status=? WHERE id=?').run(status, id(alias))
        assert.deepEqual(held(), new Set([billing.id]))
      }
    } finally {
      db.close()
    }
    queue.decide(id(alias), 'retry', 'operator', scope, rules)
    await queue.deliver(rules, { invoke: () => ({}) }, () => {}, scope)
    assert.deepEqual(held(), new Set())
    emit(dir, catalog, stock, [event], rules)
    assert.deepEqual(held(), new Set([stock.id]))
  } finally {
    queue.close()
  }
})

test('checkpoint holds consider work beyond the first 100 jobs and ignore retired route epochs', async (t) => {
  const dir = await scratch(t)
  const rules = [direct, downstream]
  activate(dir, rules)
  emit(dir, catalog, billing, [event], rules)
  const tracker = { id: 'tracker', provides: { queue: contract }, contracts: billing.contracts }
  emit(dir, catalog, tracker, Array(100).fill({ ...event, port: 'queue' }), rules)
  const queue = jobs(dir)
  try {
    const first = queue.list(scope, rules)
    assert.equal(first.length, 100)
    assert(first.every((j) => j.name === downstream.name))
    assert.deepEqual(blockedSources(dir, steps, rules), new Set([billing.id]))
    activate(dir, [downstream])
    activate(dir, rules)
    assert.deepEqual(blockedSources(dir, steps, rules), new Set())
    emit(dir, catalog, billing, [event], rules)
    assert.deepEqual(blockedSources(dir, steps, rules), new Set([billing.id]))
  } finally {
    queue.close()
  }
})

test('unrelated workflows need no delivery database and an inactive source route cannot silently advance', async (t) => {
  const dir = await scratch(t)
  assert.deepEqual(blockedSources(dir, steps, []), new Set())
  assert.deepEqual(blockedSources(dir, steps, [downstream]), new Set())
  assert.deepEqual(blockedSources(dir, [{ ...billing, checkpointSource: false }], [alias]), new Set())
  assert(!existsSync(resolve(dir, 'events.sqlite')))
  activate(dir, [downstream])
  assert.throws(() => blockedSources(dir, steps, [direct]), /Workflow route is not active/)
})
