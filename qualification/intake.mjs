// SPDX-License-Identifier: MIT
// A consumer with no installed providers uses only the public CLI and signed sample.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { online: { type: 'boolean' } },
})
assert(positionals.length <= 1, 'Usage: node qualification/intake.mjs [runtime] [--online]')
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('..', import.meta.url)))
const sample = join(runtime, 'examples/public-catalog/sample')
const namespaces = ['inventory', 'operations', 'readers']
const root = 'operations/tools@1.0.0'
const local = 'consumer/tools@1.0.0'
const contract = 'inventory/version@1.0.0'
const adapters = {
  'readers/gitea': 'readers/gitea-code@1.0.0',
  'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
}
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const home = await mkdtemp(join(tmpdir(), 'orgkit intake-'))
const destination = join(home, 'catalog')
const save = (file, value) =>
  writeFile(join(home, file), JSON.stringify(value), { flag: 'wx', mode: 0o600 })

function command(...args) {
  const result = spawnSync(process.execPath, [join(runtime, 'bin/orgkit.js'), ...args], {
    cwd: home,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      TEMP: home,
      TMP: home,
      TMPDIR: home,
    },
  })
  if (result.error) throw result.error
  return result
}
function run(...args) {
  const { status, stdout, stderr } = command(...args)
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

// Both publisher locations and key pins come from the approved local distribution.
// Compare the signed release bytes to that same distribution, even on an HTTPS run.
async function prepare() {
  const { fingerprints } = await read(join(sample, '../fingerprints.json'))
  const config = await read(join(sample, 'indexes.json'))
  assert.deepEqual(Object.keys(config.indexes).sort(), namespaces)
  assert.equal(new Set(Object.values(fingerprints)).size, 3)
  const publishers = {}
  const expected = {}
  for (const ns of namespaces) {
    const folder = join(sample, ns)
    const listing = await read(join(folder, 'listing.json'))
    const url = listing.data.location
    assert.equal(new URL(url).protocol, 'https:')
    assert.deepEqual(config.indexes[ns], { url: url + '/listing.json' })
    if (!values.online) config.indexes[ns] = { file: join(folder, 'listing.json') }
    const key = createPublicKey(listing.publicKey)
    const signer = fingerprints[ns]
    assert.equal(sha(key.export({ type: 'spki', format: 'der' })), signer)
    publishers[ns] = { fingerprint: signer, location: values.online ? url : folder }
    for (const { name, version, kind, sha256 } of listing.data.packages)
      expected[name + '@' + version] = { kind, sha256, signer }
  }
  const components = Object.keys(adapters).map((provider) => provider + '@1.0.0')
  assert.deepEqual(
    Object.keys(expected).sort(),
    [root, contract, ...components, ...Object.values(adapters)].sort(),
  )
  await save('indexes.json', config)
  const anchors = { apiVersion: 'orgkit/intake-v1', publishers, adapters }
  await save('partial.json', {
    apiVersion: anchors.apiVersion,
    publishers: { operations: publishers.operations },
  })
  await save('approved.json', anchors)
  // Both releases exist. Swapping them must invalidate the previous approval.
  await save('swapped.json', {
    ...anchors,
    adapters: {
      'readers/gitea': adapters['readers/nextcloud'],
      'readers/nextcloud': adapters['readers/gitea'],
    },
  })
  return expected
}

async function receive(expected) {
  const files = (await readdir(home)).sort()
  const args = ['intake', root, destination, '--as', local, '--indexes', 'indexes.json', '--anchors']
  const partial = command(...args, 'partial.json')
  assert.ok([0, 2].includes(partial.status), partial.stderr)
  const missing = JSON.parse(partial.stdout)
  assert.equal(missing.ready, false)
  assert.equal(missing.review, undefined)
  assert.deepEqual(missing.indexErrors, [])
  const unapproved = missing.issues.filter((i) => i.code === 'publisher-unapproved')
  assert.deepEqual([...new Set(unapproved.map((i) => i.namespace))].sort(), ['inventory', 'readers'])
  assert(unapproved.every((i) => i.ref.startsWith(i.namespace + '/') && i.ref.endsWith('@1.0.0')))

  const preview = run(...args, 'approved.json')
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(preview.indexErrors, [])
  assert.equal(preview.providerGrantsAdded, 0)
  assert.equal(preview.executed, false)
  assert.equal(preview.ready, true)
  assert.equal(preview.draft.name, local)
  assert.equal(preview.draft.dependencies, 4)
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  assert.equal(preview.releases.length, 6)
  assert.deepEqual(
    Object.fromEntries(
      preview.releases.map(({ name, kind, sha256, signer }) => [name, { kind, sha256, signer }]),
    ),
    expected,
  )
  assert.equal(preview.providers.length, 2)
  assert.deepEqual(
    Object.fromEntries(preview.providers.map(({ provider, release }) => [provider, release])),
    adapters,
  )
  assert(preview.providers.every((p) => p.runner === 'node'))
  assert.deepEqual((await readdir(home)).sort(), files)
  const changed = run(...args, 'swapped.json')
  assert.deepEqual(changed.issues, [])
  assert.equal(changed.ready, true)
  assert.match(changed.review, /^[0-9a-f]{64}$/)
  assert.notEqual(changed.review, preview.review)
  const stale = command(...args, 'swapped.json', '--review', preview.review)
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /review/i)
  assert.deepEqual((await readdir(home)).sort(), files)
  const approved = run(...args, 'approved.json', '--review', preview.review)
  assert.equal(approved.review, preview.review)
  assert.deepEqual(approved.draft, preview.draft)
  assert.equal(approved.output, join(destination, 'policy.json'))
  return approved
}

