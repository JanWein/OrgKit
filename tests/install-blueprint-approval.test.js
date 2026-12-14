import assert from 'node:assert/strict'
import { cp, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { intake } from '../core/intake.js'
import { read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { examples, scaffold } from '../core/setup.js'
import { scratch } from './support.js'

const git = 'readers/gitea'
const cloud = 'readers/nextcloud'
const adapters = { [git]: git + '-code@1.0.0', [cloud]: cloud + '-code@1.0.0' }

async function workspace(t) {
  const dir = await scratch(t)
  const sample = resolve(examples, 'public-catalog')
  const { fingerprints, expires } = await read(resolve(sample, 'fingerprints.json'))
  t.mock.method(Date, 'now', () => Date.parse(expires) - 86400000)
  const publishers = {}
  const indexes = {}
  for (const [ns, fingerprint] of Object.entries(fingerprints)) {
    const location = resolve(sample, 'sample', ns)
    publishers[ns] = { fingerprint, location }
    indexes[ns] = { file: resolve(location, 'listing.json') }
  }
  const draft = resolve(dir, 'workspace')
  const request = {
    root: 'operations/tools@1.0.0',
    as: 'team/inventory@1.0.0',
    destination: draft,
    anchors: resolve(dir, 'anchors.json'),
    indexes: resolve(dir, 'indexes.json'),
  }
  await write(request.anchors, { apiVersion: 'orgkit/intake-v1', publishers, adapters })
  await write(request.indexes, { apiVersion: 'orgkit/indexes-v1', indexes })
  const preview = await intake(request)
  assert.equal(preview.ready, true)
  const { output } = await intake({ ...request, review: preview.review })
  return {
    root: resolve(draft, 'draft.json'),
    policy: output,
    releases: resolve(draft, 'bindings.json'),
    destination: resolve(dir, 'staged code'),
    withoutEvidence: true,
  }
}

async function noGrant({ policy }) {
  assert.deepEqual((await read(policy)).providers, {})
  assert.deepEqual(
    (await readdir(dirname(policy))).filter((name) => name.startsWith('policy-')),
    [],
  )
}

test('one provider receives only selected component releases and the exact contracts bound across versions', async (t) => {
  const provider = 'sample/message'
  const { folder, policy } = await scaffold(provider, resolve(await scratch(t), 'project'))
  const path = (name) => resolve(folder, name)
  const registry = path('registries/sample')
  const key = path('keys/sample.key')
  const component = await read(path('component.json'))
  const contract = await read(path('capability.json'))
  const flows = ['sample/message-value@1.0.0', 'sample/message-value@1.1.0']
  await publish({ ...contract, version: '1.1.0' }, registry, key)
  await publish({ ...component, version: '1.1.0', provides: { value: flows[1] } }, registry, key)
  await publish({ ...component, version: '1.2.0' }, registry, key)
  await publish(
    {
      ...component,
      name: 'sample/summary',
      requires: { latest: 'sample/message-value@^1.0.0', first: 'sample/message-value@^1.0.0' },
    },
    registry,
    key,
  )
  await publishAdapter('sample/code', '1.0.0', path('adapter.mjs'), registry, key)
  const adapter = 'sample/code@1.0.0'
  const options = {
    root: path('root.json'),
    policy,
    releases: path('releases.json'),
    destination: path('stage'),
    withoutEvidence: true,
  }
  const refs = [provider + '@1.0.0', provider + '@1.1.0', 'sample/summary@1.0.0']
  const root = {
    ...(await read(path('blueprint.json'))),
    name: 'local/company',
    nodes: {
      first: { use: refs[0] },
      latest: { use: refs[1] },
      summary: { use: refs[2], bindings: { latest: 'latest.value', first: 'first.value' } },
    },
    exports: { value: 'summary.value' },
  }
  await write(options.root, root)
  await write(options.releases, { [provider]: adapter })
  const original = await read(policy)
  // Even an unrelated provider would carry pre-existing permissions into a fresh policy.
  await write(policy, {
    sources: original.sources,
    providers: { 'other/existing': original.providers[provider] },
  })
  await assert.rejects(installBlueprint(options), /provider|grant/i)
  await assert.rejects(readdir(options.destination), { code: 'ENOENT' })
  await write(policy, { sources: original.sources, providers: {} })
  const source = await openCatalog(policy)
  const record = (ref) => {
    const { sha256, signer } = source.packages.get(ref)
    return { ref, sha256, signer }
  }
  const preview = await installBlueprint(options)
  assert.equal(preview.providers.length, 1)
  assert.deepEqual(preview.providers[0].components, refs.map(record))
  assert.deepEqual(preview.providers[0].flows, flows)
  await noGrant(options)
  const { output } = await installBlueprint({ ...options, review: preview.review })
  const installed = await openCatalog(output)
  const { sources, providers } = installed.policy
  const approved = [...refs, ...flows, adapter]
  assert.deepEqual(
    sources.sample.snapshot,
    Object.fromEntries(approved.map((ref) => [ref, record(ref).sha256])),
  )
  assert.equal(sources.sample.fingerprint, record(adapter).signer)
  assert.deepEqual([...installed.packages.keys()].sort(), approved.sort())
  assert.deepEqual(providers[provider].packages, [provider, 'sample/summary'])
  assert.deepEqual(
    [...providers[provider].releases].sort(),
    refs.map((ref) => record(ref).sha256).sort(),
  )
  assert.deepEqual(providers[provider].flows, flows)
  assert.equal((await compose(installed, root)).steps.length, 3)
})

test('one review covers repeated nested instances, the exact staging path and every bundle file', async (t) => {
  const options = await workspace(t)
  const draft = await read(options.root)
  draft.nodes.second = { ...draft.nodes.imported }
  await write(options.root, draft)
  const first = await installBlueprint(options)
  await noGrant(options)
  const moved = options.destination + ' moved'
  await rename(options.destination, moved)
  const preview = await installBlueprint(options)
  assert.deepEqual(preview, first)
  const request = { ...options, review: preview.review }
  await assert.rejects(installBlueprint({ ...request, destination: moved }), /review/i)
  assert.deepEqual(
    preview.providers.map((item) => item.provider),
    [git, cloud],
  )
  for (const { provider, components } of preview.providers) {
    assert.deepEqual(
      components.map((item) => item.ref),
      [provider + '@1.0.0'],
    )
  }
  const last = preview.providers.at(-1)
  for (const directory of [options.destination, last.directory]) {
    const extra = resolve(directory, 'unexpected.json')
    await writeFile(extra, '{}')
    await assert.rejects(installBlueprint(request), /staged/i)
    await noGrant(options)
    await unlink(extra)
  }
  // Both adapters share an entry digest. Their signed operation files differ.
  const operation = resolve(last.directory, 'operation.json')
  const original = await readFile(operation)
  await cp(resolve(preview.providers[0].directory, 'operation.json'), operation)
  await assert.rejects(installBlueprint(request), /staged/i)
  await noGrant(options)
  await writeFile(operation, original)
  const { output, ...approved } = await installBlueprint(request)
  assert.deepEqual(approved, preview)
  assert.equal(
    output,
    resolve(dirname(options.policy), 'policy-install-' + preview.review.slice(0, 12) + '.json'),
  )
  const installed = await openCatalog(output)
  const plan = await compose(installed, draft)
  assert.equal(plan.steps.length, 4)
  assert.deepEqual((await read(options.policy)).providers, {})
  const bytes = await readFile(output)
  assert.equal(sha(bytes), preview.installedDigest)
  await assert.rejects(installBlueprint(request), { code: 'EEXIST' })
  assert.deepEqual(await readFile(output), bytes)
})

test('approval binds the local draft, effective policy and adapter choices even for unchanged provider names', async (t) => {
  const options = await workspace(t)
  const { review } = await installBlueprint(options)
  const request = { ...options, review }
  const draft = await read(options.root)
  await write(options.root, { ...draft, title: 'Revised tools' })
  await assert.rejects(installBlueprint(request), /review/i)
  await write(options.root, draft)
  const original = await read(options.policy)
  const changed = structuredClone(original)
  changed.sources.inventory.expires = new Date(Date.now() + 3600000).toISOString()
  await write(options.policy, changed)
  await assert.rejects(installBlueprint(request), /review/i)
  await write(options.policy, original)
  await write(options.releases, { [git]: adapters[cloud], [cloud]: adapters[git] })
  await assert.rejects(installBlueprint(request), /review/i)
  await noGrant(options)
  await write(options.releases, adapters)
  assert.equal((await installBlueprint(request)).review, review)
})

test('a process withdrawal after staging blocks the entire installation and newly revoked releases cannot be staged', async (t) => {
  const options = await workspace(t)
  const { review } = await installBlueprint(options)
  const { fingerprint, snapshot } = (await read(options.policy)).sources.readers
  const baseline = resolve(dirname(options.destination), 'withdrawals.json')
  const previous = process.env.ORGKIT_REVOCATIONS
  process.env.ORGKIT_REVOCATIONS = baseline
  t.after(() => {
    if (previous === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = previous
  })
  for (const ref of [adapters[cloud], git + '@1.0.0']) {
    await write(baseline, {
      apiVersion: 'orgkit/revocations-v1',
      publishers: [{ namespace: 'readers', fingerprint, revoked: [snapshot[ref]] }],
    })
    await assert.rejects(installBlueprint({ ...options, review }))
    const destination = options.destination + '-new'
    await assert.rejects(installBlueprint({ ...options, destination }))
    await assert.rejects(readdir(destination), { code: 'ENOENT' })
    await noGrant(options)
  }
})
