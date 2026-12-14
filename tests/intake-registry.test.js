import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { MAX_BYTES, sha, write } from '../core/io.js'
import { fingerprint, intakeReader, signatureData } from '../core/registry.js'
import { scratch } from './support.js'

const namespace = 'guild'
const keys = generateKeyPairSync('ed25519')
const key = keys.publicKey
const pin = fingerprint(key)
const source = { location: 'registry', fingerprint: pin }
const index = (...entries) => ({ apiVersion: 'orgkit/v1', packages: entries })

function release(version = '1.0.0', encode = (m) => Buffer.from(JSON.stringify(m)), ns = namespace) {
  const name = ns + '/label'
  const manifest = {
    apiVersion: 'orgkit/v1',
    name,
    version,
    kind: 'Capability',
    title: 'Label',
    schema: { type: 'string' },
  }
  const bytes = encode(manifest)
  const entry = { name, version, sha256: sha(bytes) }
  entry.signature = sign(null, signatureData(entry), keys.privateKey).toString('base64')
  return { ref: name + '@' + version, manifest, bytes, entry, file: entry.sha256 + '.json' }
}

test('Intake reads only requested signed bytes and shares one authenticated index per approved source and run', async (t) => {
  const base = await scratch(t)
  const first = release()
  const second = release('1.1.0')
  const unrelated = release('2.0.0')
  const another = release('1.0.0', undefined, 'vendor')
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  process.env[tokenEnv] = token
  const files = new Map([first, second, another].map((item) => [item.file, item.bytes]))
  const visits = []
  const server = createServer((req, res) => {
    visits.push(req.url)
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end()
    const bytes = files.get(req.url.split('/').at(-1))
    if (!bytes) return res.writeHead(404).end()
    res.end(bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    delete process.env[tokenEnv]
    await new Promise((done) => server.close(done))
  })
  const location = 'http://127.0.0.1:' + server.address().port + '/approved'
  const approved = { location, tokenEnv, fingerprint: pin }
  files.set(
    'index.json',
    JSON.stringify(
      index(
        { ...first.entry, location: location + '/advertised' },
        second.entry,
        unrelated.entry,
        another.entry,
      ),
    ),
  )
  const read = intakeReader(base)
  const get = (item, approvedSource = approved) =>
    read(namespace, approvedSource, key, item.ref, item.entry.sha256)
  const [a, b] = await Promise.all([get(first), get(second, { ...approved })])
  for (const [item, { record, proof }] of [
    [first, a],
    [second, b],
  ]) {
    assert.deepEqual(record, { manifest: item.manifest, sha256: item.entry.sha256, signer: pin })
    assert.equal(proof.entry.signature, item.entry.signature)
    assert.deepEqual(Buffer.from(proof.bytes, 'base64'), item.bytes)
    assert.ok(!JSON.stringify(proof).includes(token))
  }
  assert.deepEqual(
    visits.slice().sort(),
    ['/approved/index.json', '/approved/' + first.file, '/approved/' + second.file].sort(),
  )
  await assert.rejects(get(first, { ...approved, revoked: [first.entry.sha256] }), /Revoked/)
  await assert.rejects(get(first, { ...approved, expires: '2000-01-01T00:00:00Z' }), /Expired/)
  await assert.rejects(
    get(first, { ...approved, snapshot: { [second.ref]: second.entry.sha256 } }),
    /snapshot/,
  )
  assert.equal(visits.length, 3)

  await read('vendor', approved, key, another.ref, another.entry.sha256)
  assert.equal(visits.filter((path) => path === '/approved/index.json').length, 2)
  await get(first, { ...approved, location: location + '/other' })
  assert.deepEqual(visits.slice(-2), ['/approved/other/index.json', '/approved/other/' + first.file])
  await assert.rejects(get(first, { location, fingerprint: pin }), /HTTP 401/)
  assert.equal(visits.at(-1), '/approved/index.json')
  // An index response stays local to the reader. Each proof and blob is rechecked.
  files.delete('index.json')
  a.proof.entry.signature = ''
  assert.deepEqual((await get(first)).record, a.record)
  files.set(first.file, Buffer.from('{}'))
  await assert.rejects(get(first), /Digest mismatch/)
  await assert.rejects(
    intakeReader(base)(namespace, approved, key, first.ref, first.entry.sha256),
    /HTTP 404/,
  )
})

test('Unapproved keys, scopes, snapshots and malformed selectors are rejected before registry access', async (t) => {
  const read = intakeReader(await scratch(t))
  const { ref, entry } = release()
  const get = (candidate = source, publicKey = key, name = ref, hash = entry.sha256) =>
    read(namespace, candidate, publicKey, name, hash)
  await assert.rejects(get(source, generateKeyPairSync('ed25519').publicKey), /fingerprint/)
  await assert.rejects(get(source, keys.privateKey), /fingerprint/)
  const x = generateKeyPairSync('x25519').publicKey
  await assert.rejects(get({ ...source, fingerprint: fingerprint(x) }, x), /fingerprint/)
  await assert.rejects(get({ location: source.location }), /fingerprint/)
  await assert.rejects(get({ ...source, snapshot: { [ref]: '0'.repeat(64) } }), /snapshot/)
  await assert.rejects(get({ ...source, revoked: [entry.sha256] }), /Revoked/)
  await assert.rejects(get({ ...source, expires: '2000-01-01T00:00:00Z' }), /Expired/)
  await assert.rejects(get(source, key, 'vendor/label@1.0.0'), /namespace/)
  await assert.rejects(get(source, key, 'guild/label@^1.0.0'), /policy/)
  await assert.rejects(get(source, key, ref, '../outside'), /policy/)
  await assert.rejects(get({ ...source, location: 'http://registry.invalid/' }), /HTTPS/)
})

test('Intake rejects duplicate or untrusted index entries before requesting a manifest', async (t) => {
  const base = await scratch(t)
  const { ref, entry } = release()
  const path = resolve(base, source.location, 'index.json')
  const check = async (doc, pattern, hash = entry.sha256) => {
    await write(path, doc)
    await assert.rejects(intakeReader(base)(namespace, source, key, ref, hash), pattern)
  }
  await check(index(entry, entry), /Duplicate/)
  await check(index({ ...entry, signature: 'wrong' }), /Untrusted signature/)
  await check(index(entry), /snapshot/, '0'.repeat(64))
  await check(index(), /Missing reviewed release/)
  await check({ ...index(entry), apiVersion: 'unsupported' }, /Invalid index/)
  await check(index(...Array(513).fill(entry)), /Invalid index/)
  const raw = Buffer.from(JSON.stringify(index({ ...entry, note: 'malformed' })))
  raw[raw.indexOf('malformed')] = 0xff
  await writeFile(path, raw)
  await assert.rejects(intakeReader(base)(namespace, source, key, ref, entry.sha256), /UTF-8/)
})

test('A source that expires during retrieval cannot supply a release', async (t) => {
  const base = await scratch(t)
  const { entry, bytes, file, ref } = release()
  await write(resolve(base, source.location, 'index.json'), index(entry))
  await writeFile(resolve(base, source.location, file), bytes)
  const deadline = Date.parse('2030-01-01T00:00:00Z')
  let now = deadline - 1
  t.mock.method(Date, 'now', () => now)
  const active = { ...source, expires: new Date(deadline).toISOString() }
  const pending = intakeReader(base)(namespace, active, key, ref, entry.sha256)
  now = deadline
  await assert.rejects(pending, /Expired/)
})

test('Intake verifies original manifest bytes, UTF-8, size, schema and label', async (t) => {
  const base = await scratch(t)
  const store = resolve(base, source.location)
  await mkdir(store)
  const check = async (item, pattern, bytes = item.bytes) => {
    await write(resolve(store, 'index.json'), index(item.entry))
    await writeFile(resolve(store, item.file), bytes)
    await assert.rejects(
      intakeReader(base)(namespace, source, key, item.ref, item.entry.sha256),
      pattern,
    )
  }
  await check(release(), /Digest mismatch/, Buffer.from('{}'))
  await check(
    release('1.0.0', (m) => {
      const bytes = Buffer.from(JSON.stringify(m))
      bytes[bytes.indexOf('Label')] = 0xff
      return bytes
    }),
    /UTF-8/,
  )
  await check(
    release('1.0.0', () => Buffer.alloc(MAX_BYTES + 1, 32)),
    /too large/,
  )
  await check(
    release('1.0.0', () => Buffer.from('{')),
    /invalid JSON/,
  )
  await check(
    release('1.0.0', () => Buffer.from('{}')),
    /Expected Capability/,
  )
  await check(
    release('1.0.0', (m) => Buffer.from(JSON.stringify({ ...m, version: '1.0.1' }))),
    /Mislabeled/,
  )
})
