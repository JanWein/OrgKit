import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createPublicKey } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { read, write, sha } from '../core/io.js'
import { publicFingerprint } from '../core/registry.js'
import { scaffold } from '../core/setup.js'
import { profile, inspectProfile } from '../core/ecosystem.js'
import { scratch } from './support.js'

const cli = async (...args) =>
  JSON.parse(
    (
      await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
        windowsHide: true,
      })
    ).stdout,
  )

test('a separately obtained public key supplies the trust pin with LF or CRLF', async (t) => {
  const base = await scratch(t)
  const { folder, policy } = await scaffold('seaside/updates', resolve(base, 'starter'))
  const details = resolve(base, 'details.json')
  await write(details, {
    namespace: 'seaside',
    source: 'https://example.org/code',
    owner: 'Seaside',
    license: 'MIT',
    location: 'https://example.org/seaside',
    expires: '2099-01-01T00:00:00Z',
  })
  const offer = await profile(policy, details, resolve(folder, 'keys/seaside.key'), true)
  const file = resolve(base, 'listing.json')
  await write(file, offer)
  const pin = inspectProfile(offer).fingerprint
  const pem = await readFile(resolve(folder, 'keys/seaside.pub'), 'utf8')
  assert.equal(publicFingerprint(pem), pin)
  const path = resolve(base, 'received.pub')
  await writeFile(path, pem.replaceAll('\n', '\r\n'))
  const { fingerprint } = await cli('fingerprint', path)
  assert.equal(fingerprint, pin)
  const raw = sha(await readFile(path))
  assert.notEqual(fingerprint, raw)
  const output = resolve(base, 'consumer.json')
  await assert.rejects(cli('trust', file, raw, output, '--snapshot'), /Verify publisher fingerprint/)
  await cli('trust', file, fingerprint, output, '--snapshot')
  const trusted = (await read(output)).sources.seaside
  assert.equal(publicFingerprint(await readFile(resolve(base, trusted.publicKey))), pin)
  assert.equal(trusted.location, offer.data.location)
})

test('fingerprint rejects private, ambiguous and non-Ed25519 input without printing keys', async (t) => {
  const base = await scratch(t)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { format: 'pem', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
  const other = generateKeyPairSync('x25519').publicKey.export({ format: 'pem', type: 'spki' })
  const der = createPublicKey(publicKey).export({ format: 'der', type: 'spki' })
  const extra = Buffer.concat([der, Buffer.from([1])]).toString('base64')
  for (const key of [
    privateKey,
    other,
    publicKey + publicKey,
    publicKey + privateKey,
    'garbage',
    publicKey + 'x',
    publicKey + ' '.repeat(4096),
    '-----BEGIN PUBLIC KEY-----\n' + extra + '\n-----END PUBLIC KEY-----\n',
  ]) {
    assert.throws(() => publicFingerprint(key), /Expected one PEM-encoded Ed25519/)
  }
  const path = resolve(base, 'private.key')
  await writeFile(path, privateKey, { mode: 0o600 })
  await assert.rejects(
    cli('fingerprint', path),
    (e) =>
      e.code === 1 &&
      !e.stdout &&
      !e.stderr.includes(privateKey.split('\n')[1]) &&
      /Expected one PEM-encoded/.test(e.stderr),
  )
  await assert.rejects(cli('fingerprint'), /Use fingerprint/)
})
