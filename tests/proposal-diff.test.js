// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareProposal } from '../studio/proposal-diff.js'

const desk = 'project/desk@'
const secret = 'private-connection'
const pin = (version, digit) => ({ version, sha256: digit.repeat(64) })
const original = { [desk + '1.0.0']: pin('1.0.0', 'a') }
function snapshot(selections = original, root = {}) {
  return {
    revision: 3,
    root: { kind: 'Blueprint', metadata: { note: secret }, ...root },
    lock: { apiVersion: 'orgkit/lock-v1', selections, providers: { internal: secret } },
    inputs: { code: secret },
    upgrades: [],
  }
}

test('proposal comparison counts exact releases across nested and repeated requests', () => {
  const active = snapshot({
    ...original,
    [desk + '^1.0.0']: pin('1.1.0', 'b'),
    [desk + '~1.0.0']: pin('1.0.0', 'a'),
  })
  const proposed = snapshot({
    [desk + '1.1.0']: pin('1.1.0', 'b'),
    [desk + '^1.0.0']: pin('1.2.0', 'c'),
    [desk + '1.2.0']: pin('1.2.0', 'c'),
  })
  const result = compareProposal(active, proposed)
  assert.deepEqual(result.releases, [
    { name: desk + '1.0.0', change: 'removed', from: 'a'.repeat(64), to: undefined },
    { name: desk + '1.2.0', change: 'added', from: undefined, to: 'c'.repeat(64) },
  ])
  assert.equal(result.revision, 3)
  assert.deepEqual(result.outputs, [])
  assert(!JSON.stringify(result).includes(secret))
})

test('a different digest for the same exact release is visible even without a version change', () => {
  const changed = snapshot({ [desk + '~1.0.0']: pin('1.0.0', 'd') })
  const result = compareProposal(snapshot(), changed)
  assert.deepEqual(result.releases, [
    { name: desk + '1.0.0', change: 'changed', from: 'a'.repeat(64), to: 'd'.repeat(64) },
  ])
})

test('root output changes compare names, binding targets and declared contracts only', () => {
  const channel = 'forge/channel@1.0.0'
  const queue = 'forge/queue@1.0.0'
  const active = snapshot(original, {
    provides: { chat: channel, tickets: queue, room: channel, kept: queue },
    exports: { chat: 'old.chat', tickets: 'desk.queue', room: 'room.out', kept: 'same.port' },
  })
  const proposed = snapshot(original, {
    provides: { chat: channel, next: queue, room: 'forge/channel@2.0.0', kept: queue },
    exports: { chat: 'new.chat', next: 'desk.queue', room: 'room.out', kept: 'same.port' },
  })
  const result = compareProposal(active, proposed)
  assert.deepEqual(result.releases, [])
  assert.deepEqual(
    result.outputs.map(({ name, change }) => [name, change]),
    [
      ['chat', 'changed'],
      ['next', 'added'],
      ['room', 'changed'],
      ['tickets', 'removed'],
    ],
  )
  assert.equal(result.outputs[0].from, 'old.chat · ' + channel)
  assert.equal(result.outputs[0].to, 'new.chat · ' + channel)
  assert.equal(result.outputs[2].to, 'room.out · forge/channel@2.0.0')
  assert(!JSON.stringify(result).includes(secret))
})

test('missing, stale or inconsistent snapshots never appear as an empty release delta', () => {
  const initial = { revision: 0 }
  assert.deepEqual(compareProposal(initial, initial), { unavailable: 'initial' })
  assert.deepEqual(compareProposal(snapshot(), { ...snapshot(), revision: 4 }), { unavailable: 'stale' })
  for (const invalid of [
    undefined,
    { ...snapshot(), revision: undefined },
    { ...snapshot(), root: null },
    { ...snapshot(), lock: undefined },
    snapshot({}),
    snapshot({ [desk + '1.0.0']: { version: '1.0.0', sha256: secret } }),
    snapshot({ [desk + '^2.0.0']: pin('1.0.0', 'a') }),
    snapshot({ ...original, [desk + '^1.0.0']: pin('1.0.0', 'b') }),
    snapshot(original, { exports: { chat: 'desk.chat' } }),
    snapshot(original, { provides: { chat: 'forge/channel@1.0.0' }, exports: { chat: { secret } } }),
  ]) {
    assert.deepEqual(compareProposal(invalid, snapshot()), { unavailable: 'missing' })
    assert.deepEqual(compareProposal(snapshot(), invalid), { unavailable: 'missing' })
  }
  assert.deepEqual(compareProposal(snapshot(), snapshot()), { revision: 3, releases: [], outputs: [] })
})
