import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { cp, readFile, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint } from '../core/closure.js'
import { profile, snapshot } from '../core/ecosystem.js'
import { intake } from '../core/intake.js'
import { read, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const root = 'operations/tools@1.0.0'
const bindings = {
  'readers/gitea': 'readers/gitea-code@1.0.0',
  'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
}
const old = 'a'.repeat(64)
const withdrawn = 'b'.repeat(64)

async function setup(t) {
  const dir = await scratch(t)
  const file = (...parts) => resolve(dir, ...parts)
  const sample = resolve(examples, 'public-catalog')
  const { fingerprints, expires } = await read(resolve(sample, 'fingerprints.json'))
  // Replay these immutable fixtures while the signed listings are valid.
  const end = Date.parse(expires)
  t.mock.method(Date, 'now', () => end - 86400000)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected registry request'))
  t.after(() => assert.equal(fetch.mock.callCount(), 0))
  const options = {
    root,
    policy: file('operator.json'),
    indexes: file('indexes.json'),
    releases: file('adapters.json'),
    destination: file('new workspace'),
  }
  const sources = {}
  const indexes = {}
  const expected = []
  await cp(resolve(sample, 'sample'), file('mirrors'), { recursive: true })
  for (const [ns, fingerprint] of Object.entries(fingerprints)) {
    const location = 'mirrors/' + ns
    const listing = location + '/listing.json'
    indexes[ns] = { file: listing }
    const { data, publicKey } = await read(file(listing))
    assert.equal(publicFingerprint(Buffer.from(publicKey)), fingerprint)
    await writeFile(file(ns + '.pub'), publicKey)
    const snapshot = {}
    for (const { name, version, kind, sha256 } of data.packages) {
      const ref = name + '@' + version
      snapshot[ref] = sha256
      expected.push({ name: ref, kind, sha256, signer: fingerprint })
    }
    sources[ns] = { location, publicKey: ns + '.pub', snapshot }
  }
  // A local policy may predate explicit fingerprint pins. Bound the operator's
  // trust on either side of the listing deadline and keep existing withdrawals.
  sources.readers.expires = new Date(end - 3600000).toISOString()
  sources.readers.revoked = [old]
  sources.inventory.expires = new Date(end + 3600000).toISOString()
  sources.private = {
    publicKey: 'inventory.pub',
    location: 'https://private-registry.invalid',
    tokenEnv: 'PRIVATE_REGISTRY_ALIAS',
  }
  const providers = {
    'readers/gitea': {
      runner: 'node',
      file: 'private-provider.mjs',
      sha256: 'c'.repeat(64),
      packages: ['readers/gitea'],
    },
  }
  const index = file('mirrors', 'readers', 'index.json')
  const registry = await read(index)
  registry.packages[0].note = 'untrusted-index-field'
  await write(index, registry)
  await write(options.policy, { sources, providers })
  await write(options.indexes, { apiVersion: 'orgkit/indexes-v1', indexes })
  await write(options.releases, bindings)
  return { options, file, sources, fingerprints, expected, end, index }
}

function baseline(t, { file, fingerprints }) {
  const previous = process.env.ORGKIT_REVOCATIONS
  const path = file('withdrawals.json')
  process.env.ORGKIT_REVOCATIONS = path
  t.after(() => {
    if (previous === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = previous
  })
  return (...revoked) =>
    write(path, {
      apiVersion: 'orgkit/revocations-v1',
      publishers: [{ namespace: 'readers', fingerprint: fingerprints.readers, revoked }],
    })
}

test('policy intake copies selected signed releases and effective restrictions without execution access', async (t) => {
  const fixture = await setup(t)
  const { options, file, sources, fingerprints, expected, end } = fixture
  await baseline(t, fixture)(withdrawn)
  const original = await readFile(options.policy)
  const preview = await intake(options)
  assert.equal(preview.ready, true)
  assert.deepEqual(preview.issues, [])
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.equal(existsSync(options.destination), false)
  const byName = (a, b) => a.name.localeCompare(b.name)
  assert.deepEqual([...preview.releases].sort(byName), expected.sort(byName))
  assert.deepEqual(
    preview.providers,
    Object.entries(bindings).map(([provider, release]) => ({ provider, release, runner: 'node' })),
  )
  const result = await intake({ ...options, review: preview.review })
  assert.equal(result.output, resolve(options.destination, 'policy.json'))
  assert.deepEqual(await readFile(options.policy), original)
  assert.deepEqual(await read(resolve(options.destination, 'bindings.json')), bindings)
  const policy = await read(result.output)
  assert.deepEqual(policy.providers, {})
  assert.deepEqual(Object.keys(policy.sources).sort(), Object.keys(fingerprints).sort())
  // Check persisted denials directly, before openCatalog can merge the baseline.
  assert.deepEqual([...policy.sources.readers.revoked].sort(), [old, withdrawn])
  for (const [ns, source] of Object.entries(policy.sources)) {
    assert.equal(source.fingerprint, fingerprints[ns])
    assert.deepEqual(source.snapshot, sources[ns].snapshot)
    assert.equal(Date.parse(source.expires), ns === 'readers' ? end - 3600000 : end)
    assert.equal(isAbsolute(source.location) || isAbsolute(source.publicKey), false)
    assert.equal(Object.hasOwn(source, 'tokenEnv'), false)
    const index = await read(resolve(options.destination, source.location, 'index.json'))
    for (const entry of index.packages)
      assert.deepEqual(Object.keys(entry).sort(), ['name', 'sha256', 'signature', 'version'])
  }
  assert.doesNotMatch(
    JSON.stringify([preview, result, policy]),
    /PRIVATE_REGISTRY_ALIAS|private-registry|private-provider|untrusted-index-field/,
  )
  const moved = file('recipient')
  await cp(options.destination, moved, { recursive: true })
  const catalog = await openCatalog(resolve(moved, 'policy.json'))
  assert.equal(catalog.packages.size, expected.length)
  const design = designBlueprint(catalog, {
    root: {
      apiVersion: 'orgkit/v1',
      kind: 'Blueprint',
      name: 'company/portfolio',
      title: 'IT portfolio',
      version: '1.0.0',
      nodes: { tools: { use: root } },
      provides: { version: 'inventory/version@1.0.0' },
      exports: { version: 'tools.gitea' },
    },
  })
  assert.deepEqual(design.resources.map((item) => item.id).sort(), ['tools/cloud', 'tools/gitservice'])
  assert.equal(design.published, false)
})

async function refused(options, review, code, ref) {
  const preview = await intake(options)
  assert.equal(preview.ready, false)
  assert.equal(preview.review, undefined)
  assert.ok(preview.issues.some((issue) => issue.code === code && issue.ref === ref))
  await assert.rejects(intake({ ...options, review }), /review/i)
  assert.equal(existsSync(options.destination), false)
}

test('an effective baseline change invalidates approval even before a selected adapter is withdrawn', async (t) => {
  const fixture = await setup(t)
  const { options, sources } = fixture
  const replace = baseline(t, fixture)
  await replace(withdrawn)
  const initial = await intake(options)
  assert.equal(initial.ready, true)
  const extra = 'd'.repeat(64)
  await replace(withdrawn, extra)
  const fresh = await intake(options)
  assert.equal(fresh.ready, true)
  assert.notEqual(fresh.review, initial.review)
  await assert.rejects(intake({ ...options, review: initial.review }), /review/i)
  assert.equal(existsSync(options.destination), false)
  const adapter = bindings['readers/gitea']
  await replace(withdrawn, extra, sources.readers.snapshot[adapter])
  await refused(options, fresh.review, 'release-revoked', adapter)
})

test('a signed listing cannot bypass a policy snapshot, swapped key or duplicate release', async (t) => {
  const { options, index } = await setup(t)
  const original = await read(options.policy)
  const preview = await intake(options)
  assert.equal(preview.ready, true)
  const ref = 'readers/gitea@1.0.0'
  const drift = structuredClone(original)
  drift.sources.readers.snapshot[ref] = 'f'.repeat(64)
  await write(options.policy, drift)
  await refused(options, preview.review, 'outside-snapshot', ref)
  const changed = structuredClone(original)
  changed.sources.readers.publicKey = changed.sources.operations.publicKey
  await write(options.policy, changed)
  await refused(options, preview.review, 'publisher-key-mismatch', ref)
  await write(options.policy, original)
  const registry = await read(index)
  registry.packages.push(registry.packages.find((entry) => entry.name === 'readers/gitea'))
  await write(index, registry)
  await refused(options, preview.review, 'release-unverified', ref)
})

test('a withdrawn or missing newest range match never falls back to the older signed blueprint', async (t) => {
  const { options, file, end } = await setup(t)
  const { publicKey, privateKey } = await keygen(file('team'))
  const location = file('mirrors', 'team')
  const source = { publicKey, location }
  const publisher = file('publisher.json')
  await write(publisher, { sources: { team: source }, providers: {} })
  const details = file('team-details.json')
  await write(details, {
    namespace: 'team',
    owner: 'Team',
    license: 'MIT',
    source: 'https://example.invalid/team',
    location: 'https://registry.invalid/team',
    expires: new Date(end).toISOString(),
  })
  const child = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'team/inventory',
    version: '1.0.0',
    title: 'Inventory',
    nodes: { tools: { use: root } },
    provides: { gitea: 'inventory/version@1.0.0' },
    exports: { gitea: 'tools.gitea' },
  }
  const previous = await publish(child, location, privateKey)
  const latest = await publish({ ...child, version: '1.1.0' }, location, privateKey)
  await publish(
    { ...child, name: 'team/company', nodes: { tools: { use: 'team/inventory@^1.0.0' } } },
    location,
    privateKey,
  )
  const listing = await profile(publisher, details, privateKey, true)
  const indexes = await read(options.indexes)
  indexes.indexes.team = { file: 'team-listing.json' }
  await write(file('team-listing.json'), listing)
  await write(options.indexes, indexes)
  const policy = await read(options.policy)
  policy.sources.team = { ...source, snapshot: snapshot(listing.data) }
  await write(options.policy, policy)
  const request = { ...options, root: 'team/company@1.0.0' }
  const first = await intake(request)
  assert.equal(first.ready, true)
  const selected = 'team/inventory@1.1.0'
  assert.equal(first.releases.find((r) => r.name === selected).sha256, latest.sha256)
  policy.sources.team.revoked = [latest.sha256]
  await write(options.policy, policy)
  await refused(request, first.review, 'release-revoked', selected)
  delete policy.sources.team.revoked
  await write(options.policy, policy)
  await unlink(file(location, latest.sha256 + '.json'))
  await refused(request, first.review, 'release-unverified', selected)
  assert.ok(existsSync(file(location, previous.sha256 + '.json')))
})
