// SPDX-License-Identifier: MIT
import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { checkedJSON, ensure, MAX_BYTES, pretty, regularBytes, sha, write } from '../../core/io.js'
import { transferCatalog } from '../../core/registry.js'

const ref = ({ name, version }) => name + '@' + version
const read = (file) => regularBytes(file, MAX_BYTES, 'Expected one regular registry file')

async function optional(file) {
  try {
    return await read(file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

// Keep untrusted index metadata out of the recipient's registry.
function descriptor({ name, version, sha256, signature }) {
  return { name, version, sha256, signature: Buffer.from(signature, 'base64').toString('base64') }
}

// Caller protects the tree and holds the installation's writer lease throughout
// commit. A retry may find a blob without its index, or a complete namespace
// whose releases are still hidden by the old Hub policy.
export async function prepareAppend(registry, before, after, proofs) {
  const blobs = []
  const indexes = []
  const records = new Map()
  const dirs = new Map()
  let additions = 0
  let signed = true
  async function directory(path) {
    const info = await lstat(path, { bigint: true })
    ensure(info.isDirectory(), 'Expected a local registry directory')
    return [info.dev, info.ino]
  }
  dirs.set(registry, await directory(registry))
  ensure(
    same(Object.keys(before.sources).sort(), Object.keys(after.sources).sort()),
    'Changed publishers',
  )
  for (const [ns, source] of Object.entries(after.sources)) {
    const { snapshot, publicKey } = source
    const prior = before.sources[ns].snapshot
    const dir = resolve(registry, ns)
    ensure(
      ['forge', 'departments', 'organisations', 'local'].includes(ns) &&
        source.location === ns &&
        [ns + '.pub', 'key-' + ns + '.pub'].includes(publicKey),
      'Expected an installed publisher directory',
    )
    dirs.set(dir, await directory(dir))
    await regularBytes(resolve(registry, publicKey), 4096, 'Expected one public key')
    const path = resolve(dir, 'index.json')
    const original = await read(path)
    const index = checkedJSON(original, 'Registry index')
    ensure(
      index.apiVersion === 'orgkit/v1' &&
        Array.isArray(index.packages) &&
        Object.keys(index).length === 2,
      'Invalid installed registry index',
    )
    const entries = new Map()
    for (const entry of index.packages) {
      const id = ref(entry)
      ensure(
        !entries.has(id) &&
          Object.hasOwn(snapshot, id) &&
          snapshot[id] === entry.sha256 &&
          same(entry, descriptor(entry)),
        'Unexpected installed release ' + id,
      )
      entries.set(id, entry)
    }
    for (const [id, hash] of Object.entries(prior))
      ensure(snapshot[id] === hash && entries.has(id), 'Missing or changed installed release ' + id)
    for (const [id, hash] of Object.entries(snapshot)) {
      ensure(id.startsWith(ns + '/') && /^[a-f0-9]{64}$/.test(hash), 'Invalid release pin')
      const file = resolve(dir, hash + '.json')
      const existing = await optional(file)
      let entry = entries.get(id)
      if (entry) ensure(existing && sha(existing) === hash, 'Missing or changed registry blob ' + id)
      if (Object.hasOwn(prior, id)) {
        records.set(id, { entry, bytes: existing.toString('base64') })
        continue
      }
      const proof = proofs.get(id)
      ensure(
        proof && ref(proof.entry) === id && proof.entry.sha256 === hash,
        'Missing release proof ' + id,
      )
      additions++
      const bytes = Buffer.from(proof.bytes, 'base64')
      const manifest = checkedJSON(bytes, 'Edition manifest')
      ensure(
        sha(bytes) === hash && bytes.equals(Buffer.from(pretty(manifest))),
        'Expected canonical release ' + id,
      )
      if (existing) ensure(existing.equals(bytes), 'Conflicting registry blob ' + id)
      else blobs.push([file, manifest])
      if (ns === 'local' && proof.entry.signature === undefined) {
        // A preview never needs the private key. A previous attempt's local
        // signature, if already indexed, must still verify below.
        signed = false
      } else {
        const next = descriptor(proof.entry)
        if (entry) ensure(same(entry, next), 'Conflicting release ' + id)
        else index.packages.push(next)
        entry = next
      }
      if (entry) records.set(id, { entry, bytes: proof.bytes })
    }
    if (index.packages.length > entries.size) indexes.push([path, index, original])
  }
  ensure(additions === proofs.size, 'Unexpected edition proofs')
  await transferCatalog(registry, after, [...records.keys()], records)
  return async function commit() {
    ensure(signed, 'A signed edition is required to append releases')
    signed = false
    for (const [dir, id] of dirs)
      ensure(same(await directory(dir), id), 'Registry directory changed during review')
    for (const [file, manifest] of blobs) {
      ensure(!(await optional(file)), 'Registry blob appeared during review')
      await write(file, manifest)
    }
    for (const [path, index, original] of indexes) {
      ensure((await read(path)).equals(original), 'Registry index changed during review')
      await write(path, index)
    }
  }
}
