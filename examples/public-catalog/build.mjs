import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { z } from 'zod'
import { inventory } from '../../core/artifacts.js'
import { bundle, mirror, profile } from '../../core/ecosystem.js'
import { loopback, serviceURL } from '../../core/http.js'
import { digest, pretty, read, sha, write } from '../../core/io.js'
import { indexesSchema } from '../../core/market.js'
import { generate } from '../../core/openapi.js'
import { keygen, publish } from '../../core/registry.js'

assert.equal(
  process.argv.length,
  5,
  'Usage: node examples/public-catalog/build.mjs NEW_DIRECTORY HTTPS_BASE EXPIRY_ISO',
)
const [, , target, base, expiry] = process.argv
const url = serviceURL(base)
assert.ok(
  url.protocol === 'https:' && !loopback(url.hostname) && !/[?#]/.test(base),
  'Use a public HTTPS base URL',
)
const prefix = url.href.replace(/\/+$/, '')
const expires = new Date(
  z.union([z.iso.date(), z.iso.datetime({ offset: true })]).parse(expiry),
).toISOString()
assert.ok(Date.parse(expires) > Date.now(), 'Choose a future expiry')
const source = 'https://github.com/JanWein/OrgKit'
const expected = {
  inventory: ['inventory/version'],
  readers: ['readers/gitea', 'readers/gitea-code', 'readers/nextcloud', 'readers/nextcloud-code'],
  operations: ['operations/tools'],
}
const spec = (name) => new URL('../openapi/' + name + '.json', import.meta.url)
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-sample-registry-'))
const file = (name) => resolve(temp, name)
const key = (ns) => file(ns + '.key')
const registry = (ns) => file('registry/' + ns)
const policy = file('policy.json')

async function build() {
  // Fixture keys are single-use. The temporary policy contains no provider grants.
  const sources = {}
  for (const ns of Object.keys(expected)) {
    await keygen(file(ns))
    sources[ns] = { location: 'registry/' + ns, publicKey: ns + '.pub' }
  }
  await publish(await read(spec('version')), registry('inventory'), key('inventory'))
  await write(policy, { sources: { inventory: sources.inventory }, providers: {} })
  const sdk = sha(await readFile(new URL('../../sdk/openapi.mjs', import.meta.url)))
  for (const [service, path] of [
    ['gitea', '/api/v1/version'],
    ['nextcloud', '/status.php'],
  ]) {
    const dir = file(service)
    const result = await generate(spec(service), await read(spec(service + '-mapping')), dir, policy)
    assert.equal(result.contract, 'inventory/version@1.0.0')
    assert.equal(result.component, 'readers/' + service)
    assert.equal(result.path, path)
    assert.deepEqual(result.credentials, [])
    const component = await read(resolve(dir, 'component.json'))
    assert.equal(component.provider, result.component)
    const code = resolve(dir, 'build')
    const files = await inventory(code, true)
    assert.deepEqual(
      files.map(([f]) => f),
      ['entry.mjs', 'operation.json'],
    )
    assert.equal(files[0][1], sdk)
    const provenance = resolve(dir, 'provenance.json')
    await write(provenance, {
      entry: 'entry.mjs',
      source,
      revision: 'sha256:' + digest(files),
      builder: 'OrgKit public catalog example',
      license: 'MIT',
    })
    await publish(component, registry('readers'), key('readers'))
    await bundle(
      result.component + '-code',
      '1.0.0',
      code,
      registry('readers'),
      key('readers'),
      undefined,
      provenance,
    )
  }
  const tools = await read(new URL('../it-kit/tools.json', import.meta.url))
  await publish(tools, registry('operations'), key('operations'))
  await write(policy, { sources, providers: {} })
}

async function exportCatalog() {
  const indexes = {},
    fingerprints = {},
    previews = []
  for (const [ns, names] of Object.entries(expected)) {
    const details = file(ns + '-details.json'),
      listing = file(ns + '-listing.json')
    const location = prefix + '/' + ns
    await write(details, {
      namespace: ns,
      owner: 'OrgKit sample publisher · ' + ns,
      license: 'MIT',
      source,
      location,
      expires,
    })
    await write(listing, await profile(policy, details, key(ns), true))
    const directory = resolve(target, ns)
    const preview = await mirror(policy, listing, directory)
    assert.deepEqual(
      preview.releases.map((r) => r.name + '@' + r.version).sort(),
      names.map((n) => n + '@1.0.0').sort(),
    )
    assert.equal(preview.adapters, ns === 'readers' ? 2 : 0)
    assert.equal(preview.advertisedLocation, location)
    fingerprints[ns] = preview.fingerprint
    indexes[ns] = { url: location + '/listing.json' }
    previews.push({ ns, listing, directory, preview })
  }
  assert.equal(new Set(Object.values(fingerprints)).size, 3)
  const config = pretty(indexesSchema.parse({ apiVersion: 'orgkit/indexes-v1', indexes }))
  const wanted = { 'indexes.json': sha(config) }
  // Export only reviewed public files. A missing indexes.json means an incomplete build.
  await mkdir(target, { mode: 0o700 })
  for (const { ns, listing, directory, preview } of previews) {
    await mirror(policy, listing, directory, preview.review)
    wanted[ns + '/listing.json'] = preview.listing
    wanted[ns + '/index.json'] = preview.index
    for (const { sha256 } of preview.releases) wanted[ns + '/' + sha256 + '.json'] = sha256
  }
  await writeFile(resolve(target, 'indexes.json'), config, { flag: 'wx' })
  assert.deepEqual(Object.fromEntries(await inventory(target)), wanted)
  return { expires, fingerprints, releases: previews.reduce((n, p) => n + p.preview.releases.length, 0) }
}

try {
  await build()
  console.log(JSON.stringify(await exportCatalog()))
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5 })
}
