import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { compose } from '../core/compose.js'
import { intake } from '../core/intake.js'
import { read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const cli = async (cwd, ...args) => {
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
    cwd,
    windowsHide: true,
  })
  return stdout
}
const command = 'install-blueprint'
const skip = '--without-evidence'

test('install-blueprint requires one explicit evidence mode and unambiguous arguments', async (t) => {
  const dir = await scratch(t)
  const policy = ['--policy', 'policy.json']
  const releases = ['--releases', 'bindings.json']
  const checks = ['--checks', 'checks.json']
  const common = ['draft.json', 'stage', ...policy, ...releases]
  const syntax =
    /install-blueprint .*--policy .*--releases .*\(--checks .* \| --without-evidence\).*--review/
  assert.match(await cli(dir, '--help'), syntax)
  assert.match(await cli(dir, command, '--help'), syntax)
  for (const args of [
    common,
    [...common, ...checks, skip],
    [...common, skip, skip],
    [...common, ...checks, ...checks],
    [...common, skip, ...policy],
    [...common, skip, 'extra'],
    ['draft.json', ...policy, ...releases, skip],
    ['draft.json', 'stage', ...releases, skip],
    ['draft.json', 'stage', ...policy, ...checks],
    [...common, '--checks='],
    [...common, skip, '--review', 'A'.repeat(64)],
    [...common, skip, '--replace'],
    [...common, ...checks, '--catalog-only'],
  ])
    await assert.rejects(cli(dir, command, ...args), /Use install-blueprint/)
  await assert.rejects(cli(dir, command, ...common, skip, '--unknown'), /Unknown option/)
  await assert.rejects(cli(dir, 'catalog', ...checks), /with install-blueprint/)
  await assert.rejects(cli(dir, 'catalog', skip), /with install-blueprint/)
  assert.deepEqual(await readdir(dir), [])
})

async function prepare(dir) {
  const source = resolve(examples, 'public-catalog')
  const { fingerprints } = await read(resolve(source, 'fingerprints.json'))
  const publishers = {}
  const indexes = {}
  for (const [ns, fingerprint] of Object.entries(fingerprints)) {
    const location = resolve(source, 'sample', ns)
    publishers[ns] = { fingerprint, location }
    indexes[ns] = { file: resolve(location, 'listing.json') }
  }
  const adapters = {
    'readers/gitea': 'readers/gitea-code@1.0.0',
    'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
  }
  const options = {
    root: 'operations/tools@1.0.0',
    as: 'team/inventory@1.0.0',
    destination: resolve(dir, 'offline catalog'),
    anchors: resolve(dir, 'anchors.json'),
    indexes: resolve(dir, 'indexes.json'),
  }
  await write(options.anchors, { apiVersion: 'orgkit/intake-v1', publishers, adapters })
  await write(options.indexes, { apiVersion: 'orgkit/indexes-v1', indexes })
  const { ready, review } = await intake(options)
  assert.equal(ready, true)
  await intake({ ...options, review })
  return adapters
}

test('install-blueprint stages the offline adapters and approves separate grants without execution', async (t) => {
  const dir = await scratch(t)
  const adapters = await prepare(dir)
  const path = (file) => resolve(dir, file)
  const root = 'offline catalog/draft.json'
  const policy = 'offline catalog/policy.json'
  const bindings = 'offline catalog/bindings.json'
  const stage = 'reviewed code'
  const before = await readFile(path(policy))
  const source = await openCatalog(path(policy))
  assert.deepEqual(source.policy.providers, {})
  const invoke = async (target, file, ...args) =>
    JSON.parse(await cli(dir, command, root, target, '--policy', file, '--releases', bindings, ...args))
  const run = (...args) => invoke(stage, policy, skip, ...args)

  // Invalid check files must never silently select the opt-out mode.
  await writeFile(path('bad.json'), '{"checks":[],"checks":[]}')
  await assert.rejects(
    invoke(stage, policy, '--checks', 'bad.json'),
    /Duplicate key in installation checks/,
  )
  await assert.rejects(readdir(path(stage)), { code: 'ENOENT' })
  const files = async () => (await readdir(dir, { recursive: true })).sort()
  const initial = await files()
  const preview = await run()
  assert.equal(preview.scope, command)
  assert.equal(preview.withoutEvidence, true)
  assert.equal(preview.executionPinsChecked, false)
  assert.equal(preview.executed, false)
  assert.equal(preview.blueprint, sha(await readFile(path(root))))
  assert.equal(Object.hasOwn(preview, 'output'), false)
  assert.deepEqual(preview.checks, [])
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(preview.providers.map((p) => p.provider).sort(), Object.keys(adapters))
  for (const { provider, adapter, components } of preview.providers) {
    const ref = provider + '@1.0.0'
    const { sha256, signer } = source.packages.get(ref)
    assert.equal(adapter, adapters[provider])
    assert.deepEqual(components, [{ ref, sha256, signer }])
  }
  const entries = await readdir(path(stage), { recursive: true, withFileTypes: true })
  assert.deepEqual(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort(),
    ['entry.mjs', 'entry.mjs', 'operation.json', 'operation.json'],
  )
  const staged = await files()
  assert.deepEqual(
    staged.filter((name) => name !== stage && !name.startsWith(stage + sep)),
    initial,
  )
  await assert.rejects(run('--review', '0'.repeat(64)), /review/i)
  assert.deepEqual(await files(), staged)
  assert.deepEqual(await readFile(path(policy)), before)

  const { output, ...approved } = await run('--review', preview.review)
  assert.equal(isAbsolute(output), true)
  assert.notEqual(output, path(policy))
  assert.deepEqual(approved, preview)
  assert.equal(sha(await readFile(output)), preview.installedDigest)
  const installed = await openCatalog(output)
  assert.deepEqual(Object.keys(installed.policy.providers).sort(), Object.keys(adapters))
  for (const [provider, ref] of Object.entries(adapters)) {
    const grant = installed.policy.providers[provider]
    assert.deepEqual(grant.packages, [provider])
    assert.deepEqual(grant.releases, [source.packages.get(provider + '@1.0.0').sha256])
    assert.equal(grant.origin.release, source.packages.get(ref).sha256)
    assert.deepEqual(grant.actions, [])
    assert.deepEqual(grant.flows, [])
    for (const key of ['secrets', 'secretFiles', 'destination', 'connections'])
      assert.equal(Object.hasOwn(grant, key), false)
  }
  const plan = await compose(installed, await read(path(root)))
  assert.equal(plan.steps.length, 2)
  await assert.rejects(invoke('second', output, skip), /no provider grants/)
  await assert.rejects(readdir(path('second')), { code: 'ENOENT' })
  assert.deepEqual(await readFile(path(policy)), before)
})
