import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { read, sha, write } from '../core/io.js'
import { prepareRelease } from '../core/pins.js'
import { openCatalog, publish } from '../core/registry.js'
import { packBlueprint, unpackBlueprint } from '../core/transfer.js'
import { fixture } from './support.js'

const ref = 'north/onboarding@1.0.0'
const adapter = 'relay/local@1.0.0'
const dependency = 'atlas/sqlite-crm@1.1.0'
const unrelated = 'atlas/sqlite-crm@1.0.0'

async function published(t) {
  const { base, catalog, root, policy } = await fixture(t)
  const file = (name) => resolve(base, name)
  root.name = 'north/onboarding'
  const plan = await compose(catalog, root)
  const { manifest } = prepareRelease(catalog, root, plan)
  await publish(manifest, file('registries/north'), file('keys/north.key'))
  await publishAdapter(
    'relay/local',
    '1.0.0',
    file('workflows.mjs'),
    file('registries/relay'),
    file('keys/relay.key'),
  )
  const pins = Object.entries(plan.lock.selections).map(
    ([name, pin]) => name.split('@')[0] + '@' + pin.version,
  )
  const refs = [...new Set([ref, ...pins])].sort()
  const archive = file('transfer.json')
  const out = file('offline')
  const pack = [policy, ref, archive, [adapter]]
  return { file, policy, archive, out, pack, refs, sender: await openCatalog(policy) }
}

test('a reviewed transfer carries only the signed blueprint, dependencies and selected adapter', async (t) => {
  const { file, policy, archive, out, pack, refs, sender } = await published(t)
  // An unrelated unavailable publisher must not block export.
  const unused = { location: 'absent', publicKey: 'absent.pub' }
  const index = file('registries/atlas/index.json')
  const data = await read(index)
  for (const entry of data.packages) entry.privateNote = 'Operator notes stay private'
  await write(index, data)
  sender.policy.sources.atlas.tokenEnv = 'LOCAL_REGISTRY_TOKEN'
  await write(policy, { ...sender.policy, sources: { ...sender.policy.sources, unused } })
  const preview = await packBlueprint(...pack)
  assert.equal(preview.root, ref)
  assert.equal(existsSync(archive), false)
  const sent = await packBlueprint(...pack, preview.review)
  assert.equal(sent.sha256, preview.sha256)
  assert.equal(sent.sha256, sha(await readFile(archive)))
  const selected = [...refs, adapter].sort()
  const expected = {
    apiVersion: 'orgkit/transfer-v1',
    root: ref,
    adapters: [adapter],
    records: selected.map((name) => sender.proofs.get(name)),
  }
  assert.equal(await readFile(archive, 'utf8'), JSON.stringify(expected) + '\n')
  await assert.rejects(packBlueprint(...pack, preview.review), /EEXIST/)

  // The receiving operator has trusted public keys but no connection to the registries.
  await rename(file('registries'), file('withdrawn'))
  const recipient = file('recipient.json')
  await write(recipient, sender.policy)
  const unpack = [recipient, archive, out, sent.sha256]
  const proposed = await unpackBlueprint(...unpack)
  assert.equal(proposed.root, ref)
  assert.equal(existsSync(out), false)
  await assert.rejects(unpackBlueprint(...unpack, preview.review), /review/i)
  assert.equal(existsSync(out), false)
  await unpackBlueprint(...unpack, proposed.review)
  await assert.rejects(unpackBlueprint(...unpack, proposed.review), /EEXIST/)
  await rename(file('keys'), file('withdrawn-keys'))
  const imported = await openCatalog(resolve(out, 'policy.json'))
  assert.deepEqual(imported.policy.providers, {})
  for (const source of Object.values(imported.policy.sources)) {
    assert.equal(source.tokenEnv, undefined)
    for (const local of [source.location, source.publicKey])
      assert.ok(resolve(out, local).startsWith(out + sep))
  }
  assert.deepEqual([...imported.packages.keys()].sort(), selected)
  for (const name of selected) assert.deepEqual(imported.packages.get(name), sender.packages.get(name))
  await assert.rejects(compose(imported, imported.packages.get(ref).manifest), /Provider denied/)
})

test('export requires a prepared root and fresh approval for added code', async (t) => {
  const { policy, archive, pack, refs, sender } = await published(t)
  await assert.rejects(packBlueprint(policy, 'north/sales-hub@1.0.0', archive), /prepared|dependencies/i)
  await assert.rejects(packBlueprint(policy, ref, archive, [dependency]), /adapter/i)
  const preview = await packBlueprint(policy, ref, archive)
  await assert.rejects(packBlueprint(...pack, preview.review), /review/i)
  assert.equal(existsSync(archive), false)
  await packBlueprint(policy, ref, archive, [], preview.review)
  const doc = await read(archive)
  assert.deepEqual(doc.adapters, [])
  assert.deepEqual(
    doc.records,
    refs.map((name) => sender.proofs.get(name)),
  )
})

