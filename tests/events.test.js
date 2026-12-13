import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './support.js'
import { emit } from '../core/events.js'

test('event log rejects invalid batches and keeps source and cursor stable across pages', async (t) => {
  const { catalog, engine, state } = await fixture(t)
  const ref = 'relay/table@1.1.0'
  const resource = {
    id: 'report',
    provides: { file: ref },
    contracts: { [ref]: catalog.packages.get(ref).sha256 },
  }
  const good = { port: 'file', event: 'exported', data: { file: 'report.csv', rows: 1 } }
  assert.deepEqual(await engine.events(), { cursor: 0, items: [] })
  for (const bad of [
    { ...good, event: 'unknown' },
    { ...good, port: 'missing' },
    { ...good, data: { ...good.data, rows: -1 } },
  ]) {
    assert.throws(() => emit(state, catalog, resource, [good, bad]))
  }
  assert.throws(() => emit(state, catalog, resource, Array(101).fill(good)))
  assert.deepEqual(await engine.events(), { cursor: 0, items: [] })
  emit(state, catalog, resource, Array(100).fill(good))
  emit(state, catalog, resource, [{ ...good, source: 'ignored' }])
  const first = await engine.events()
  assert.equal(first.cursor, 100)
  assert.equal(new Set(first.items.map((row) => row.id)).size, 100)
  const second = await engine.events(first.cursor)
  assert.equal(second.cursor, 101)
  assert.equal(second.items.length, 1)
  assert.match(second.items[0].source, /^urn:orgkit:deployment:/)
  assert.equal(second.items[0].source, first.items[0].source)
  emit(state, catalog, resource, [good], [], 'attempt')
  emit(state, catalog, resource, [good], [], 'attempt')
  assert.throws(() => emit(state, catalog, resource, [], [], 'attempt'), /Conflicting/)
  assert.equal((await engine.events(101)).items.length, 1)
  await assert.rejects(engine.events(-1), /Invalid event cursor/)
})
