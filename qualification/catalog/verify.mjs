import assert from 'node:assert/strict'
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { registry } from '../../core/distribution.js'
import { profile, trust, updateSnapshot } from '../../core/ecosystem.js'
import { pretty, read, sha, write } from '../../core/io.js'
import { market, search } from '../../core/market.js'
import {
  cacheSelections,
  fingerprint,
  keygen,
  openCatalog,
  publish,
  resolver,
} from '../../core/registry.js'

const start = performance.now()
const root = await mkdtemp(resolve(tmpdir(), 'orgkit-catalog-'))
const path = (...parts) => resolve(root, ...parts)
const servers = new Set()
const requests = { discovery: 0, index: 0, manifest: 0 }
const metrics = {}
const indexes = {}
const config = path('indexes.json')
const expected = new Map()
const endpoint = (s) => 'http://127.0.0.1:' + s.address().port
const contract = (namespace, name, version = '1.0.0') => ({
  apiVersion: 'orgkit/v1',
  kind: 'Capability',
  name: namespace + '/' + name,
  title: 'Reported build for ' + name,
  version,
  schema: { type: 'string', minLength: 1, maxLength: 96 },
})

async function measure(name, task) {
  const before = { ...requests }
  const t = performance.now()
  const result = await task()
  metrics[name] = { ms: Math.round(performance.now() - t) }
  for (const key of Object.keys(requests)) metrics[name][key] = requests[key] - before[key]
  return result
}
async function serve(service, file, options) {
  await write(file, options)
  const server = await service(file)
  servers.add(server)
  server.on('request', (req) => {
    if (service === market) requests.discovery++
    else if (req.url.endsWith('/index.json')) requests.index++
    else requests.manifest++
  })
  return server
}
async function stop(server) {
  await new Promise((ok, fail) => server.close((e) => (e ? fail(e) : ok())))
  servers.delete(server)
}

// Generate a static registry in a single pass. Repeated publication would verify
// every previous signature on each append and measure a different workload.
async function seed(namespace) {
  const { publicKey, privateKey } = await keygen(path(namespace, 'key'))
  const key = createPrivateKey(await readFile(privateKey))
  const pin = fingerprint(createPublicKey(key))
  const location = path(namespace, 'store', namespace)
  await mkdir(location, { recursive: true })
  const packages = []
  for (let i = 0; i < 511; i++) {
    const m = contract(namespace, i === 0 ? 'git-build' : 'service-' + i)
    const bytes = Buffer.from(pretty(m))
    const { name, version } = m
    const sha256 = sha(bytes)
    const message = Buffer.from(['orgkit/v1', name, version, sha256, ''].join('\n'))
    const signature = sign(null, message, key).toString('base64')
    packages.push({ name, version, sha256, signature })
    expected.set(name + '@' + version, sha256)
    await writeFile(resolve(location, sha256 + '.json'), bytes, { flag: 'wx' })
  }
  await write(resolve(location, 'index.json'), { apiVersion: 'orgkit/v1', packages })
  const origin = await serve(registry, path(namespace, 'registry.json'), {
    apiVersion: 'orgkit/registry-v1',
    storage: 'store',
    namespaces: { [namespace]: { publicKey, public: true } },
  })
  const policy = path(namespace, 'publisher.json')
  const details = path(namespace, 'details.json')
  await write(policy, { sources: { [namespace]: { location, publicKey } }, providers: {} })
  await write(details, {
    namespace,
    source: 'https://example.org/' + namespace,
    owner: 'Test ' + namespace,
    license: 'MIT',
    location: endpoint(origin) + '/' + namespace,
    expires: new Date(Date.now() + 3600000).toISOString(),
  })
  async function advertise() {
    const storage = path(namespace, 'listing.json')
    await write(storage, await profile(policy, details, privateKey, true))
    const server = await serve(market, path(namespace, 'market.json'), {
      apiVersion: 'orgkit/market-v1',
      storage,
      access: { public: true },
    })
    indexes[namespace] = { url: endpoint(server) + '/v1/profiles' }
    return server
  }
  return { namespace, pin, location, privateKey, origin, advertise, server: await advertise() }
}

async function pages() {
  const offers = new Map()
  let offset = 0
  let count = 0
  do {
    const page = await search(config, 'capability build', offset)
    assert.deepEqual(page.errors, [])
    assert.equal(page.total, expected.size)
    assert.ok(page.matches.length > 0 && page.matches.length <= 50)
    for (const m of page.matches) {
      const ref = m.name + '@' + m.version
      assert.equal(m.sha256, expected.get(ref))
      assert(!offers.has(ref))
      offers.set(ref, m.listing)
    }
    offset = page.next
    assert(offset === null || offset === offers.size)
    count++
  } while (offset !== null)
  assert.equal(offers.size, expected.size)
  return { count, offers }
}

