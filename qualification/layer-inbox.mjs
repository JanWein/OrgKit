// SPDX-License-Identifier: MIT
// Check the complete, disposable inter-job artifact before either forwarding
// it or allowing the recipient to generate its own private selection.
import { lstat, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { checkedJSON, ensure, MAX_BYTES, pretty, regularBytes, sha } from '../core/io.js'
import { receiveLayer } from '../examples/project-directory/activate.mjs'

const roles = ['forge', 'departments', 'organisations']
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

async function only(dir, entries) {
  ensure((await lstat(dir)).isDirectory(), 'Expected public directory')
  ensure(same((await readdir(dir)).sort(), entries.sort()), 'Unexpected publisher artifact contents')
}

async function bytes(path) {
  const data = await regularBytes(path, MAX_BYTES, 'Expected one regular public file')
  ensure(!data.includes('PRIVATE KEY'), 'Unexpected signing material')
  return data
}

export async function inspectLayers(root, digest, role = 'organisations') {
  ensure(root && hash(digest) && roles.includes(role), 'Missing edition authority')
  const names = roles.slice(0, roles.indexOf(role) + 1)
  await only(root, ['anchor.json', '0', '1', '2'])
  const anchor = await bytes(resolve(root, 'anchor.json'))
  ensure(sha(anchor) === digest, 'Edition anchor changed')
  const { signers, policies } = checkedJSON(anchor, 'Edition anchor')
  ensure(
    anchor.equals(Buffer.from(pretty({ signers, policies }))) &&
      signers &&
      same(Object.keys(signers).sort(), [...names].sort()) &&
      Object.values(signers).every(hash) &&
      new Set(Object.values(signers)).size === names.length &&
      Array.isArray(policies) &&
      policies.length === 3 &&
      policies.every(hash),
    'Unexpected edition signers or policy digests',
  )

  let prior = new Map()
  for (const [stage, sha256] of policies.entries()) {
    const base = resolve(root, String(stage))
    await only(base, [
      'policy.json',
      ...names.flatMap((name) => ['key-' + name + '.pub', 'registry-' + name]),
    ])
    const policy = resolve(base, 'policy.json')
    const file = await bytes(policy)
    ensure(sha(file) === sha256, 'Edition policy changed')
    const { sources } = checkedJSON(file, 'Edition policy')
    for (const name of names) {
      const location = 'registry-' + name
      const publicKey = 'key-' + name + '.pub'
      const { snapshot } = sources[name]
      const hashes = Object.values(snapshot)
      ensure(
        same(sources[name], { location, publicKey, fingerprint: signers[name], snapshot }) &&
          hashes.length === (name === 'forge' ? 10 + 2 * stage : 1 + stage) &&
          hashes.every(hash),
        'Unexpected edition authority',
      )
      await bytes(resolve(base, publicKey))
      const folder = resolve(base, location)
      await only(folder, ['index.json', ...hashes.map((h) => h + '.json')])
      for (const h of hashes)
        ensure(sha(await bytes(resolve(folder, h + '.json'))) === h, 'Changed public manifest')
      await bytes(resolve(folder, 'index.json'))
    }

    // The consumer checks the actual signature and edition profile for every
    // release. Also refuse extra index entries that a snapshot would ignore.
    const catalog = await receiveLayer({ policy, sha256 }, stage, role)
    for (const [ref, proof] of prior)
      ensure(same(catalog.proofs.get(ref), proof), 'Changed preceding edition')
    for (const name of names) {
      const packages = []
      for (const [ref, { entry }] of catalog.proofs) {
        if (!ref.startsWith(name + '/')) continue
        const { name: id, version, sha256, signature } = entry
        packages.push({ name: id, version, sha256, signature })
      }
      const index = await bytes(resolve(base, sources[name].location, 'index.json'))
      ensure(
        index.equals(Buffer.from(pretty({ apiVersion: 'orgkit/v1', packages }))),
        'Unexpected public index',
      )
    }
    prior = catalog.proofs
  }
  return { signers, policies }
}
