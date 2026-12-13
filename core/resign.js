import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, ensure, MAX_BYTES, sha } from './io.js'
import { fingerprint, localMirror, mirrorSource, signatureData } from './registry.js'
import { dependencies } from './pins.js'
import { checkMirror, inspectProfile, readListing, signed, snapshot, writeMirror } from './ecosystem.js'

// A planned handover can reuse reviewed bytes. Only the publisher can decide
// whether to endorse those bytes again. Consumers still choose their own keys.
export async function resign(policy, file, directory, keyFile, approval) {
  const item = await readListing(file)
  const listing = inspectProfile(item)
  const { fingerprint: previousFingerprint, ...data } = listing
  const selected = snapshot(data)
  const catalog = await mirrorSource(policy, data.namespace, selected, previousFingerprint)
  checkMirror(catalog, listing)

  const secret = createPrivateKey(await readFile(keyFile))
  ensure(secret.asymmetricKeyType === 'ed25519', 'Expected a new Ed25519 signing key')
  const key = createPublicKey(secret)
  const next = fingerprint(key)
  ensure(next !== previousFingerprint, 'Choose a different signing key')
  const destination = resolve(directory)
  const files = new Map()
  const affectedBlueprints = []
  for (const [ref, hash] of Object.entries(selected)) {
    const { bytes } = catalog.proofs.get(ref)
    files.set(hash + '.json', Buffer.from(bytes, 'base64'))
    const pins = dependencies(catalog.packages.get(ref).manifest)?.selections
    if (
      pins &&
      Object.entries(pins).some(
        ([request, pin]) =>
          request.startsWith(data.namespace + '/') && pin.signer === previousFingerprint,
      )
    )
      affectedBlueprints.push(ref)
  }
  const summary = {
    namespace: data.namespace,
    previousFingerprint,
    fingerprint: next,
    advertisedLocation: data.location,
    owner: data.owner,
    license: data.license,
    expires: data.expires,
    destination,
    input: digest(item),
    sourcePolicy: digest(catalog.policy),
    releases: data.packages.map(({ name, version, kind, sha256 }) => ({ name, version, kind, sha256 })),
    adapters: data.packages.filter((m) => m.kind === 'Adapter').length,
    affectedBlueprints,
    bytes: [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0),
  }
  const review = digest(summary)
  if (approval === undefined) return { ...summary, review }
  ensure(review === approval, 'Signing review changed')

  // Sign only after confirmation. Serialize standard v1 fields without any
  // unsigned attributes that might have accompanied the original index.
  const signature = (bytes) => sign(null, bytes, secret).toString('base64')
  const entries = data.packages.map(({ name, version, sha256 }) => ({
    name,
    version,
    sha256,
    signature: signature(signatureData({ name, version, sha256 })),
  }))
  const index = JSON.stringify({ apiVersion: 'orgkit/v1', packages: entries })
  const envelope = JSON.stringify({
    data,
    publicKey: key.export({ type: 'spki', format: 'pem' }),
    signature: signature(signed(data)),
  })
  ensure(
    Buffer.byteLength(index) <= MAX_BYTES && Buffer.byteLength(envelope) <= MAX_BYTES,
    'Oversized mirror index',
  )
  await writeMirror(destination, files, index, envelope)
  const output = inspectProfile(await readListing(resolve(destination, 'listing.json')))
  ensure(digest(output) === digest({ ...data, fingerprint: next }), 'Signed listing changed')
  // localMirror takes the verified key directly. No trust file is installed.
  const source = { publicKey: 'listing.json', snapshot: selected, expires: data.expires }
  checkMirror(await localMirror(destination, data.namespace, source, key), output)
  return { ...summary, review, index: sha(index), listing: sha(envelope), exported: true }
}
