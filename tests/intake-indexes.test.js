import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { signed } from '../core/ecosystem.js'
import { digest, MAX_BYTES, write } from '../core/io.js'
import { intakeIndexes, search } from '../core/market.js'
import { fingerprint } from '../core/registry.js'
import { scratch } from './support.js'

const config = (indexes) => ({ apiVersion: 'orgkit/indexes-v1', indexes })

function publisher(owner) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const listing = (id, expires = '2099-01-01T00:00:00Z') => {
    const data = {
      apiVersion: 'orgkit/listing-v1',
      namespace: 'tools',
      owner,
      license: 'MIT',
      source: 'https://example.org/tools',
      location: 'http://127.0.0.1:1/tools',
      expires,
      packages: [
        {
          name: 'tools/code-' + String(id).padStart(2, '0'),
          version: '1.0.0',
          title: 'Queue reader',
          offers: [],
          requires: [],
          kind: 'Component',
          sha256: digest([owner, id]),
        },
      ],
    }
    return {
      data,
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      signature: sign(null, signed(data), privateKey).toString('base64'),
    }
  }
  return { listing, key: fingerprint(publicKey) }
}

test('intake keeps conflicting listings beyond page one and records every mirror without granting trust', async (t) => {
  const base = await scratch(t)
  const first = publisher('Upstream')
  const other = publisher('Independent')
  const listings = Array.from({ length: 52 }, (_, i) => first.listing(i))
  const last = listings.at(-1)
  const alternative = other.listing(51)
  const file = resolve(base, 'indexes.json')
  await write(resolve(base, 'first.json'), listings)
  await write(resolve(base, 'second.json'), [last, alternative, last])
  await write(resolve(base, 'third.json'), last)
  await write(resolve(base, 'policy.json'), { sources: {}, providers: {} })
  await write(
    file,
    config({
      upstream: { file: 'first.json' },
      community: { file: 'second.json' },
      mirror: { file: 'third.json' },
    }),
  )
  const contents = async () =>
    Promise.all(
      (await readdir(base))
        .sort()
        .map(async (name) => [name, await readFile(resolve(base, name), 'utf8')]),
    )
  const before = await contents()
  const { snapshots, errors, sources } = await intakeIndexes(file)
  assert.deepEqual(await contents(), before)
  assert.deepEqual(errors, [])
  assert.deepEqual(sources, [
    { name: 'upstream', accepted: 52, rejected: 0 },
    { name: 'community', accepted: 3, rejected: 0 },
    { name: 'mirror', accepted: 1, rejected: 0 },
  ])
  assert(snapshots instanceof Map)
  assert.equal(snapshots.size, 53)
  for (const [envelope, key, indexes] of [
    [last, first.key, ['upstream', 'community', 'mirror']],
    [alternative, other.key, ['community']],
  ]) {
    const { packages, ...details } = envelope.data
    const listing = digest(envelope)
    assert.deepEqual(snapshots.get(listing), {
      publisher: { ...details, fingerprint: key },
      packages,
      envelope,
      listing,
      indexes: new Set(indexes),
    })
  }
  const firstPage = await search(file)
  assert.equal(firstPage.total, 53)
  assert.equal(firstPage.next, 50)
  assert(!firstPage.matches.some((m) => m.name === 'tools/code-51'))
  const secondPage = await search(file, '', firstPage.next)
  assert.deepEqual(
    new Set([...firstPage.matches, ...secondPage.matches].map((m) => m.listing)),
    new Set(snapshots.keys()),
  )
  const filtered = await search(file, 'upstream code-51')
  assert.equal(filtered.total, 1)
  assert(filtered.matches[0].conflictingKeys && filtered.matches[0].conflictingDigests)
  assert.deepEqual(filtered.matches[0].indexes, ['upstream', 'community', 'mirror'])
})

