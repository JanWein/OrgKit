// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cli } from './checks.mjs'
import { demo } from './demo.mjs'
import { historySuite } from './history-suite.mjs'
import { digest, file, read, sha } from './json.mjs'

const asset = (name) => fileURLToPath(new URL(name, import.meta.url))
const changed = 'f'.repeat(64)
async function scratch(t) {
  const root = await mkdtemp(join(tmpdir(), 'history-review-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  return root
}

function invoke(root, script, ...args) {
  const env = { ...process.env }
  delete env.ORGKIT_REVIEWER_POLICY
  delete env.ORGKIT_REVIEWER_POLICY_SHA256
  delete env.ORGKIT_REVOCATIONS
  return spawnSync(process.execPath, [asset(script), ...args], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
  })
}

test('construct a fresh suite from the chosen standard signer, preserving both receipt cases', async (t) => {
  const root = await scratch(t)
  const path = (name) => join(root, name)
  await demo(path('sample'), [])
  const policy = path('sample/catalog/standard.json')
  const key = cli('keygen', path('records'))
  const { fingerprint } = cli('fingerprint', key.publicKey)
  const config = await read(path('sample/catalog/policy.json'))
  const snapshot = {}
  try {
    for (const name of ['history.json', 'history-reference.json']) {
      const entry = cli('publish', asset(name), path('definitions'), '--key', key.privateKey)
      snapshot[entry.name + '@' + entry.version] = entry.sha256
    }
  } finally {
    await unlink(key.privateKey)
  }
  config.sources.records = {
    location: path('definitions'),
    publicKey: key.publicKey,
    fingerprint,
    snapshot,
  }
  await writeFile(policy, JSON.stringify(config), { flag: 'wx' })
  await assert.rejects(historySuite(policy, changed), /Expected the reviewed history contract/)
  const script = 'history-suite.mjs'
  const output = path('suite.json')
  assert.equal(invoke(root, script, policy, changed, output).status, 1)
  assert.equal(existsSync(output), false)
  const built = invoke(root, script, policy, fingerprint, output)
  assert.equal(built.status, 0, built.stderr)
  assert.deepEqual(JSON.parse(built.stdout), {
    sha256: sha(await file(output)),
    executed: false,
    providerGrantsAdded: 0,
  })
  const suite = await read(output)
  const prior = await read(asset('channel.json'))
  const ref = 'records/channel-history@1.0.0'
  assert.deepEqual(suite.provides.history, { ref, sha256: snapshot[ref], signer: fingerprint })
  assert.equal(suite.cases.length, 2)
  for (const [index, c] of suite.cases.entries()) {
    for (const step of c.steps)
      if (step.request.op === 'apply') {
        assert.deepEqual(step.request.inputs, { project: ['billing', 'stock'][index] })
        assert.deepEqual(step.expect.outputs.history, { retained: step.expect.outputs.channel.messages })
        step.request.inputs = {}
        delete step.expect.outputs.history
      }
  }
  delete suite.provides.history
  assert.deepEqual(suite, prior)
  assert.equal(invoke(root, script, policy, fingerprint, output).status, 1)
  assert.equal(sha(await file(output)), JSON.parse(built.stdout).sha256)
})

test('the trial needs the exact plan and has no option for external code or data', async (t) => {
  const root = await scratch(t)
  const command = (...args) => invoke(root, 'history-demo.mjs', ...args)
  const preview = command()
  assert.equal(preview.status, 0, preview.stderr)
  const { approval, executed, providerGrantsAdded, ...plan } = JSON.parse(preview.stdout)
  assert.equal(approval, digest(plan))
  assert.equal(executed, false)
  assert.equal(providerGrantsAdded, 0)
  assert.equal(plan.resource, 'division/project/desk/team')
  for (const name of [
    'history-channel.mjs',
    'history-channel.py',
    'history.json',
    'history-cutover.mjs',
    'reviewer-policy.mjs',
  ]) {
    assert.equal(plan.sources[name], sha(await file(asset(name))))
  }
  for (const args of [
    ['--approve', changed],
    ['--approve', approval, '--approve', approval],
    ['--project', 'elsewhere'],
  ]) {
    const rejected = command(...args)
    assert.equal(rejected.status, 1)
    assert.equal(rejected.stdout, '')
  }
  const denied = spawnSync(process.execPath, [asset('history-demo.mjs'), '--approve', approval], {
    cwd: root,
    env: { ...process.env, ORGKIT_REVIEWER_POLICY: 'test-only' },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
  })
  assert.equal(denied.status, 1)
  assert.match(denied.stderr, /separate test environment/)
  assert.equal(denied.stdout, '')
  const revoked = spawnSync(process.execPath, [asset('history-demo.mjs')], {
    cwd: root,
    env: { ...process.env, ORGKIT_REVOCATIONS: 'active' },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
  })
  assert.equal(revoked.status, 1)
  assert.match(revoked.stderr, /separate test environment/)
  const substitute = join(root, 'package.json')
  await writeFile(substitute, JSON.stringify({ name: 'orgkit', version: '1.36.0' }), { flag: 'wx' })
  const fake = { ...process.env, ORGKIT_RUNTIME: root }
  for (const name of ['ORGKIT_REVOCATIONS', 'ORGKIT_REVIEWER_POLICY', 'ORGKIT_REVIEWER_POLICY_SHA256'])
    delete fake[name]
  const execute = spawnSync(process.execPath, [asset('history-demo.mjs'), '--approve', approval], {
    cwd: root,
    env: fake,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
  })
  assert.equal(execute.status, 1)
  assert.equal(execute.stdout, '')
  assert.match(execute.stderr, /clean extracted OrgKit/)
})

test('an optional public export binds a fresh destination to the approval before the trial', async (t) => {
  const root = await scratch(t)
  const command = (...args) => invoke(root, 'history-demo.mjs', ...args)
  const proposal = command('--export', 'new editions')
  assert.equal(proposal.status, 0, proposal.stderr)
  const preview = JSON.parse(proposal.stdout)
  assert.equal(preview.executed, false)
  assert.equal(preview.export.destination.endsWith('new editions'), true)
  assert.equal(existsSync(preview.export.destination), false)
  for (const args of [[], ['--export', 'elsewhere']]) {
    const rejected = command(...args, '--approve', preview.approval)
    assert.equal(rejected.status, 1)
    assert.match(rejected.stderr, /current history trial/)
  }
  assert.equal(existsSync(join(root, 'elsewhere')), false)
  await writeFile(preview.export.destination, 'keep', { flag: 'wx' })
  const existing = command('--export', 'new editions', '--approve', preview.approval)
  assert.equal(existing.status, 1)
  assert.match(existing.stderr, /new export directory/)
  assert.equal((await file(preview.export.destination)).toString(), 'keep')
})
