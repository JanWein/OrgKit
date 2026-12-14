import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewBlocked, sourceCheckpoint } from '../studio/migration.js'

const reader = { id: 'source/engineering/repo-a', operation: 'check' }
const transfer = { id: 'source/engineering/tracker-a', operation: 'transfer' }

test('Studio explains the reported source decision independently of nearby transfers', () => {
  assert.equal(sourceCheckpoint(reader), null)
  assert.equal(reviewBlocked({ changes: [reader, transfer] }), false)
  for (const [checkpoint, expected] of [
    ['start', /first time/],
    ['hold', /last confirmed value without emitting new events/],
    ['retry', /unfinished read/],
  ]) {
    const change = { ...reader, checkpoint }
    assert.match(sourceCheckpoint(change), expected)
    assert.equal(reviewBlocked({ changes: [change, transfer] }), false)
    const invalid = { ...transfer, migrationRoute: {} }
    assert.equal(reviewBlocked({ changes: [change, invalid] }), true)
  }
})

test('an unknown checkpoint cannot silently pass Studio review', () => {
  for (const checkpoint of [null, '', 'advance', 'toString', ['hold'], { mode: 'start' }]) {
    const change = { ...reader, checkpoint }
    assert.equal(sourceCheckpoint(change), false)
    assert.equal(reviewBlocked({ changes: [transfer, change] }), true)
  }
})
