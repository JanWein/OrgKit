// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { link, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sha } from './json.mjs'
import { reviewerError, reviewerPolicy } from './reviewer-policy.mjs'

const trusted = sha('trusted')
const withdrawn = sha('withdrawn')
const denied = { message: reviewerError }
const expires = new Date(Date.now() + 3600000).toISOString()
const policy = { version: 1, allowed: [trusted], revoked: [withdrawn], expires }
const location = 'ORGKIT_REVIEWER_POLICY'
const digest = 'ORGKIT_REVIEWER_POLICY_SHA256'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'local reviewers-'))
  const path = join(root, 'private policy.json')
  const before = [location, digest].map((name) => [name, process.env[name]])
  delete process.env[location]
  delete process.env[digest]
  t.after(async () => {
    for (const [name, previous] of before) {
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  })
  async function pin(value = policy) {
    const bytes = typeof value === 'string' ? value : JSON.stringify(value)
    await writeFile(path, bytes)
    process.env[location] = path
    process.env[digest] = sha(bytes)
    return sha(bytes)
  }
  return { root, path, pin }
}

test('only an explicitly authorized reviewer is accepted when configured', async (t) => {
  const { pin } = await fixture(t)
  const initial = await reviewerPolicy(trusted)
  assert.equal(initial.summary, undefined)
  await initial.recheck()
  const sha256 = await pin()
  await assert.rejects(initial.recheck(), denied)
  assert.deepEqual((await reviewerPolicy(trusted)).summary, { sha256, expires })
  for (const key of [withdrawn, sha('unlisted')]) await assert.rejects(reviewerPolicy(key), denied)
  await pin({ ...policy, allowed: [], revoked: [] })
  await assert.rejects(reviewerPolicy(trusted), denied)
})

test('pinned documents still require exact, bounded, disjoint lists and canonical dates', async (t) => {
  const { pin } = await fixture(t)
  const keys = Array.from({ length: 512 }, (_, index) => sha(String(index)))
  const full = { ...policy, allowed: keys.slice(0, 256), revoked: keys.slice(256) }
  await pin(full)
  await reviewerPolicy(keys[255])
  for (const invalid of [
    { version: 2 },
    { allowed: undefined },
    { revoked: undefined },
    { expires: undefined },
    { expires: '2100-02-29T00:00:00.000Z' },
    { expires: expires.replace('Z', '+00:00') },
    { expires: expires.slice(0, 19) + 'Z' },
    { extra: 'private' },
    { revoked: 'private' },
    { allowed: [trusted, trusted] },
    { revoked: [withdrawn, withdrawn] },
    { allowed: [trusted, withdrawn] },
    { revoked: [withdrawn.toUpperCase()] },
    { revoked: [[withdrawn]] },
    { allowed: [trusted, ...full.allowed] },
    { revoked: [withdrawn, ...full.revoked] },
  ]) {
    await pin({ ...policy, ...invalid })
    await assert.rejects(reviewerPolicy(trusted), denied)
  }
  await pin(JSON.stringify(policy).replace('{', '{"version":1,'))
  await assert.rejects(reviewerPolicy(trusted), denied)
  await pin(JSON.stringify(policy).padEnd(65537))
  await assert.rejects(reviewerPolicy(trusted), denied)
})

test('both controls and a separate regular local policy file are required', async (t) => {
  const { root, path, pin } = await fixture(t)
  for (const name of [location, digest]) {
    await pin()
    delete process.env[name]
    await assert.rejects(reviewerPolicy(trusted), denied)
  }
  await pin()
  process.env[digest] = sha('another policy')
  await assert.rejects(reviewerPolicy(trusted), denied)
  await pin()
  for (const invalid of ['private policy.json', 'file://' + path, root, join(root, 'missing')]) {
    process.env[location] = invalid
    await assert.rejects(reviewerPolicy(trusted), denied)
  }
  if (process.platform !== 'win32') {
    const alias = join(root, 'alias')
    await symlink(path, alias)
    process.env[location] = alias
    await assert.rejects(reviewerPolicy(trusted), denied)
  }
  await link(path, join(root, 'other'))
  process.env[location] = path
  await assert.rejects(reviewerPolicy(trusted), denied)
})

test('a pending decision cannot outlive its policy or silently switch settings', async (t) => {
  const { path, pin } = await fixture(t)
  await pin()
  const check = await reviewerPolicy(trusted)
  await check.recheck()
  await writeFile(path, JSON.stringify(policy, null, 2))
  await assert.rejects(check.recheck(), denied)
  await pin({ ...policy, revoked: [] })
  await reviewerPolicy(trusted)
  await assert.rejects(check.recheck(), denied)
  delete process.env[location]
  delete process.env[digest]
  await assert.rejects(check.recheck(), denied)
  await pin()
  t.mock.method(Date, 'now', () => Date.parse(expires))
  await assert.rejects(check.recheck(), denied)
  await assert.rejects(reviewerPolicy(trusted), denied)
})

test('every CLI phase refuses a withdrawn reviewer before opening missing inputs', async (t) => {
  const { root, pin } = await fixture(t)
  await pin()
  const script = fileURLToPath(new URL('./handoff.mjs', import.meta.url))
  const common = [
    'missing-project',
    'suite',
    '--policy',
    'catalog',
    '--commit',
    'a'.repeat(40),
    '--evidence',
    'proof',
    '--public-key',
    'key',
    '--fingerprint',
    withdrawn,
  ]
  const team = ['--team', 'group/team@1.0.0', '--adapter', 'lab/driver@1.0.0']
  const transfer = [
    ...team,
    '--transfer',
    'missing',
    '--trust',
    'trust',
    '--sha256',
    trusted,
    '--stage',
    'stage',
  ]
  const inputs = {
    source: ['--source', 'https://example.org/', '--license', 'MIT', '--out', 'release'],
    team: [...team, '--out', 'design'],
    receive: transfer,
    audit: transfer,
  }
  for (const [phase, args] of Object.entries(inputs)) {
    const action = phase === 'audit' ? '--received' : '--approve'
    const result = spawnSync(process.execPath, [script, phase, ...common, ...args, action, trusted], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr.trim(), reviewerError)
  }
  assert.deepEqual(await readdir(root), ['private policy.json'])
})
