import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { profile } from '../core/ecosystem.js'
import { intake } from '../core/intake.js'
import { sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { scratch } from './support.js'

const root = 'teams/workspace@1.0.0'
const contract = 'standards/revision@1.0.0'
const component = 'tools/git@^1.0.0'
const nested = 'tools/project@~1.0.0'
const provider = 'workbench/git'
const adapter = 'runtime/git@1.0.0'

async function graph(t, changePins) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const sources = {},
    publishers = {},
    indexes = {}
  for (const namespace of ['teams', 'tools', 'standards', 'runtime']) {
    const { publicKey } = await keygen(file(namespace))
    const location = file('registries/' + namespace)
    sources[namespace] = { publicKey, location }
    publishers[namespace] = { location, fingerprint: publicFingerprint(await readFile(publicKey)) }
  }
  async function release(name, kind, fields, version = '1.0.0') {
    const ns = name.split('/')[0]
    const manifest = { apiVersion: 'orgkit/v1', kind, name, version, title: name, ...fields }
    const { sha256 } = await publish(manifest, sources[ns].location, file(ns + '.key'))
    return { version, sha256, signer: publishers[ns].fingerprint }
  }
  const provides = { revision: contract }
  const capability = await release('standards/revision', 'Capability', { schema: { type: 'string' } })
  const selected = await release('tools/git', 'Component', { provider, provides })
  const newer = await release('tools/git', 'Component', { provider, provides }, '1.1.0')
  const code = Buffer.from('throw Error("Intake must not run providers")')
  await release('runtime/git', 'Adapter', {
    runner: 'node',
    sha256: sha(code),
    content: code.toString('base64'),
  })
  function blueprint(name, use, selections) {
    return release(name, 'Blueprint', {
      provides,
      nodes: { child: { use } },
      exports: { revision: 'child.revision' },
      metadata: { 'orgkit.dependencies': { apiVersion: 'orgkit/dependencies-v1', selections } },
    })
  }
  const inner = { [contract]: capability, [component]: selected }
  const outer = structuredClone(inner)
  // Sign every layer after the change so each negative case has valid manifest signatures.
  changePins?.(inner, outer)
  outer[nested] = await blueprint('tools/project', component, inner)
  await blueprint('teams/workspace', nested, outer)

  const policy = file('author.json')
  await write(policy, { sources, providers: {} })
  for (const namespace of Object.keys(sources)) {
    const details = file(namespace + '.json')
    await write(details, {
      namespace,
      owner: namespace,
      license: 'MIT',
      source: 'https://example.invalid/' + namespace,
      location: 'https://registry.invalid/' + namespace,
      expires: new Date(Date.now() + 86400000).toISOString(),
    })
    const listing = namespace + '.listing.json'
    await write(file(listing), await profile(policy, details, file(namespace + '.key'), true))
    indexes[namespace] = { file: listing }
  }
  // The newer release is in the signed listing and registry index, but its blob is unavailable.
  await unlink(resolve(sources.tools.location, newer.sha256 + '.json'))
  const options = {
    root,
    destination: file('consumer'),
    anchors: file('anchors.json'),
    indexes: file('indexes.json'),
  }
  const anchors = { apiVersion: 'orgkit/intake-v1', publishers, adapters: { [provider]: adapter } }
  await write(options.anchors, anchors)
  await write(options.indexes, { apiVersion: 'orgkit/indexes-v1', indexes })
  return { options, anchors, selected }
}

test('intake follows signed nested ranges and reads only the pinned releases', async (t) => {
  const { options, selected } = await graph(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected registry request'))
  const preview = await intake(options)
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.ready, true)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.equal(existsSync(options.destination), false)
  const expected = [root, contract, 'tools/project@1.0.0', 'tools/git@1.0.0', adapter].sort()
  assert.deepEqual(preview.releases.map((r) => r.name).sort(), expected)
  assert.deepEqual(
    preview.releases.find((r) => r.kind === 'Component'),
    {
      name: 'tools/git@1.0.0',
      kind: 'Component',
      sha256: selected.sha256,
      signer: selected.signer,
    },
  )
  assert.deepEqual(preview.providers, [{ provider, release: adapter, runner: 'node' }])
  const approved = await intake({ ...options, review: preview.review })
  assert.equal(approved.output, resolve(options.destination, 'policy.json'))
  const catalog = await openCatalog(approved.output)
  assert.deepEqual([...catalog.packages.keys()].sort(), expected)
  assert.deepEqual(catalog.policy.providers, {})
  assert.equal(fetch.mock.callCount(), 0)
})

async function incomplete(options) {
  const preview = await intake(options)
  assert.equal(preview.ready, false)
  assert.ok(preview.issues.length)
  assert.equal(preview.review, undefined)
  assert.equal(existsSync(options.destination), false)
  return preview
}

for (const [problem, expected, change] of [
  [
    'a missing nested selection',
    'invalid-pin',
    (inner) => {
      delete inner[component]
    },
  ],
  [
    'an unused nested selection',
    'invalid-composition',
    (inner) => {
      inner['tools/git@1.0.0'] = inner[component]
    },
  ],
  [
    'a conflicting nested pin',
    'invalid-pin',
    (inner) => {
      inner[component].sha256 = 'a'.repeat(64)
    },
  ],
  [
    'a signer shared by both pins but different from the publisher',
    'pin-mismatch',
    (inner, outer) => {
      inner[component].signer = outer[component].signer = inner[contract].signer
    },
  ],
]) {
  test('intake rejects a signed graph with ' + problem, async (t) => {
    const { options } = await graph(t, change)
    const preview = await incomplete(options)
    assert.ok(
      preview.issues.some((i) => i.code === expected),
      JSON.stringify(preview.issues),
    )
  })
}

test('intake reports missing publishers on independent branches together', async (t) => {
  const { options, anchors } = await graph(t)
  delete anchors.publishers.standards
  delete anchors.publishers.tools
  await write(options.anchors, anchors)
  const preview = await incomplete(options)
  const missing = preview.issues.filter((i) => i.code === 'publisher-unapproved')
  assert.deepEqual(new Set(missing.map((i) => i.namespace)), new Set(['standards', 'tools']))
  await assert.rejects(intake({ ...options, review: '0'.repeat(64) }), /review/i)
  assert.equal(existsSync(options.destination), false)
})

test('intake requires an explicit Adapter release for the selected provider', async (t) => {
  const { options, anchors } = await graph(t)
  delete anchors.adapters
  await write(options.anchors, anchors)
  const preview = await incomplete(options)
  assert.deepEqual(preview.providers, [{ provider }])
  anchors.adapters = { [provider]: 'tools/git@1.0.0' }
  await write(options.anchors, anchors)
  const wrongKind = await incomplete(options)
  assert.ok(wrongKind.issues.some((i) => i.code === 'wrong-kind' && i.ref === 'tools/git@1.0.0'))
})