test('import verifies every record and the exact set even with a matching archive digest', async (t) => {
  const { policy, archive, pack, out, sender } = await published(t)
  await packBlueprint(...pack, (await packBlueprint(...pack)).review)
  const original = await read(archive)
  await assert.rejects(unpackBlueprint(policy, archive, out, '0'.repeat(64)), /digest|sha256/i)
  async function reject(text, reason) {
    const bytes = Buffer.from(text)
    await writeFile(archive, bytes)
    await assert.rejects(unpackBlueprint(policy, archive, out, sha(bytes)), reason)
    assert.equal(existsSync(out), false)
  }
  const json = JSON.stringify(original)
  const malformed = /Noncanonical transfer encoding/
  await reject(json, malformed) // Missing final LF
  await reject(JSON.stringify({ ...original, records: Array(513).fill({}) }) + '\n', /512 releases/)
  await reject(JSON.stringify({ ...original, adapters: Array(33).fill(adapter) }) + '\n', /32 adapters/)
  await reject(json.replace('"root":', '"root":"north/other@1.0.0","root":') + '\n', malformed)
  const extra = sender.proofs.get(unrelated)
  const index = original.records.findIndex(
    ({ entry }) => entry.sha256 === sender.packages.get(dependency).sha256,
  )
  assert.ok(index >= 0)
  for (const [change, reason] of [
    [(r) => Object.assign(r[index].entry, { signature: extra.entry.signature }), /Untrusted signature/],
    [(r) => Object.assign(r[index], { bytes: extra.bytes }), /Digest mismatch/],
    [(r) => r.splice(index, 1), /No compatible release/],
    [(r) => r.splice(index, 0, extra), /Unexpected release/],
    [(r) => r.splice(index, 0, r[index]), /Duplicate or unordered/],
    [(r) => r.reverse(), /Duplicate or unordered/],
  ]) {
    const doc = structuredClone(original)
    change(doc.records)
    await reject(JSON.stringify(doc) + '\n', reason)
  }
})

test('recipient trust is checked again for transitive packages when approving an import', async (t) => {
  const { policy, archive, pack, out, sender } = await published(t)
  const { sha256 } = await packBlueprint(...pack, (await packBlueprint(...pack)).review)
  const unpack = [policy, archive, out, sha256]
  sender.policy.sources.atlas.expires = '2099-01-01T00:00:00Z'
  await write(policy, sender.policy)
  const { review } = await unpackBlueprint(...unpack)
  const hash = sender.packages.get(dependency).sha256
  for (const [restriction, reason] of [
    [{ publicKey: 'keys/north.pub' }, /signature/i],
    [{ publicKey: 'keys/north.pub', previousKeys: ['keys/atlas.pub'] }, /signature/i],
    [{ revoked: [hash] }, /revoked/i],
    [{ expires: '2000-01-01T00:00:00Z' }, /expired/i],
    [{ snapshot: { [unrelated]: sender.packages.get(unrelated).sha256 } }, /snapshot/i],
  ]) {
    const recipient = structuredClone(sender.policy)
    Object.assign(recipient.sources.atlas, restriction)
    await write(policy, recipient)
    await assert.rejects(unpackBlueprint(...unpack, review), reason)
    assert.equal(existsSync(out), false)
  }
  const expires = '2098-01-01T00:00:00Z'
  sender.policy.sources.atlas.expires = expires
  await write(policy, sender.policy)
  await assert.rejects(unpackBlueprint(...unpack, review), /review/i)
  assert.equal(existsSync(out), false)
  const updated = await unpackBlueprint(...unpack)
  await unpackBlueprint(...unpack, updated.review)
  assert.equal((await read(resolve(out, 'policy.json'))).sources.atlas.expires, expires)
})

test('a recipient can forward the identical project without sender credentials or a registry', async (t) => {
  const { base } = await fixture(t)
  const sample = 'examples/project-transfer/sample/'
  const archive = sample + 'review.json'
  const sha256 = (await readFile(sample + 'SHA256.txt', 'utf8')).trim()
  const receive = [sample + 'trust.json', archive, resolve(base, 'received'), sha256]
  const preview = await unpackBlueprint(...receive)
  assert.equal(preview.releases.length, 12)
  const { output, root, adapters } = await unpackBlueprint(...receive, preview.review)
  const copy = resolve(base, 'copy.json')
  const args = [output, root, copy, adapters.reverse()]
  const plan = await packBlueprint(...args)
  assert.equal(plan.sha256, sha256)
  await packBlueprint(...args, plan.review)
  assert.deepEqual(await readFile(copy), await readFile(archive))
})