test('intake and search isolate bad signatures, expiry and failed private indexes with safe diagnostics', async (t) => {
  const base = await scratch(t)
  const { listing } = publisher('Community')
  const valid = listing(1)
  const forged = listing(2)
  forged.data.packages[0].title = 'Replaced after signing'
  const expired = listing(3, '2000-01-01T00:00:00Z')
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  process.env[tokenEnv] = token
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.url)
    if (req.url === '/private' && req.headers.authorization === 'Bearer ' + token)
      return res.end(JSON.stringify([valid, forged, expired]))
    if (req.url === '/redirect') res.writeHead(302, { location: '/elsewhere' })
    else if (req.url === '/large') return res.end(' '.repeat(MAX_BYTES + 1))
    else res.writeHead(req.url === '/private' ? 401 : 503)
    res.end(token)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    delete process.env[tokenEnv]
    return new Promise((done) => server.close(done))
  })
  const endpoint = 'http://127.0.0.1:' + server.address().port
  const file = resolve(base, 'indexes.json')
  await write(
    file,
    config({
      trusted: { url: endpoint + '/private', tokenEnv },
      denied: { url: endpoint + '/private' },
      busy: { url: endpoint + '/busy' },
      redirect: { url: endpoint + '/redirect' },
      large: { url: endpoint + '/large' },
      missing: { file: 'missing-private-index.json' },
      invalid: { url: endpoint + '/private?token=' + token },
    }),
  )
  const { snapshots, errors, sources } = await intakeIndexes(file)
  assert.deepEqual(seen.sort(), ['/busy', '/large', '/private', '/private', '/redirect'])
  assert.deepEqual([...snapshots.keys()], [digest(valid)])
  assert.deepEqual(sources, [{ name: 'trusted', accepted: 1, rejected: 2 }])
  assert.deepEqual(errors, [
    { source: 'trusted', index: 1, error: 'Invalid signed profile' },
    { source: 'trusted', index: 2, error: 'Expired profile' },
    { source: 'denied', error: 'Index HTTP 401' },
    { source: 'busy', error: 'Index HTTP 503' },
    ...['redirect', 'large', 'missing', 'invalid'].map((source) => ({
      source,
      error: 'Index unavailable or invalid',
    })),
  ])
  const page = await search(file)
  assert.deepEqual(page.errors, errors)
  assert.deepEqual(page.sources, sources)
  const output = JSON.stringify([errors, sources, ...snapshots.values()])
  for (const privateValue of [token, tokenEnv, endpoint, 'missing-private-index.json'])
    assert(!output.includes(privateValue))
})

test('intake rejects ambiguous, oversized or malformed operator configuration before loading', async (t) => {
  const file = resolve(await scratch(t), 'indexes.json')
  const item = { file: 'offers.json' }
  const raw = JSON.stringify(config({ team: item }))
  await assert.rejects(intakeIndexes(file), { message: 'Intake indexes unavailable or invalid' })
  await writeFile(file, raw.padEnd(MAX_BYTES))
  assert.deepEqual(await intakeIndexes(file), {
    snapshots: new Map(),
    sources: [],
    errors: [{ source: 'team', error: 'Index unavailable or invalid' }],
  })
  await writeFile(file, raw.replace('"file":', '"\\u0066ile":"other.json","file":'))
  await assert.rejects(intakeIndexes(file), /Duplicate key in intake indexes/)
  await writeFile(file, raw + ' '.repeat(MAX_BYTES))
  await assert.rejects(intakeIndexes(file), /Message too large/)
  await writeFile(file, Buffer.from([255]))
  await assert.rejects(intakeIndexes(file), /Intake indexes unavailable or invalid/)
  for (const indexes of [
    {},
    Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['team' + i, item])),
  ]) {
    await write(file, config(indexes))
    await assert.rejects(intakeIndexes(file), /one to eight indexes/)
  }
  await write(file, config({ team: { ...item, 'private-configuration': true } }))
  await assert.rejects(intakeIndexes(file), { message: 'Invalid intake indexes' })
})
