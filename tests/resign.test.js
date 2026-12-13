import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { read, write, sha } from '../core/io.js'
import {
  cacheSelections,
  keygen,
  openCatalog,
  publish,
  publicFingerprint,
  signatureData,
} from '../core/registry.js'
import { inspectProfile, install, profile, trust } from '../core/ecosystem.js'
import { publishAdapter } from '../core/distribution.js'
import { compose } from '../core/compose.js'
import { prepareRelease } from '../core/pins.js'
import { resign } from '../core/resign.js'
import { rotatePublisher } from '../core/rotation.js'
import { scaffold } from '../core/setup.js'
import { scratch } from './support.js'

async function publisher(t) {
  const dir = await scratch(t)
  const file = (name) => resolve(dir, name)
  const { policy, blueprint } = await scaffold('guild/note', file('publisher'))
  const key = file('publisher/keys/guild.key')
  const store = file('publisher/registries/guild')
  const details = file('details.json')
  await write(details, {
    namespace: 'guild',
    source: 'https://example.org/source',
    location: 'https://example.org/guild',
    owner: 'Example',
    license: 'MIT',
    expires: '2099-01-01T00:00:00Z',
  })
  const listing = file('listing.json')
  const destination = file('next')
  const replacement = await keygen(file('new'))
  const args = [policy, listing, destination, replacement.privateKey]
  return { file, policy, key, blueprint, store, details, listing, destination, replacement, args }
}

test('a publisher re-signs exact bytes, retaining old pins and requiring fresh consumer evidence', async (t) => {
  const { file, policy, key, blueprint, store, details, listing, destination, replacement } =
    await publisher(t)
  await publishAdapter('guild/code', '1.0.0', file('publisher/adapter.mjs'), store, key)
  // An external writer can sign bytes with a different whitespace convention.
  const originalIndex = resolve(store, 'index.json')
  const index = await read(originalIndex)
  const entry = index.packages[0]
  const compact = JSON.stringify(await read(resolve(store, entry.sha256 + '.json'))) + '\r\n'
  entry.sha256 = sha(compact)
  entry.signature = sign(null, signatureData(entry), await readFile(key)).toString('base64')
  entry.privateNote = 'local-only'
  await writeFile(resolve(store, entry.sha256 + '.json'), compact)
  await write(originalIndex, index)
  const original = await openCatalog(policy)
  const root = { ...(await read(blueprint)), name: 'guild/shared' }
  const plan = await compose(original, root)
  const { lock } = plan
  const pinned = prepareRelease(original, root, plan).manifest
  assert.deepEqual((await compose(original, pinned)).lock.selections, lock.selections)
  await publish(pinned, store, key)
  const before = await readFile(originalIndex)
  const offer = await profile(policy, details, key, true)
  await write(listing, { ...offer, privateNote: 'local-only' })
  const args = [
    'resign-snapshot',
    listing,
    destination,
    '--policy',
    policy,
    '--key',
    replacement.privateKey,
  ]
  const cli = async (...extra) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args, ...extra], {
          windowsHide: true,
        })
      ).stdout,
    )
  const preview = await cli()
  assert.equal(preview.previousFingerprint, inspectProfile(offer).fingerprint)
  assert.equal(preview.fingerprint, publicFingerprint(await readFile(replacement.publicKey)))
  assert.deepEqual(preview.affectedBlueprints, ['guild/shared@1.0.0'])
  assert.equal(preview.adapters, 1)
  assert.equal(existsSync(destination), false)
  const result = await cli('--review', preview.review)
  assert.equal(result.exported, true)
  assert.deepEqual(await readFile(originalIndex), before)
  const signedFile = resolve(destination, 'listing.json')
  assert.deepEqual((await read(signedFile)).data, offer.data)
  assert.equal(sha(await readFile(signedFile)), result.listing)
  assert.equal(sha(await readFile(resolve(destination, 'index.json'))), result.index)
  const names = await readdir(destination)
  assert.deepEqual(
    names.sort(),
    ['index.json', 'listing.json', ...offer.data.packages.map((m) => m.sha256 + '.json')].sort(),
  )
  for (const name of names) {
    const bytes = await readFile(resolve(destination, name))
    assert.doesNotMatch(bytes.toString(), /PRIVATE KEY|local-only/)
    if (/^[a-f0-9]{64}\.json$/.test(name)) assert.deepEqual(bytes, await readFile(resolve(store, name)))
  }
  const consumer = file('consumer.json')
  const accept = (pin) => trust(signedFile, pin, consumer, undefined, undefined, false, true)
  await assert.rejects(accept(preview.previousFingerprint), /Verify publisher fingerprint/)
  const firstListing = resolve(store, 'listing.json')
  const firstPolicy = file('previous.json')
  await write(firstListing, offer)
  await trust(firstListing, preview.previousFingerprint, firstPolicy, undefined, undefined, false, true)
  const rotate = (review) =>
    rotatePublisher(firstPolicy, signedFile, preview.fingerprint, consumer, { mirror: true, review })
  const proposed = await rotate()
  assert.equal(existsSync(consumer), false)
  assert.equal((await rotate(proposed.review)).written, true)
  assert.equal((await openCatalog(firstPolicy)).packages.size, 5)
  const next = await openCatalog(consumer)
  assert.deepEqual(next.policy.providers, {})
  for (const pkg of next.packages.values()) assert.equal(pkg.signer, preview.fingerprint)
  const selected = { selections: lock.selections, providers: {} }
  await cacheSelections(original, selected, file('old-cache'))
  await assert.rejects(openCatalog(consumer, selected, file('old-cache')), /Untrusted signature/)
  await cacheSelections(next, selected, file('new-cache'))
  assert.equal((await openCatalog(consumer, selected, file('new-cache'))).packages.size, 2)
  const stage = [consumer, 'guild/note@1.0.0', 'guild/code@1.0.0', file('stage')]
  const approved = await install(...stage, (await install(...stage)).review)
  const ready = await openCatalog(approved.output)
  assert.equal(approved.grant.origin.signer, preview.fingerprint)
  assert.deepEqual((await compose(ready, root)).lock.selections, lock.selections)
  await assert.rejects(
    compose(ready, ready.packages.get('guild/shared@1.0.0').manifest),
    /digest or signer/,
  )
})

