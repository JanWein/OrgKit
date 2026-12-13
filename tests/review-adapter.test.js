import assert from 'node:assert/strict'
import { link, readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { reviewAdapter } from '../core/adapter-starter.js'
import { treeDigest } from '../core/artifacts.js'
import { pretty, read, sha, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { starter } from '../core/starter.js'
import { fixture } from './support.js'

async function draft(t) {
  const { base, policy, catalog } = await fixture(t)
  const folder = resolve(base, 'draft')
  const root = resolve(folder, 'adapter')
  const { manifest, contracts } = await starter(
    'adapter',
    'north/filter',
    folder,
    policy,
    'relay/segment@1.0.0',
    'node',
  )
  const release = (ns, m) =>
    publish(m, resolve(base, 'registries', ns), resolve(base, 'keys', ns + '.key'))
  return {
    base,
    policy,
    catalog,
    root,
    manifest,
    contracts,
    release,
    review: () => reviewAdapter(folder, policy),
  }
}

test('adapter review inventories edited handlers without loading them or granting permissions', async (t) => {
  const { root, manifest, review, base, policy } = await draft(t)
  const original = await readFile(policy)
  const before = await review()
  assert.equal(before.handlerChanged, false)
  assert.equal(before.componentDigest, sha(pretty(await read(manifest))))
  assert.equal(before.inventory, await treeDigest(root))
  const marker = resolve(base, 'executed')
  await writeFile(
    resolve(root, 'handlers.mjs'),
    'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ',"executed")',
  )
  const after = await review()
  assert.equal(after.handlerChanged, true)
  assert.equal(after.executed, false)
  assert.equal(after.providerGrantsAdded, 0)
  assert.notEqual(after.inventory, before.inventory)
  assert.equal(after.inventory, await treeDigest(root))
  assert.equal(after.files.length, 5)
  assert.deepEqual(
    after.actions.map(({ port, action }) => [port, action]),
    [['contacts', 'search']],
  )
  await assert.rejects(readFile(marker), { code: 'ENOENT' })
  assert.deepEqual(await readFile(policy), original)
})

test('adapter review refuses changed routing, SDK, additional files, links and edited interfaces', async (t) => {
  const { root, manifest, contracts, review, base } = await draft(t)
  for (const name of ['routes.json', 'provider.mjs', 'adapter.mjs', 'LICENSE']) {
    const file = resolve(root, name)
    const bytes = await readFile(file)
    await writeFile(file, 'changed')
    await assert.rejects(review(), /Generated adapter file changed/)
    await writeFile(file, bytes)
  }
  const extra = resolve(root, 'extra')
  await writeFile(extra, '')
  await assert.rejects(review(), /Unexpected or missing/)
  await unlink(extra)
  const alias = resolve(base, 'alias')
  await link(resolve(root, 'handlers.mjs'), alias)
  await assert.rejects(review(), /bounded regular file/)
  await unlink(alias)
  await writeFile(resolve(root, 'handlers.mjs'), Buffer.alloc(800000))
  await assert.rejects(review(), /Encoded adapter payload exceeds/)
  const m = await read(manifest)
  await write(manifest, { ...m, requires: {} })
  await assert.rejects(review(), /interface changed at requires/)
  await write(manifest, m)
  const data = await read(contracts)
  data.provides.contacts.sha256 = 'f'.repeat(64)
  await write(contracts, data)
  await assert.rejects(review(), /Contracts or selected releases changed/)
})

test('a standard can have implementation-specific configuration without changing its output', async (t) => {
  const { base, policy } = await fixture(t)
  const folder = resolve(base, 'independent')
  const { manifest } = await starter('adapter', 'north/source', folder, policy, 'atlas/contacts@1.0.0')
  const m = await read(manifest)
  m.inputs = {
    type: 'object',
    properties: { project: { type: 'string' } },
    required: ['project'],
    additionalProperties: false,
  }
  await write(manifest, m)
  assert.equal((await reviewAdapter(folder, policy)).componentDigest, sha(pretty(m)))
  await write(manifest, { ...m, provides: { other: 'atlas/contacts@1.0.0' } })
  await assert.rejects(reviewAdapter(folder, policy), /interface changed at provides/)
})

test('review detects a newly selected input release even when the output stays pinned', async (t) => {
  const { catalog, release, review } = await draft(t)
  const { requires, provides } = await review()
  assert.equal(requires.source.request, 'atlas/contacts@^1.0.0')
  assert.equal(provides.contacts.request, 'atlas/contacts@1.0.0')
  await release('atlas', { ...catalog.packages.get(provides.contacts.ref).manifest, version: '1.1.0' })
  await assert.rejects(review(), /Contracts or selected releases changed/)
})

test('review distinguishes a matching publication, changed bytes and a withdrawn component', async (t) => {
  const { policy, manifest, release, review } = await draft(t)
  const m = await read(manifest)
  const expected = await review()
  await release('north', m)
  assert.deepEqual(await review(), expected)
  await write(manifest, { ...m, title: 'Updated filter' })
  await assert.rejects(review(), /Existing release differs/)
  await write(manifest, m)
  const config = await read(policy)
  config.sources.north.revoked = [expected.componentDigest]
  await write(policy, config)
  await assert.rejects(review(), /Revoked component release/)
  await write(manifest, { ...m, version: '1.0.1' })
  assert.equal((await review()).component, 'north/filter@1.0.1')
  config.sources.relay.revoked = [expected.source.sha256]
  await write(policy, config)
  await assert.rejects(review(), /approved catalog/)
})
