// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { activationFixture } from './activation-fixture.js'
import { scratch } from './support.js'

const command = 'plan-checks'
const strict = '--require-complete'
const template = '--template'
const cli = (cwd, ...args) =>
  promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], { cwd, windowsHide: true })

async function invalid(cwd, args, expected) {
  await assert.rejects(cli(cwd, ...args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, expected)
    assert.doesNotMatch(error.stderr, /private-marker/)
    return true
  })
}

test('plan-checks validates both modes and their unique options before opening documents', async (t) => {
  const cwd = await scratch(t)
  for (const args of [['--help'], [command, '--help']]) {
    const { stdout } = await cli(cwd, ...args)
    assert.match(stdout, /plan-checks .*--policy .*--releases .*\[--checks .*\] \[--require-complete\]/)
    assert.match(stdout, /plan-checks .*--policy .*--releases .*--template/)
  }
  const root = 'private-marker.json'
  const policy = ['--policy', 'catalog.json']
  const bindings = ['--releases', 'mapping.json']
  const checks = ['--checks', 'checks.json']
  const base = [root, ...policy, ...bindings]
  for (const args of [
    [...policy, ...bindings],
    [root, ...bindings],
    [root, ...policy, template],
    [...base, 'extra.json'],
    [...base, ...policy],
    [...base, '--checks= '],
    [...base, ...checks, ...checks],
    [...base, ...checks, template],
    [...base, strict, template],
    [...base, strict, strict],
    [...base, template, template],
    [...base, '--without-evidence'],
    [...base, '--save', 'out.json'],
    [...base, '--review', 'a'.repeat(64)],
    [...base, '--help'],
  ])
    await invalid(cwd, [command, ...args], /Use plan-checks/)
  await invalid(cwd, ['catalog', template], /only with plan-checks/)
  await invalid(cwd, ['install-blueprint', strict], /only with plan-checks/)
  assert.deepEqual(await readdir(cwd), [])
})

test('plan-checks keeps incomplete coverage distinct from an invalid proof or template', async (t) => {
  const { base, file, options } = await activationFixture(t, true)
  const { root, policy, releases, checks } = options
  const args = [command, root, '--policy', policy, '--releases', releases]
  const list = async () => (await readdir(base, { recursive: true })).sort()
  const initial = await list()
  const original = await readFile(checks)
  const report = async (...extra) => JSON.parse((await cli(base, ...args, ...extra)).stdout)
  const pending = await report()
  assert.equal(pending.complete, false)
  assert.equal(pending.executed, false)
  assert.equal(pending.expected, 1)
  assert.equal(pending.matched, 0)
  await assert.rejects(cli(base, ...args, strict), (error) => {
    assert.equal(error.code, 2)
    assert.deepEqual(JSON.parse(error.stdout), pending)
    assert.doesNotMatch(error.stderr, /OrgKit:/)
    return true
  })
  const blank = await report(template)
  assert.equal(blank.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(blank.checks.length, 1)
  assert.equal(blank.checks[0].reviewer, '')
  assert.equal(blank.checks[0].review, '')
  const verified = await report('--checks', checks, strict)
  assert.equal(verified.complete, true)
  assert.equal(verified.matched, 1)
  assert.equal(verified.executed, false)
  assert.deepEqual(await readFile(checks), original)
  assert.deepEqual(await list(), initial)

  const reject = async (value) => {
    const path = file('submitted checks.json')
    await writeFile(path, JSON.stringify(value))
    await invalid(base, [...args, '--checks', path, strict], /OrgKit:/)
  }
  await reject(blank)
  const wrong = JSON.parse(original)
  wrong.checks[0].review = '0'.repeat(64)
  await reject(wrong)
})
