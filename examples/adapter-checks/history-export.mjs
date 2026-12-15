// SPDX-License-Identifier: MIT
// Public output of the fixed trial. A transfer carries signed definitions,
// never a provider grant, an implementation, a database or a signing secret.
import assert from 'node:assert/strict'
import { createPublicKey } from 'node:crypto'
import { mkdir, readdir, realpath, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { cli } from './checks.mjs'
import { file, read, sha } from './json.mjs'

const levels = [
  ['team', 'group/team', 7],
  ['project', 'workspace/engineering', 9],
  ['division', 'division/engineering', 10],
  ['company', 'company/engineering', 11],
]
const publishers = ['forge', 'records', 'acme', 'partner', 'group', 'workspace', 'division', 'company']

export async function exportHistory(layers, destination) {
  assert.ok(isAbsolute(destination) && resolve(destination) === destination)
  assert.equal(layers.editions.length, 2)
  const { sources: catalog, providers } = await read(layers.catalog)
  assert.deepEqual(providers, {})
  const sources = {}
  const files = new Map()
  // Re-encode just the public key. Never copy a policy or a directory from
  // the temporary exercise, even if its provider table is empty.
  for (const issuer of publishers) {
    const source = catalog[issuer]
    const key = createPublicKey(await file(source.publicKey, 4096))
    assert.equal(key.asymmetricKeyType, 'ed25519')
    const fingerprint = sha(key.export({ type: 'spki', format: 'der' }))
    assert.equal(fingerprint, source.fingerprint)
    const publicKey = issuer + '.pub'
    files.set(publicKey, key.export({ type: 'spki', format: 'pem' }))
    sources[issuer] = { publicKey, location: 'offline', fingerprint, snapshot: {} }
  }
  assert.equal(new Set(Object.values(sources).map((s) => s.fingerprint)).size, publishers.length)
  const checks = []
  for (const [index, { packs }] of layers.editions.entries()) {
    const version = ['1.0.0', '1.1.0'][index]
    assert.equal(packs.length, levels.length)
    for (const [i, { transfer, sha256, releases }] of packs.entries()) {
      const [level, name, count] = levels[i]
      const bytes = await file(transfer)
      assert.equal(sha(bytes), sha256)
      assert.equal(releases.length, count)
      for (const release of releases) {
        const issuer = release.ref.split('/')[0]
        assert.ok(publishers.includes(issuer))
        assert.ok(['Capability', 'Component', 'Blueprint'].includes(release.kind))
        const source = sources[issuer]
        assert.equal(release.signer, source.fingerprint)
        assert.equal(release.sha256, catalog[issuer].snapshot[release.ref])
        source.snapshot[release.ref] = release.sha256
      }
      const filename = level + '-' + version + '.orgkit.json'
      files.set(filename, bytes)
      checks.push({ filename, root: name + '@' + version, part: level === 'team', sha256, releases })
    }
  }
  files.set('trust.json', JSON.stringify({ sources, providers: {} }, null, 2) + '\n')
  assert.equal(files.size, 17)
  assert.equal(await realpath(dirname(destination)), dirname(destination))
  await mkdir(destination, { mode: 0o700 })
  assert.equal(await realpath(destination), destination)
  const write = (name, data) => writeFile(join(destination, name), data, { mode: 0o600, flag: 'wx' })
  for (const [name, data] of files) await write(name, data)
  for (const { filename, root, part, sha256, releases } of checks) {
    const preview = cli(
      'unpack-blueprint',
      join(destination, filename),
      join(destination, 'preview'),
      '--policy',
      join(destination, 'trust.json'),
      '--sha256',
      sha256,
      ...(part ? ['--part'] : []),
    )
    assert.equal(preview.root, root)
    assert.equal(Boolean(preview.part), part)
    assert.equal(preview.sha256, sha256)
    assert.deepEqual(preview.releases, releases)
    assert.deepEqual(preview.adapters, [])
    assert.equal(preview.providerGrantsAdded, 0)
  }
  // Write the manifest last. An interrupted or failed export is incomplete.
  const names = [...files.keys()].sort()
  assert.deepEqual((await readdir(destination)).sort(), names)
  let manifest = ''
  for (const name of names) {
    const hash = sha(files.get(name))
    assert.equal(sha(await file(join(destination, name))), hash)
    manifest += hash + '  ' + name + '\n'
  }
  await write('SHA256SUMS.txt', manifest)
  return { files: files.size, manifestSha256: sha(manifest) }
}
