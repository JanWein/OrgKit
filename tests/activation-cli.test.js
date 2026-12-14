// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { activationFixture } from './activation-fixture.js'
import { scratch } from './support.js'

const cli = (cwd, ...args) =>
  promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], { cwd, windowsHide: true })
const command = 'review-activation'
const skip = '--without-evidence'

async function refused(cwd, args, expected) {
  await assert.rejects(cli(cwd, ...args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, expected)
    assert.doesNotMatch(error.stderr, /private-marker/)
    return true
  })
}

test('review-activation distinguishes the installation review from approval and checks syntax before reading files', async (t) => {
  const cwd = await scratch(t)
  const usage =
    /review-activation .*--policy .*--releases .*\(--checks .* \| --without-evidence\) --review <installation-sha256> \[--approve <activation-sha256>\]/
  assert.match((await cli(cwd, '--help')).stdout, usage)
  assert.match((await cli(cwd, command, '--help')).stdout, usage)
  const files = ['private-marker.json', 'staged code', 'candidate.json']
  const policy = ['--policy', 'catalog.json']
  const bindings = ['--releases', 'bindings.json']
  const checks = ['--checks', 'checks.json']
  const review = ['--review', 'a'.repeat(64)]
  const approve = ['--approve', 'b'.repeat(64)]
  const common = [...files, ...policy, ...bindings]
  const args = [...common, ...review]
  for (const invalid of [
    args,
    [...common, skip, ...approve],
    [...common, skip, '--review', 'A'.repeat(64)],
    [...files.slice(0, 2), ...policy, ...bindings, skip, ...review],
    [...files, ...bindings, skip, ...review],
    [...files, ...policy, ...checks, ...review],
    [...args, ...checks, skip],
    [...args, ...checks, ...review],
    [...args, skip, ...approve, ...approve],
    [...args, skip, '--approve=' + '0'.repeat(63)],
    [...args, ...checks, '--approve', 'B'.repeat(64)],
    [...args, '--checks= '],
    [...args, skip, '--save', 'deployment.json'],
    [...args, skip, '--help'],
    [...args, skip, 'extra.json'],
  ])
    await refused(cwd, [command, ...invalid], /Use review-activation/)
  for (const other of ['install-blueprint', 'apply', 'hub'])
    await refused(cwd, [other, ...approve], /--approve only with review-activation/)
  assert.deepEqual(await readdir(cwd), [])
})

test('review-activation returns Hub settings only for the reviewed candidate without writing or running code', async (t) => {
  const { base, options, propose } = await activationFixture(t)
  const { root, destination, policy, candidate, releases, review } = options
  await propose((grant) => {
    grant.actions = ['forge/queue#open']
  })
  const args = [
    command,
    root,
    destination,
    candidate,
    '--policy',
    policy,
    '--releases',
    releases,
    skip,
    '--review',
    review,
  ]
  const files = async () => (await readdir(base, { recursive: true })).sort()
  const initial = await files()
  const bytes = await readFile(candidate)
  const preview = JSON.parse((await cli(base, ...args)).stdout)
  assert.equal(preview.scope, 'activation-review')
  assert.equal(preview.installation, review)
  assert.equal(preview.withoutEvidence, true)
  assert.equal(preview.executed, false)
  assert.equal(preview.ready, true)
  assert.equal(preview.activation, undefined)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.notEqual(preview.review, review)
  const approval = [...args, '--approve', preview.review]
  const approved = JSON.parse((await cli(base, ...approval)).stdout)
  assert.equal(approved.review, preview.review)
  assert.deepEqual(approved.activation, {
    installation: review,
    blueprint: preview.blueprint,
    selections: preview.selections,
    review: preview.review,
  })
  assert.deepEqual(await readFile(candidate), bytes)
  assert.deepEqual(await files(), initial)
  await propose((grant) => {
    grant.actions = ['forge/queue#open', 'forge/queue#recent']
  })
  await refused(base, approval, /activation.*changed/i)
  assert.deepEqual(await files(), initial)
})
