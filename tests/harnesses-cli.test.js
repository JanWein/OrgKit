// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { read, sha } from '../core/io.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'
import { scratch } from './support.js'

const command = 'find-harnesses'
const ref = 'forge/project@1.0.0'
const cli = (cwd, ...args) =>
  promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], { cwd, windowsHide: true })

async function refused(cwd, args, expected) {
  await assert.rejects(cli(cwd, ...args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, expected)
    assert.doesNotMatch(error.stderr, /private-marker/)
    return true
  })
}

test('find-harnesses rejects mixed modes and malformed arguments before reading files', async (t) => {
  const cwd = await scratch(t)
  for (const args of [['--help'], [command, '-h']]) {
    const { stdout } = await cli(cwd, ...args)
    assert.match(stdout, /find-harnesses .*--policy .*--releases .*\[--offset /)
    assert.match(stdout, /find-harnesses .*@exact-version.*--test-releases .*--save .*--review /)
  }
  const root = 'private-marker.json'
  const policy = ['--policy', 'catalog.json']
  const releases = ['--releases', 'bindings.json']
  const mapping = ['--test-releases', 'test.json']
  const list = [root, ...policy, ...releases]
  const selected = [...list, ref]
  const save = ['--save', 'trial']
  const review = ['--review', 'a'.repeat(64)]
  for (const invalid of [
    [...policy, ...releases],
    [root, ...policy],
    [root, ...releases],
    [...list, ...policy],
    [...list, ...mapping],
    [...list, ...save, ...review],
    [...list, '--offset=-1'],
    [...list, '--offset=1.5'],
    [...list, '--offset=1e2'],
    [...list, '--offset=1000001'],
    [...list, '--offset=9007199254740992'],
    [...list, 'forge/project@^1.0.0'],
    [...selected, 'extra.json'],
    [...selected, '--offset', '0'],
    [...selected, '--test-releases='],
    [...selected, ...mapping, ...mapping],
    [...selected, ...save],
    [...selected, ...review],
    [...selected, ...save, '--review', 'A'.repeat(64)],
    [...selected, ...save, ...review, ...review],
    [...selected, '--without-evidence'],
  ])
    await refused(cwd, [command, ...invalid], /Use find-harnesses/)
  await refused(cwd, ['plan-checks', ...list, ...mapping], /--test-releases only with find-harnesses/)
  await refused(cwd, ['catalog', '--offset', '0'], /--offset with search or find-harnesses/)
  assert.deepEqual(await readdir(cwd), [])
})

test('find-harnesses previews a signed blueprint and saves the reviewed files without running adapters', async (t) => {
  const { base, file, options } = await activationFixture(t)
  const { root, policy, releases } = options
  const args = ['--policy', policy, '--releases', releases]
  const list = [command, root, ...args]
  const select = [command, root, ref, ...args]
  const report = async (args) => JSON.parse((await cli(base, ...args)).stdout)
  const files = async () => (await readdir(base, { recursive: true })).sort()
  const initial = await files()
  const page = await report([...list, '--offset', '0'])
  assert.equal(page.scope, 'test-harnesses')
  assert.equal(page.offset, 0)
  assert.equal(page.nextOffset, null)
  assert.equal(page.expected, 1)
  assert.equal(page.executed, false)
  assert.equal(page.verified, false)
  const end = await report([...list, '--offset=1000000'])
  assert.equal(end.offset, 1000000)
  assert.deepEqual(end.candidates, [])
  assert.deepEqual(
    page.candidates.map((row) => row.ref),
    [ref],
  )
  const [candidate] = page.candidates
  assert.match(candidate.signer, /^[a-f0-9]{64}$/)
  assert.deepEqual(candidate.providers, [provider])
  const [test] = candidate.tests
  assert.equal(test.component, component + '@1.0.0')
  assert.equal(test.port, 'tickets')
  assert.equal(test.contract, contract)
  assert.equal(test.export, 'issues')
  assert.equal(test.caseCount, 1)
  const preview = await report(select)
  assert.equal(preview.scope, 'test-harness')
  assert.equal(preview.executed, false)
  assert.equal(preview.verified, false)
  assert.equal(preview.output, undefined)
  assert.equal(preview.blueprint, page.blueprint)
  assert.deepEqual(preview.candidate, candidate)
  assert.deepEqual(preview.bindings, await read(releases))
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  const explicit = await report([...select, '--test-releases', releases])
  assert.deepEqual(explicit.bindings, preview.bindings)
  assert.equal(explicit.harness, preview.harness)
  // A malformed explicit map must never fall back to the installation map.
  await refused(base, [...select, '--test-releases', policy], /mapping/i)
  const save = [...select, '--save', 'test files', '--review']
  await refused(base, [...save, '0'.repeat(64)], /review/i)
  assert.deepEqual(await files(), initial)
  const saved = await report([...save, preview.review])
  assert.equal(saved.output, file('test files'))
  assert.equal(saved.review, preview.review)
  const path = (name) => resolve(saved.output, name)
  assert.deepEqual((await readdir(saved.output)).sort(), [
    'bindings.json',
    'checks-template.json',
    'harness.json',
  ])
  assert.equal(sha(await readFile(path('harness.json'))), preview.harness)
  assert.deepEqual(await read(path('bindings.json')), preview.bindings)
  const template = await read(path('checks-template.json'))
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(template.checks.length, 1)
  assert.equal(template.checks[0].port, 'issues')
  assert.equal(template.checks[0].review, '')
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})