test('re-signing rejects changed reviews, blocked releases and attempts to reuse a directory', async (t) => {
  const { file, policy, key, store, details, listing, destination, replacement, args } =
    await publisher(t)
  const offer = await profile(policy, details, key, true)
  await write(listing, offer)
  const { review } = await resign(...args)
  const other = await keygen(file('other'))
  await assert.rejects(resign(policy, listing, destination, other.privateKey, review), /review changed/)
  await assert.rejects(
    resign(policy, listing, file('elsewhere'), replacement.privateKey, review),
    /review changed/,
  )
  await assert.rejects(resign(policy, listing, destination, key), /different signing key/)
  const unsuitable = generateKeyPairSync('x25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
  await writeFile(file('wrong.key'), unsuitable, { mode: 0o600 })
  await assert.rejects(resign(policy, listing, destination, file('wrong.key')), /Ed25519/)
  await write(details, { ...(await read(details)), owner: 'Updated' })
  await write(listing, await profile(policy, details, key, true))
  await assert.rejects(resign(...args, review), /review changed/)
  await write(listing, await profile(policy, details, key))
  await assert.rejects(resign(...args), /detailed listing/)
  await write(listing, offer)
  const src = await read(policy)
  const [first] = offer.data.packages
  src.sources.guild.revoked = [first.sha256]
  await write(policy, src)
  await assert.rejects(resign(...args, review), /Revoked release/)
  delete src.sources.guild.revoked
  await write(policy, src)
  const index = await readFile(resolve(store, 'index.json'))
  const occupied = [policy, listing, store, replacement.privateKey]
  await assert.rejects(resign(...occupied, (await resign(...occupied)).review), /EEXIST/)
  assert.deepEqual(await readFile(resolve(store, 'index.json')), index)
  await writeFile(resolve(store, first.sha256 + '.json'), 'changed')
  await assert.rejects(resign(...args, review), /Digest mismatch/)
  assert.equal(existsSync(destination), false)
})
