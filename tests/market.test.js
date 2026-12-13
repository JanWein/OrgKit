import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { scratch } from './support.js'
import { launch } from './team.js'
import { preview } from '../examples/market.mjs'
import { profile, trust, install, updateSnapshot } from '../core/ecosystem.js'
import { publishAdapter, registry } from '../core/distribution.js'
import { compose, authorize } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { market, search, compare } from '../core/market.js'
import { scaffold } from '../core/setup.js'
import { write, read, MAX_BYTES } from '../core/io.js'
import { openCatalog, publish, cacheSelections, keygen } from '../core/registry.js'

const url = (server) => 'http://127.0.0.1:' + server.address().port + '/v1/profiles'
test('reviewing a signed snapshot never silently changes installations, offline locks or grants', async (t) => {
  const base = await scratch(t)
  const p = await publisher(base, 'Alpha', 'standards')
  const config = resolve(p.folder, 'registry.json')
  await write(config, {
    apiVersion: 'orgkit/registry-v1',
    storage: 'registries',
    namespaces: { standards: { public: true, publicKey: 'keys/standards.pub' } },
  })
  const server = await registry(config)
  t.after(() => server.close())
  const location = 'http://127.0.0.1:' + server.address().port + '/standards'
  await write(p.details, { ...(await read(p.details)), location })
  const listing = resolve(base, 'listing.json')
  const original = await profile(p.policy, p.details, p.key, true)
  await write(listing, original)
  const fingerprint = compare(original).matches[0].publisher.fingerprint
  await cli(base, 'trust', 'listing.json', fingerprint, 'trust.json', '--snapshot')
  const policy = resolve(base, 'trust.json')
  const initial = await read(policy)
  const adapter = 'standards/adapter@1.0.0'
  const first = [policy, 'standards/sample@1.0.0', adapter, resolve(base, 'staging')]
  const { review } = await install(...first)
  const installed = (await install(...first, review)).output
  const catalog = await openCatalog(installed)
  const root = await read(resolve(p.folder, 'blueprint.json'))
  const plan = await compose(catalog, root)
  const deployment = resolve(base, 'deployment')
  const report = await runtime(catalog, deployment).apply(plan)
  assert.equal(report.outputs.value, 'Hello from standards')
  const component = await read(resolve(p.folder, 'component.json'))
  const second = await publish({ ...component, version: '1.1.0' }, p.store, p.key)
  const updated = await profile(p.policy, p.details, p.key, true)
  await write(listing, updated)
  const candidate = resolve(base, 'proposed.json')
  assert.equal((await openCatalog(installed)).packages.size, 4)
  const diff = await updateSnapshot(installed, listing, candidate)
  assert.equal(diff.additions.length, 1)
  assert.equal(diff.additions[0].sha256, second.sha256)
  await assert.rejects(updateSnapshot(installed, listing, candidate, 'stale'), /review changed/)
  await updateSnapshot(installed, listing, candidate, diff.review)
  assert.deepEqual(initial, await read(policy))
  const expanded = await openCatalog(candidate)
  assert.equal(expanded.packages.size, 5)
  await assert.rejects(compose(expanded, root), /release denied/)
  assert.equal((await compose(expanded, root, {}, plan.lock)).steps[0].version, '1.0.0')
  const replacement = [candidate, 'standards/sample@1.1.0', adapter, resolve(base, 'next')]
  const staged = await install(...replacement, undefined, true)
  assert.ok(staged.replaces.origin)
  await assert.rejects(install(...replacement, staged.review), /changed/)
  const next = await install(...replacement, staged.review, true)
  const approved = await openCatalog(next.output)
  const upgraded = await compose(approved, root)
  assert.equal(upgraded.steps[0].version, '1.1.0')
  assert.equal((await runtime(approved, deployment).apply(upgraded)).outputs.value, report.outputs.value)
  const cache = resolve(base, 'cache')
  await cacheSelections(approved, upgraded.lock, cache)
  await assert.rejects(openCatalog(installed, upgraded.lock, cache), /outside snapshot/)
  const key = await keygen(resolve(base, 'rotated'))
  const source = approved.policy.sources.standards
  const old = source.publicKey
  source.publicKey = key.publicKey
  await assert.rejects(authorize(approved, component.provider, component.name), /Retired adapter signer/)
  source.previousKeys = [old]
  await authorize(approved, component.provider, component.name)
  source.revoked = [next.grant.origin.release]
  await assert.rejects(authorize(approved, component.provider, component.name), /Revoked adapter/)
  await write(listing, original)
  await assert.rejects(
    updateSnapshot(candidate, listing, resolve(base, 'rollback.json')),
    /Removed or changed/,
  )
  await write(p.details, { ...(await read(p.details)), location: location + '/elsewhere' })
  await write(listing, await profile(p.policy, p.details, p.key, true))
  await assert.rejects(updateSnapshot(installed, listing, candidate), /same registry/)
  const other = await publisher(base, 'Bravo', 'standards')
  await write(other.details, { ...(await read(p.details)), location })
  await write(listing, await profile(other.policy, other.details, other.key, true))
  await assert.rejects(updateSnapshot(installed, listing, candidate), /Current publisher key/)
})
test('Studio compares two live indexes and imports a nested release from the verified workspace', async (t) => {
  const demo = await preview(0, await scratch(t))
  try {
    const request = async (route, payload) => {
      const response = await fetch(
        demo.url + '/api/' + route,
        payload && {
          method: 'POST',
          headers: { Origin: demo.url, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      assert.equal(response.status, 200)
      return response.json()
    }
    const found = await request('search', { query: 'blueprint sales-hub' })
    assert.equal(found.total, 1)
    const [offer] = found.matches
    assert.deepEqual(offer.indexes, ['applications', 'workflows'])
    const workspace = await request('workspace')
    assert.equal(workspace.hasIndexes, true)
    const record = workspace.packages.find((r) => r.manifest.name === offer.name)
    assert.equal(offer.publisher.fingerprint, record.signer)
    assert.equal(offer.sha256, record.sha256)
    const root = workspace.root
    root.nodes.extra = { use: offer.name + '@' + offer.version }
    const plan = await request('plan', { root })
    assert.equal(plan.steps.length, 5)
    assert.equal(plan.lock.selections[root.nodes.extra.use].sha256, offer.sha256)
  } finally {
    await demo.close()
  }
})
const cli = async (cwd, ...args) =>
  JSON.parse(
    (
      await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
        cwd,
        windowsHide: true,
      })
    ).stdout,
  )
async function publisher(base, owner, ns, viaCli = false) {
  const { folder, policy } = await scaffold(ns + '/sample', resolve(base, owner))
  const key = resolve(folder, 'keys/' + ns + '.key')
  const store = resolve(folder, 'registries/' + ns)
  await publishAdapter(ns + '/adapter', '1.0.0', resolve(folder, 'adapter.mjs'), store, key)
  const details = resolve(folder, 'details.json')
  await write(details, {
    owner,
    namespace: ns,
    source: 'https://example.org/' + owner,
    license: 'MIT',
    location: 'https://example.org/' + ns,
    expires: '2099-01-01T00:00:00Z',
  })
  const doc = viaCli
    ? await cli(folder, 'profile', 'details.json', '--policy', 'policy.json', '--key', key, '--detailed')
    : await profile(policy, details, key, true)
  await write(resolve(folder, 'offers.json'), doc)
  return { folder, policy, key, details, store, doc }
}
async function host(t, p, access) {
  const file = resolve(p.folder, 'market.json')
  await write(file, { apiVersion: 'orgkit/market-v1', storage: 'offers.json', access })
  const server = await market(file)
  t.after(() => server.close())
  return url(server)
}
test('federated public, private and offline offers are independently verified and selected by digest', async (t) => {
  const base = await scratch(t)
  const a = await publisher(base, 'Alpha', 'standards', true)
  const b = await publisher(base, 'Bravo', 'community')
  const tokenEnv = 'ORGKIT_MARKET_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  t.after(() => delete process.env[tokenEnv])
  const publicUrl = await host(t, a, { public: true })
  const privateUrl = await host(t, b, { tokenEnv })
  assert.equal((await fetch(privateUrl)).status, 401)
  assert.equal((await fetch(publicUrl, { method: 'POST' })).status, 404)
  assert.deepEqual(await (await fetch(publicUrl + '?q=missing')).json(), [])
  assert.deepEqual(await (await fetch(publicUrl + '?q=capability+alpha')).json(), [a.doc])
  const file = resolve(base, 'indexes.json')
  const config = {
    apiVersion: 'orgkit/indexes-v1',
    indexes: {
      upstream: { url: publicUrl },
      mirror: { file: 'Alpha/offers.json' },
      private: { url: privateUrl, tokenEnv },
      bad: { url: privateUrl },
      offline: { file: 'absent.json' },
    },
  }
  await write(file, config)
  const result = await search(file)
  assert.equal(result.total, 8)
  assert.deepEqual(
    result.errors.map((e) => e.source),
    ['bad', 'offline'],
  )
  assert.deepEqual([...new Set(result.matches.map((m) => m.kind))].sort(), [
    'Adapter',
    'Blueprint',
    'Capability',
    'Component',
  ])
  assert.ok(!JSON.stringify(result).includes(process.env[tokenEnv]))
  const [cap] = (await cli(base, 'search', 'indexes.json', 'capability alpha')).matches
  assert.deepEqual(cap.indexes, ['upstream', 'mirror'])
  assert.equal(cap.kind, 'Capability')
  const record = (await openCatalog(a.policy)).packages.get(cap.name + '@' + cap.version)
  assert.equal(record.signer, cap.publisher.fingerprint)
  assert.equal(record.sha256, cap.sha256)
  await cli(base, 'search', 'indexes.json', 'Alpha', '--listing', cap.listing, '--save', 'selected.json')
  const saved = resolve(base, 'selected.json')
  assert.deepEqual(await read(saved), a.doc)
  await assert.rejects(search(file, '', 0, { listing: cap.listing, file: saved }), /EEXIST/)
  await assert.rejects(
    search(file, 'Bravo', 0, { listing: cap.listing, file: resolve(base, 'wrong') }),
    /missing or changed/,
  )
  const policy = resolve(base, 'trust.json')
  await trust(saved, cap.publisher.fingerprint, policy)
  assert.deepEqual((await read(policy)).providers, {})
  assert.deepEqual(Object.keys((await read(policy)).sources), ['standards'])
  assert.equal(
    await readFile(resolve(base, (await read(policy)).sources.standards.publicKey), 'utf8'),
    a.doc.publicKey,
  )
  assert.equal((await search(file, 'blueprint Bravo')).total, 1)
  await assert.rejects(search(file, '', -1), /offset/)
})
test('key and release conflicts survive filtering, invalid claims are isolated and pages are ordered', async (t) => {
  const dir = await scratch(t)
  const a = await publisher(dir, 'Alpha', 'same')
  const b = await publisher(dir, 'Bravo', 'same')
  const component = await read(resolve(b.folder, 'component.json'))
  component.title = 'Changed implementation'
  const other = resolve(b.folder, 'other')
  await publish(component, other, b.key)
  const policy = await read(b.policy)
  policy.sources.same.location = 'other'
  await write(b.policy, policy)
  const changed = await profile(b.policy, b.details, b.key, true)
  const forged = structuredClone(b.doc)
  forged.data.packages[0].sha256 = '0'.repeat(64)
  const expired = structuredClone(a.doc)
  expired.data.expires = '2001-01-01'
  const page = compare([a.doc, b.doc, changed, forged, expired], 'Alpha component')
  assert.equal(page.total, 1)
  assert.ok(page.matches[0].conflictingKeys && page.matches[0].conflictingDigests)
  assert.deepEqual(
    page.errors.map((e) => e.error),
    ['Invalid signed profile', 'Expired profile'],
  )
  assert.equal(compare([b.doc, changed], 'component').matches[0].conflictingKeys, false)
  for (let i = 1; i <= 53; i++) await publish({ ...component, version: '1.0.' + i }, other, b.key)
  const many = await profile(b.policy, b.details, b.key, true)
  const first = compare(many)
  assert.equal(first.next, 50)
  assert.equal(first.matches[0].version, '1.0.53')
  const second = compare(many, '', first.next)
  assert.equal(second.matches.length, 4)
  assert.equal(second.matches[3].version, '1.0.0')
  assert.equal(second.next, null)
  await write(resolve(b.folder, 'offers.json'), forged)
  await assert.rejects(host(t, b, { public: true }), /signature/)
})
test('Hub resolves only operator-selected indexes and never forwards query terms or follows redirects', async (t) => {
  const dir = await scratch(t)
  const { doc } = await publisher(dir, 'Local', 'sample')
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.url)
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/elsewhere' })
      res.end()
      return
    }
    res.end(req.url === '/big' ? ' '.repeat(MAX_BYTES + 1) : JSON.stringify(doc))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const endpoint = url(server)
  await write(resolve(dir, 'indexes.json'), {
    apiVersion: 'orgkit/indexes-v1',
    indexes: {
      shared: { url: endpoint },
      oversize: { url: new URL('/big', endpoint).href },
      redirect: { url: new URL('/redirect', endpoint).href },
      invalid: { url: 'http://example.org/index.json' },
    },
  })
  const team = await launch(dir, { indexes: 'indexes.json' })
  try {
    await assert.rejects(team.agent('search', { query: 'x', url: endpoint }), /Unexpected search/)
    await assert.rejects(team.agent('search', { save: 'anything' }), /Unexpected search/)
    assert.equal(seen.length, 0)
    const response = await team.agent('search', { query: 'private business terms' })
    assert.equal(response.total, 0)
    assert.equal(response.errors.length, 3)
    assert.deepEqual(seen.sort(), ['/big', '/redirect', '/v1/profiles'])
    assert.equal((await team.owner('search', { query: 'adapter' })).total, 1)
    assert.equal((await team.owner('workspace')).hasIndexes, true)
  } finally {
    await team.close()
  }
})