async function inspect(policy, expected) {
  const { providers, sources } = await read(policy)
  assert.deepEqual(providers, {})
  assert.deepEqual(Object.keys(sources).sort(), namespaces)
  for (const ns of namespaces) {
    const source = sources[ns]
    const folder = resolve(destination, source.location)
    const key = resolve(destination, source.publicKey)
    assert(folder.startsWith(destination + sep))
    assert(key.startsWith(destination + sep))
    assert.equal(source.tokenEnv, undefined)
    const listing = await read(join(sample, ns, 'listing.json'))
    assert.equal(await readFile(key, 'utf8'), listing.publicKey)
    const snapshot = {}
    for (const { name, version, sha256 } of listing.data.packages) {
      snapshot[name + '@' + version] = sha256
      const file = sha256 + '.json'
      const bytes = await readFile(join(folder, file))
      assert.equal(sha(bytes), sha256)
      assert.deepEqual(bytes, await readFile(join(sample, ns, file)))
    }
    assert.deepEqual(source.snapshot, snapshot)
  }
  const catalog = run('catalog', '--policy', policy)
  assert.equal(catalog.length, 6)
  for (const { manifest, sha256, signer } of catalog)
    assert.deepEqual(
      { kind: manifest.kind, sha256, signer },
      expected[manifest.name + '@' + manifest.version],
    )
}

async function pinnedManifest(file, sha256, expected) {
  const bytes = await readFile(file)
  assert.equal(sha(bytes), sha256)
  const manifest = JSON.parse(bytes)
  const pins = manifest.metadata['orgkit.dependencies'].selections
  assert.equal(Object.keys(pins).length, 4)
  for (const [ref, { kind, sha256, signer }] of Object.entries(expected))
    if (kind !== 'Adapter') assert.deepEqual(pins[ref], { version: '1.0.0', sha256, signer })
  return manifest
}

async function reuse(policy, draft, expected) {
  const file = join(destination, 'draft.json')
  const manifest = await pinnedManifest(file, draft.sha256, expected)
  assert.equal(manifest.name + '@' + manifest.version, local)
  assert.equal(manifest.kind, 'Blueprint')
  assert.deepEqual(manifest.nodes, { imported: { use: root } })
  assert.deepEqual(manifest.provides, { gitea: contract, nextcloud: contract })
  assert.deepEqual(manifest.exports, { gitea: 'imported.gitea', nextcloud: 'imported.nextcloud' })
  assert.deepEqual(Object.keys(manifest.inputs?.properties ?? {}), [])
  const checked = run('design', file, '--policy', policy)
  assert.deepEqual(checked.parameters, [])
  assert.deepEqual(checked.manifest, manifest)
  assert.equal(checked.review, draft.sha256)
  assert.equal(checked.resources.length, 2)

  await save('teams.json', {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'consumer/teams',
    version: '1.0.0',
    title: 'Web and mobile project tools',
    nodes: { web: { use: root }, mobile: { use: root } },
    provides: { webgit: contract, mobilegit: contract },
    exports: { webgit: 'web.gitea', mobilegit: 'mobile.gitea' },
  })
  const report = run('design', 'teams.json', '--policy', policy, '--save', 'pinned.json')
  assert.equal(report.scope, 'design')
  assert.equal(report.published, false)
  assert.deepEqual(report.resources.map((r) => r.id).sort(), [
    'mobile/cloud',
    'mobile/gitservice',
    'web/cloud',
    'web/gitservice',
  ])
  await pinnedManifest(join(home, 'pinned.json'), report.review, expected)
  const denied = command('plan', 'pinned.json', '--policy', policy)
  assert.equal(denied.status, 1)
  assert.match(denied.stderr, /Provider denied/)
  assert.deepEqual((await read(policy)).providers, {})
  return report.resources.length
}

try {
  const expected = await prepare()
  const { output: policy, draft } = await receive(expected)
  await inspect(policy, expected)
  const resources = await reuse(policy, draft, expected)
  console.log(
    JSON.stringify(
      {
        source: values.online ? 'HTTPS' : 'local',
        root,
        draft: draft.name,
        publishers: namespaces,
        releases: Object.keys(expected).length,
        staleReviewRejected: true,
        providerGrants: 0,
        resources,
        executed: false,
      },
      null,
      2,
    ),
  )
} finally {
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
