import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { MAX_BYTES } from '../core/io.js'
import { scratch } from './support.js'

const cli = (cwd, args) =>
  promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], { cwd, windowsHide: true })
async function rejected(cwd, args, expected) {
  await assert.rejects(cli(cwd, args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, expected)
    assert.doesNotMatch(error.stderr, /private-marker/)
    return true
  })
}

const digest = 'a'.repeat(64)
const policy = ['--policy', 'operator.json']
const bindings = ['--releases', 'bindings.json']
const state = ['--state', 'run']
const key = ['--key', 'reviewer.key']
const reviewer = ['--reviewer', digest]
const exercise = ['exercise', 'harness.json', 'queue', ...policy]
const review = ['review-statement', 'report.json', 'harness.json', 'queue', ...policy]
const verify = [
  'evidence',
  'proof.json',
  'harness.json',
  'queue',
  '--public-key',
  'reviewer.pub',
  ...policy,
]

test('release commands require an unambiguous operation before reading files', async (t) => {
  const dir = await scratch(t)
  const { stdout } = await cli(dir, ['--help'])
  assert.match(stdout, /exercise .*--releases .*--state/)
  assert.match(stdout, /review-statement .*--releases .*--policy/)
  assert.match(stdout, /endorse .*--review /)
  assert.match(stdout, /evidence .*--releases .*--reviewer .*\[--catalog-only\]/)

  for (const args of [
    [...exercise, ...bindings],
    [...exercise, ...state, '--releases='],
    [...exercise, ...state, ...bindings, ...bindings],
    [...exercise, ...state, ...bindings, '--pin'],
    review,
    [...review, ...bindings, 'queue'],
    [...review, ...bindings, ...state],
    ['endorse', 'report.json', ...key, '--review', 'bad'],
    ['endorse', 'report.json', ...key, '--review', digest, '--review', digest],
  ])
    await rejected(dir, args, new RegExp('Use ' + args[0]))
  assert.deepEqual(await readdir(dir), [])
})

test('evidence cannot silently fall back to weaker checks or accept an ambiguous reviewer', async (t) => {
  const dir = await scratch(t)
  for (const args of [
    [...verify, '--catalog-only'],
    [...verify, ...reviewer],
    [...verify, ...bindings, '--catalog-only'],
    [...verify, ...bindings, '--reviewer', digest.toUpperCase()],
    [...verify, ...bindings, ...reviewer, ...reviewer],
    [...verify, ...bindings, ...reviewer, '--catalog-only', '--catalog-only'],
    [...exercise, ...state, ...bindings, '--catalog-only'],
    ['catalog', ...bindings],
  ])
    await rejected(dir, args, /Use .*--releases/)
  assert.deepEqual(await readdir(dir), [])
})

test('behavior commands reject duplicate JSON members, oversized files and null bindings', async (t) => {
  const dir = await scratch(t)
  const put = (file, bytes) => writeFile(resolve(dir, file), bytes)
  await put('harness.json', '{}')
  await put('bindings.json', '{}')
  await put('duplicate.json', '{"items":[{"pin":"private-marker","p\\u0069n":"accepted"}]}')
  await put('large.json', ' '.repeat(MAX_BYTES) + '{}')
  await put('null.json', 'null')
  const initial = (await readdir(dir)).sort()
  for (const args of [
    ['exercise', 'duplicate.json', 'queue', ...policy, ...state, ...bindings],
    [...exercise, ...state, ...bindings, '--input', 'duplicate.json'],
    [...exercise, ...state, '--releases', 'duplicate.json'],
    ['review-statement', 'duplicate.json', 'harness.json', 'queue', ...policy, ...bindings],
    ['endorse', 'duplicate.json', ...key, '--review', digest],
    ['endorse', 'duplicate.json', ...key],
    ['evidence', 'duplicate.json', ...verify.slice(2), ...bindings, ...reviewer, '--catalog-only'],
    ['evidence', 'duplicate.json', ...verify.slice(2)],
  ])
    await rejected(dir, args, /Duplicate key/)
  await rejected(dir, [...exercise, ...state, '--releases', 'large.json'], /Message too large/)
  await rejected(dir, [...exercise, ...state, '--releases', 'null.json'], /release bindings object/)
  assert.deepEqual((await readdir(dir)).sort(), initial)
})
