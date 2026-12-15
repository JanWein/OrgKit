// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { argumentsFor } from './handoff.mjs'

const pin = 'b'.repeat(64)
const common = [
  'project',
  'suite.json',
  '--policy',
  'catalog.json',
  '--commit',
  'a'.repeat(40),
  '--evidence',
  'proof.json',
  '--public-key',
  'reviewer.pub',
  '--fingerprint',
  pin,
]
const target = ['--team', 'group/team@1.2.3', '--adapter', 'desk/driver@2.0.0']
const transfer = [
  ...target,
  '--transfer',
  'team.json',
  '--trust',
  'trust.json',
  '--sha256',
  pin,
  '--stage',
  'stage',
]
const samples = {
  source: ['--source', 'https://example.com/standalone', '--license', 'MIT', '--out', 'release'],
  team: [...target, '--out', 'design.json'],
  receive: transfer,
  audit: transfer,
}
test('handoff requires distinct inputs per operation, with explicit destination and pinned verifier', () => {
  for (const [phase, options] of Object.entries(samples)) {
    const args = [phase, ...common, ...options]
    const parsed = argumentsFor(args)
    assert.equal(parsed.phase, phase)
    assert.equal(parsed.commit, 'a'.repeat(40))
    assert.equal(parsed.fingerprint, pin)
    assert.equal(parsed.approve, undefined)
    for (let i = 3; i < args.length; i += 2) {
      assert.throws(() => argumentsFor(args.toSpliced(i, 2)), /node handoff/)
      assert.throws(() => argumentsFor([...args, args[i], args[i + 1]]))
    }
    for (const invalid of [
      ['--key', 'key'],
      ['--', 'ignored'],
      ['--review', pin],
      ['--fingerprint', 'a'.repeat(64)],
      ['--approve', '0'],
    ]) {
      assert.throws(() => argumentsFor([...args, ...invalid]))
    }
    if (phase === 'audit') assert.throws(() => argumentsFor([...args, '--approve', pin]))
    else assert.equal(argumentsFor([...args, '--approve', pin]).approve, pin)
    if (phase === 'audit' || phase === 'receive') {
      assert.equal(argumentsFor([...args, '--part']).part, true)
      assert.throws(() => argumentsFor([...args, '--part', '--part']))
    } else assert.throws(() => argumentsFor([...args, '--part']))
  }
})
test('unambiguous Git commit, transfer and source choices are mandatory', () => {
  const args = ['receive', ...common, ...transfer]
  for (const [key, bad] of [
    ['--commit', 'HEAD'],
    ['--commit', 'f'.repeat(39)],
    ['--sha256', '1'.repeat(63)],
    ['--policy', '--help'],
    ['--fingerprint', 'F'.repeat(64)],
    ['--evidence', ' '],
  ]) {
    assert.throws(() => argumentsFor(args.with(args.indexOf(key) + 1, bad)))
  }
  for (const word of ['constructor', '__proto__', 'verify', 'install', '--help'])
    assert.throws(() => argumentsFor(args.with(0, word)))
  assert.throws(() => argumentsFor([...args, '--out', 'extra']))
  const withImage = argumentsFor([
    ...args.with(args.indexOf('--commit') + 1, pin),
    '--container',
    'node@sha256:' + pin,
  ])
  assert.equal(withImage.commit, pin)
  assert.equal(withImage.container, 'node@sha256:' + pin)
})

test('only an audit can require a retained receive digest', () => {
  for (const [phase, options] of Object.entries(samples)) {
    const argv = [phase, ...common, ...options, '--received', pin]
    if (phase === 'audit') {
      assert.equal(argumentsFor(argv).received, pin)
      assert.throws(() => argumentsFor(argv.with(-1, '0')))
      assert.throws(() => argumentsFor([...argv, '--received', pin]))
    } else assert.throws(() => argumentsFor(argv))
  }
})