try {
  const [east, west] = await measure('seed', async () => [await seed('east'), await seed('west')])
  assert.notEqual(east.pin, west.pin)
  await write(config, { apiVersion: 'orgkit/indexes-v1', indexes })
  const { count, offers } = await measure('pages', pages)
  let previous
  for (const { namespace, pin } of [east, west]) {
    const file = path(namespace + '-review.json')
    const listing = offers.get(namespace + '/git-build@1.0.0')
    await search(config, 'git-build', 0, { listing, file })
    const output = path(namespace + '-policy.json')
    await trust(file, pin, output, previous, undefined, true)
    previous = output
  }
  const original = await readFile(previous)
  const cache = path('cache')
  const target = 'east/git-build@^1.0.0'
  const lock = await measure('firstRead', async () => {
    const catalog = await openCatalog(previous)
    assert.equal(catalog.packages.size, offers.size)
    assert.deepEqual(catalog.policy.providers, {})
    const select = resolver(catalog)
    assert.equal(select.select(target).version, '1.0.0')
    assert.equal(select.select('west/git-build@^1.0.0').version, '1.0.0')
    const lock = { selections: select.selections, providers: {} }
    await cacheSelections(catalog, lock, cache)
    return lock
  })
  assert.equal(metrics.firstRead.manifest, offers.size)

  const entry = await publish(contract('east', 'git-build', '1.1.0'), east.location, east.privateKey)
  const index = resolve(east.location, 'index.json')
  const good = await read(index)
  assert.equal(good.packages.length, 512)
  await assert.rejects(
    publish(contract('east', 'overflow'), east.location, east.privateKey),
    /Registry full/,
  )
  assert.deepEqual(await read(index), good)
  await stop(east.server)
  const partial = await search(config)
  assert.equal(partial.errors.length, 1)
  assert.equal(partial.errors[0].source, 'east')
  assert.equal(partial.total, 511)
  await east.advertise()
  await write(config, { apiVersion: 'orgkit/indexes-v1', indexes })
  const file = path('update.json')
  const next = path('next.json')
  const result = await search(config, 'east/git-build')
  assert.deepEqual(result.errors, [])
  assert.equal(result.total, 2)
  const [{ listing, sha256 }] = result.matches
  assert.equal(sha256, entry.sha256)
  await search(config, 'east/git-build', 0, { listing, file })
  const plan = await updateSnapshot(previous, file, next)
  assert.deepEqual(
    plan.additions.map((p) => p.sha256),
    [entry.sha256],
  )
  const forged = await read(file)
  forged.data.owner = 'Changed after signing'
  await write(path('forged.json'), forged)
  await assert.rejects(
    updateSnapshot(previous, path('forged.json'), next, plan.review),
    /Invalid profile signature/,
  )
  assert(!existsSync(next))
  await updateSnapshot(previous, file, next, plan.review)
  assert.deepEqual(await readFile(previous), original)

  const altered = structuredClone(good)
  altered.packages.at(-1).signature = altered.packages[0].signature
  await write(index, altered)
  await measure('badSignature', () =>
    assert.rejects(openCatalog(next), /Untrusted signature for east\/git-build@1\.1\.0/),
  )
  assert.equal(metrics.badSignature.manifest, 0)
  const prior = await measure('retained', () => openCatalog(previous))
  assert.equal(prior.packages.size, offers.size)
  assert.equal(resolver(prior).select(target).version, '1.0.0')
  await write(index, good)
  const current = await measure('restored', () => openCatalog(next))
  assert.equal(current.packages.size, offers.size + 1)
  assert.equal(resolver(current).select(target).version, '1.1.0')
  assert.equal(resolver(current, lock).select(target).version, '1.0.0')
  const pinned = await measure('locked', () => openCatalog(next, lock))
  assert.equal(pinned.packages.size, 2)
  assert.equal(metrics.locked.manifest, 2)
  assert.equal(resolver(pinned, lock).select(target).version, '1.0.0')
  await stop(east.origin)
  await stop(west.origin)
  await assert.rejects(openCatalog(next), /fetch failed/)
  const offline = await measure('cached', () => openCatalog(next, lock, cache))
  assert.equal(offline.packages.size, 2)
  assert.equal(resolver(offline, lock).select(target).version, '1.0.0')
  const policy = await read(next)
  policy.sources.east.revoked = [lock.selections[target].sha256]
  await write(path('revoked.json'), policy)
  await assert.rejects(openCatalog(path('revoked.json'), lock, cache), /Revoked release/)
  console.log(
    JSON.stringify({
      controlled: true,
      node: process.version,
      platform: process.platform,
      pages: count,
      verifiedBefore: prior.packages.size,
      verifiedAfter: current.packages.size,
      unavailableIndexRemaining: partial.total,
      rejections: [
        'registry full',
        'listing signature',
        'release signature',
        'registry offline',
        'revoked cache',
      ],
      cached: offline.packages.size,
      requests,
      metrics,
      elapsedMs: Math.round(performance.now() - start),
      processMaxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }),
  )
} finally {
  await Promise.all([...servers].map(stop))
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
}
