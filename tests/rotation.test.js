import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { randomBytes, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { scratch } from './support.js'
import { read, write } from '../core/io.js'
import { authorize, compose } from '../core/compose.js'
import { validatePolicy } from '../core/schema.js'
import { runtime } from '../core/runtime.js'
import { scaffold } from '../core/setup.js'
import { registry, publishAdapter } from '../core/distribution.js'
import {
  keygen,
  openCatalog,
  cacheSelections,
  publish,
  signatureData,
  publicFingerprint,
} from '../core/registry.js'
import { trust, profile, install, inspectProfile, mirror, updateSnapshot } from '../core/ecosystem.js'
import { rotatePublisher } from '../core/rotation.js'
import { resign } from '../core/resign.js'

const deadline = '2098-01-01T00:00:00Z'
const id = 'board/updates'
const cap = id + '-value'
const adapter = 'board/code@1.0.0'
async function example(t) {
  const base = await scratch(t)
  const path = (name) => resolve(base, name)
  const { folder, policy, blueprint } = await scaffold(id, path('author'))
  const old = resolve(folder, 'keys/board.key')
  const prior = resolve(folder, 'keys/board.pub')
  const store = resolve(folder, 'registries/board')
  const next = await keygen(path('replacement'))
  const pin = publicFingerprint(await readFile(next.publicKey))
  await publishAdapter('board/code', '1.0.0', resolve(folder, 'adapter.mjs'), store, old)
  const writeEnv = 'ORGKIT_ROTATION_PUBLISH_' + randomBytes(8).toString('hex')
  const readEnv = 'ORGKIT_ROTATION_READ_' + randomBytes(8).toString('hex')
  for (const name of [writeEnv, readEnv]) process.env[name] = randomBytes(32).toString('hex')
  const service = path('service.json')
  await write(service, {
    apiVersion: 'orgkit/registry-v1',
    storage: resolve(folder, 'registries'),
    namespaces: {
      board: {
        publicKey: next.publicKey,
        previousKeys: [prior],
        readTokenEnv: readEnv,
        writeTokenEnv: writeEnv,
      },
    },
  })
  const server = await registry(service)
  t.after(async () => {
    await new Promise((done) => server.close(done))
    for (const name of [writeEnv, readEnv]) delete process.env[name]
  })
  const location = 'http://127.0.0.1:' + server.address().port + '/board'
  const details = path('details.json')
  await write(details, {
    owner: 'Example',
    namespace: 'board',
    source: 'https://example.org/board',
    location,
    expires: '2099-01-01T00:00:00Z',
    license: 'MIT',
  })
  const original = path('original.json')
  const listing = await profile(policy, details, old, true)
  await write(original, listing)
  const before = inspectProfile(listing).fingerprint
  const trusted = path('trusted.json')
  await trust(original, before, trusted, undefined, readEnv, true)
  const args = [trusted, id + '@1.0.0', adapter, path('staged')]
  const installed = await install(...args, (await install(...args)).review)
  const catalog = await openCatalog(installed.output)
  const root = await read(blueprint)
  const { lock } = await compose(catalog, root)
  const cache = path('cache')
  await cacheSelections(catalog, lock, cache)

  // Preserve the original index. This second tree is the publisher's new
  // generation of signatures over identical bytes, prepared before cutover.
  const out = path('new-signer')
  const signArgs = [policy, original, out, next.privateKey]
  await resign(...signArgs, (await resign(...signArgs)).review)
  const newListing = resolve(out, 'listing.json')
  const fresh = path('fresh.json')
  const author = await read(policy)
  author.sources.board = { location: store, publicKey: next.publicKey, previousKeys: [prior] }
  await write(fresh, author)
  const offer = path('mixed.json')
  const publishOffer = async () => write(offer, await profile(fresh, details, next.privateKey, true))
  await publishOffer()
  const destination = path('rotating.json')
  const rotate = [installed.output, offer, pin, destination]
  return {
    path,
    policy,
    old,
    next,
    pin,
    store,
    location,
    writeEnv,
    readEnv,
    original,
    before,
    catalog,
    root,
    lock,
    cache,
    newListing,
    out,
    installed,
    offer,
    publishOffer,
    destination,
    rotate,
    details,
  }
}

test('rotation limits historical signatures by exact release, digest and deadline across updates and cache reads', async (t) => {
  const x = await example(t)
  const { rotate, old, location, next, writeEnv, store, lock, cache, path, destination } = x
  const newer = { ...(await read(path('author/capability.json'))), version: '1.1.0' }
  await assert.rejects(publish(newer, location, old, writeEnv), /Untrusted signature/)
  await publish(newer, location, next.privateKey, writeEnv)
  await x.publishOffer()
  const until = deadline
  const change = await rotatePublisher(...rotate, { until })
  assert.equal(change.mode, 'transition')
  assert.equal(change.grants[0].status, 'temporary')
  assert.deepEqual(change.additions, [cap + '@1.1.0'])
  assert.equal(change.releases.filter((r) => r.signer === x.before).length, 4)
  assert(!existsSync(destination))
  await assert.rejects(
    rotatePublisher(...rotate, { until: '2097-01-01T00:00:00Z', review: change.review }),
    /review changed/,
  )
  await rotatePublisher(...rotate, { until, review: change.review })
  const policy = await read(destination)
  const source = policy.sources.board
  assert.equal(source.tokenEnv, x.readEnv)
  assert.equal(source.fingerprint, x.pin)
  assert.deepEqual(source.transition.releases, x.catalog.policy.sources.board.snapshot)
  assert.deepEqual(policy.providers, x.catalog.policy.providers)
  const c = await openCatalog(destination, lock, cache)
  const plan = await compose(c, x.root, {}, lock)
  const data = path('data')
  assert.equal((await runtime(c, data).apply(plan)).outputs.value, 'Hello from board')
  const updated = { ...newer, version: '1.2.0' }
  await publish(updated, location, next.privateKey, writeEnv)
  await x.publishOffer()
  const proposed = path('after-update.json')
  const update = [destination, x.offer, proposed]
  await updateSnapshot(...update, (await updateSnapshot(...update)).review)
  const current = await openCatalog(proposed)
  assert.equal(current.packages.size, 6)
  assert.deepEqual(current.policy.sources.board.transition, source.transition)
  const index = resolve(store, 'index.json')
  const good = await read(index)
  const altered = structuredClone(good)
  const entry = altered.packages.at(-1)
  entry.signature = sign(null, signatureData(entry), await readFile(old)).toString('base64')
  await write(index, altered)
  await assert.rejects(openCatalog(proposed), /outside publisher transition/)
  await assert.rejects(updateSnapshot(...update), /Untrusted signature/)
  await write(index, good)
  const updatedLock = {
    selections: { [cap + '@1.2.0']: { version: '1.2.0', sha256: entry.sha256 } },
    providers: {},
  }
  const poisoned = path('other-cache')
  await cacheSelections(current, updatedLock, poisoned)
  const proofFile = resolve(poisoned, entry.sha256 + '.json')
  await write(proofFile, { ...(await read(proofFile)), entry })
  await assert.rejects(openCatalog(proposed, updatedLock, poisoned), /outside publisher transition/)

  const expired = structuredClone(current.policy)
  expired.sources.board.transition.until = '2000-01-01T00:00:00Z'
  const done = path('expired.json')
  await write(done, expired)
  await assert.rejects(openCatalog(done, lock, cache), /Untrusted signature/)
  const stillCurrent = await openCatalog(done, updatedLock)
  assert.equal(stillCurrent.packages.size, 1)
  await assert.rejects(authorize(stillCurrent, id, id), /Retired adapter signer/)
  assert.equal((await runtime(stillCurrent, data).status())[0].healthy, false)
  assert.equal((await runtime(c, data).status())[0].healthy, true)
  await runtime(c, data).destroy()
})

test('retirement requires replacement proof, fresh cache and explicit approval of the replacement adapter', async (t) => {
  const { path, rotate, destination, store, out, newListing, pin, cache, lock, root } = await example(t)
  const preview = await rotatePublisher(...rotate, { until: deadline })
  await rotatePublisher(...rotate, { until: deadline, review: preview.review })
  const after = path('retired.json')
  const retirement = [destination, newListing, pin, after]
  await assert.rejects(rotatePublisher(...retirement), /Untrusted signature/)
  await write(resolve(store, 'index.json'), await read(resolve(out, 'index.json')))
  const change = await rotatePublisher(...retirement)
  assert.equal(change.mode, 'retire')
  assert.equal(change.grants[0].status, 'reinstall')
  await rotatePublisher(...retirement, { review: change.review })
  const current = await openCatalog(after)
  assert(!current.policy.sources.board.transition)
  await assert.rejects(openCatalog(after, lock, cache), /Untrusted signature/)
  await assert.rejects(compose(current, root, {}, lock), /Retired adapter signer/)
  const args = [after, id + '@1.0.0', adapter, path('stage-again')]
  const staged = await install(...args, undefined, true)
  const renewed = await install(...args, staged.review, true)
  assert.equal(renewed.grant.origin.signer, pin)
  const newCache = path('current-cache')
  await cacheSelections(current, lock, newCache)
  const ready = await openCatalog(renewed.output, lock, newCache)
  const plan = await compose(ready, root, {}, lock)
  const run = runtime(ready, path('redeploy'))
  assert.equal((await run.apply(plan)).outputs.value, 'Hello from board')
  await run.destroy()
  const pub = path(ready.policy.sources.board.publicKey)
  await writeFile(pub, await readFile(path('author/keys/board.pub')))
  await assert.rejects(openCatalog(renewed.output, lock, newCache), /differs from approved fingerprint/)
})

test('rotation binds endpoint, selected versions, identity, deadline and destination without writes during review', async (t) => {
  const { rotate, path, details, offer, publishOffer, pin, before, destination, catalog, installed } =
    await example(t)
  const until = deadline
  await assert.rejects(
    rotatePublisher(installed.output, offer, before, destination, { until }),
    /independently/,
  )
  await assert.rejects(rotatePublisher(...rotate, { until: '2100-01-01T00:00:00Z' }), /within both/)
  await assert.rejects(rotatePublisher(...rotate, { until: '2000-01-01T00:00:00Z' }), /within both/)
  await assert.rejects(rotatePublisher(...rotate, { until: '2097-02-29T00:00:00Z' }), /deadline/)
  const preview = await rotatePublisher(...rotate, { until })
  await assert.rejects(
    rotatePublisher(installed.output, offer, pin, path('other.json'), { until, review: preview.review }),
    /review changed/,
  )
  const policy = structuredClone(catalog.policy)
  const hash = Object.keys(policy.sources.board.snapshot)[0]
  policy.sources.board.snapshot[hash] = 'a'.repeat(64)
  const bad = path('bad.json')
  await write(bad, policy)
  await assert.rejects(rotatePublisher(bad, offer, pin, destination, { until }), /Changed reviewed/)
  const proposed = structuredClone(catalog.policy)
  const s = proposed.sources.board
  s.fingerprint = pin
  s.transition = {
    publicKey: 'previous.pub',
    fingerprint: before,
    until,
    releases: { [hash]: 'a'.repeat(64) },
  }
  assert.throws(() => validatePolicy(proposed), /outside snapshot/)
  s.transition.releases = s.snapshot
  s.previousKeys = ['other.pub']
  assert.throws(() => validatePolicy(proposed), /Operator policy/)
  await write(details, { ...(await read(details)), location: 'https://example.org/other' })
  await publishOffer()
  await assert.rejects(rotatePublisher(...rotate, { until }), /approved registry/)
  assert(!existsSync(destination))
  assert(!existsSync(path('board-' + pin.slice(0, 12) + '.pub')))
})

test('the CLI switches complete offline mirrors and leaves original keys and policy untouched', async (t) => {
  const { policy, original, newListing, pin, path, before } = await example(t)
  const old = path('offline')
  const args = [policy, original, old]
  await mirror(...args, (await mirror(...args)).review)
  const start = path('start.json')
  await trust(resolve(old, 'listing.json'), before, start, undefined, undefined, true, true)
  const initial = await read(start)
  const dest = path('final.json')
  const cli = async (...extra) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          [
            resolve('bin/orgkit.js'),
            'rotate-publisher',
            newListing,
            pin,
            dest,
            '--policy',
            start,
            '--mirror',
            ...extra,
          ],
          { windowsHide: true },
        )
      ).stdout,
    )
  await assert.rejects(cli('--until', deadline), /complete switch/)
  const preview = await cli()
  assert.equal(preview.mode, 'replace')
  assert(!existsSync(dest))
  await cli('--review', preview.review)
  assert.deepEqual(await read(start), initial)
  assert.equal((await openCatalog(start)).packages.get(adapter).signer, before)
  assert.equal((await openCatalog(dest)).packages.get(adapter).signer, pin)
  await assert.rejects(cli('--review', preview.review), /EEXIST/)
})
