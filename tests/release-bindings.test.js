import assert from 'node:assert/strict'
import { copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { updateGraph } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { bundle, install } from '../core/ecosystem.js'
import { digest, read, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { scaffold } from '../core/setup.js'
import { scratch } from './support.js'

const provider = 'sample/notice'
const adapter = 'sample/code@1.0.0'
const mapping = { [provider]: adapter }

async function setup(t) {
  const { folder, policy } = await scaffold(provider, resolve(await scratch(t), 'project'))
  const path = (file) => resolve(folder, file)
  const store = path('registries/sample'),
    key = path('keys/sample.key')
  const component = await read(path('component.json'))
  await publish({ ...component, version: '1.1.0' }, store, key)
  await mkdir(path('build/src'), { recursive: true })
  for (const name of ['src/main.mjs', 'other.mjs'])
    await copyFile(path('adapter.mjs'), path('build/' + name))
  const build = path('provenance.json')
  await write(build, {
    entry: 'src/main.mjs',
    source: 'https://example.test',
    revision: 'abc',
    builder: 'fixture',
    license: 'MIT',
  })
  await bundle('sample/code', '1.0.0', path('build'), store, key, undefined, build)
  await write(policy, { sources: (await read(policy)).sources, providers: {} })
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'local/trial',
    version: '1.0.0',
    title: 'Trial',
    kind: 'Blueprint',
    nodes: {
      first: { use: provider + '@1.0.0' },
      second: { use: provider + '-suite@1.0.0' },
      third: { use: provider + '@~1.1.0' },
    },
  }
  const catalog = await openCatalog(policy)
  const { selections, resources } = updateGraph(catalog, root)
  return { path, policy, root, catalog, selections, resources }
}

test('binding a signed bundle to design and installation checks every selected version and the exact entry', async (t) => {
  const { path, policy, root, catalog, selections, resources } = await setup(t)
  const report = releaseBindings({ packages: catalog.packages }, selections, resources, mapping, false)
  assert.deepEqual(report.adapters, [{ provider, release: adapter, runner: 'node' }])
  const refs = [...catalog.packages.keys()].sort()
  assert.equal(refs.length, 5)
  assert.deepEqual(
    report.subject,
    refs.map((name) => ({ name, digest: { sha256: catalog.packages.get(name).sha256 } })),
  )
  assert.deepEqual(
    report.publishers,
    refs.map((name) => ({ name, signer: catalog.packages.get(name).signer })),
  )
  const args = [policy, provider + '@1.0.0', adapter, path('staged')]
  const { output } = await install(...args, (await install(...args)).review)
  const installed = await openCatalog(output)
  const grant = installed.policy.providers[provider]
  assert.throws(
    () => releaseBindings(installed, selections, resources, mapping, true),
    /component release/,
  )
  grant.releases.push(installed.packages.get(provider + '@1.1.0').sha256)
  const { lock, steps } = await compose(installed, root)
  const check = () => releaseBindings(installed, lock.selections, steps, mapping, true)
  assert.deepEqual(check(), report)

  // Both entry files have the identical content digest and inventory root.
  grant.file = path('staged/code/other.mjs')
  await compose(installed, root)
  assert.throws(check, /Installed adapter/)
  grant.file = 'staged/code/src/main.mjs'
  grant.inventoryRoot = 'staged/code'
  assert.deepEqual(check(), report)
  for (const change of [
    { runner: 'remote' },
    { runner: 'python' },
    { inventory: '0'.repeat(64) },
    { sha256: '0'.repeat(64) },
    { origin: { ...grant.origin, namespace: 'wrong' } },
    { origin: { ...grant.origin, release: 'f'.repeat(64) } },
    { origin: { ...grant.origin, signer: '0'.repeat(64) } },
    { origin: undefined },
    { inventoryRoot: 'staged/code/src' },
    { packages: [] },
    { releases: undefined },
  ]) {
    installed.policy.providers[provider] = { ...grant, ...change }
    assert.throws(check, /Installed adapter/)
  }
})

test('catalog-only adapter evidence rejects ambiguous mappings, altered files and conflicting selections', async (t) => {
  const {
    catalog: { packages },
    selections,
    resources,
  } = await setup(t)
  const project = { packages, selections, resources, mapping }
  function reject(change) {
    const data = structuredClone(project)
    change(data, data.packages.get(adapter).manifest)
    assert.throws(() =>
      releaseBindings({ packages: data.packages }, data.selections, data.resources, data.mapping, false),
    )
  }
  reject((d) => (d.mapping = {}))
  reject((d) => (d.mapping['sample/unused'] = adapter))
  reject((d) => (d.mapping[provider] = 'sample/code@^1.0.0'))
  reject((d) => (d.mapping[provider] = provider + '@1.0.0'))
  reject((d) => (d.resources[0].provider = 'other/driver'))
  reject((d) => (d.packages.get(adapter).signer = 'bad'))
  reject((d) => (d.packages.get(adapter).sha256 = 'bad'))
  reject((d) => (d.selections[provider + '@1.0.0'].version = '1.1.0'))
  reject((d) => (d.selections[provider + '@~1.1.0'].sha256 = 'a'.repeat(64)))
  reject((d, m) => (m.sha256 = 'b'.repeat(64)))
  reject((d, m) => (m.runner = 'python'))
  reject((d, m) => (m.content += '\n'))
  reject((d, m) => (m.metadata.bundle.payload['other.mjs'] = { length: 2 }))
  reject((d, m) => (m.metadata.bundle.payload['other.mjs'] += '\n'))
  reject((d, m) => (m.metadata.bundle.payload['src/main.mjs'] = m.content))
  reject((d, m) => m.metadata.bundle.files.reverse())
  reject((d, m) => (m.metadata.bundle.inventory = 'a'.repeat(64)))
  for (const name of ['src', 'extra.key'])
    reject((d, m) => {
      const b = m.metadata.bundle
      b.payload[name] = b.payload['other.mjs']
      delete b.payload['other.mjs']
      b.files[0][0] = name
      b.inventory = digest(b.files)
    })
})

test('one single-file release can serve different providers without duplicating subjects', async (t) => {
  const { path, policy, root } = await setup(t)
  const second = 'sample/alternate',
    release = 'sample/plain@1.0.0'
  const store = path('registries/sample'),
    key = path('keys/sample.key')
  const component = await read(path('component.json'))
  await publish({ ...component, name: second, provider: second }, store, key)
  await publishAdapter('sample/plain', '1.0.0', path('adapter.mjs'), store, key)
  root.nodes.extra = { use: second + '@1.0.0' }
  const catalog = await openCatalog(policy)
  const { selections, resources } = updateGraph(catalog, root)
  const report = releaseBindings(
    catalog,
    selections,
    resources,
    { [provider]: release, [second]: release },
    false,
  )
  assert.deepEqual(
    report.adapters,
    [second, provider].map((provider) => ({ provider, release, runner: 'node' })),
  )
  assert.equal(report.subject.filter((s) => s.name === release).length, 1)
  assert.ok(!report.subject.some((s) => s.name === adapter))
  assert.deepEqual(
    report.publishers.map((s) => s.name),
    report.subject.map((s) => s.name),
  )
})
