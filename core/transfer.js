import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { blueprintClosure } from './closure.js'
import { bounded } from './http.js'
import { digest, ensure, MAX_BYTES, parse, pretty, sha } from './io.js'
import { loadPolicy } from './baseline.js'
import { dependencies } from './pins.js'
import { fingerprint, transferCatalog } from './registry.js'
import { validatePolicy } from './schema.js'

const limit = 32 * MAX_BYTES
const name = '[a-z][a-z0-9-]{0,47}/[a-z][a-z0-9-]{0,47}'
const version = Array(3).fill('(0|[1-9][0-9]{0,8})').join('\\.')
const exact = z.string().regex(new RegExp('^' + name + '@' + version + '$'))
const adaptersSchema = z.array(exact).max(32)
const proof = z.strictObject({
  entry: z.strictObject({
    name: z.string().regex(new RegExp('^' + name + '$')),
    version: z.string().regex(new RegExp('^' + version + '$')),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    signature: z.string().length(88),
  }),
  bytes: z
    .string()
    .min(1)
    .max(4 * Math.ceil(MAX_BYTES / 3)),
})
export const transferSchema = z.strictObject({
  apiVersion: z.literal('orgkit/transfer-v1'),
  root: exact,
  adapters: adaptersSchema,
  records: z.array(proof).min(1).max(512),
})

const encode = (doc) => Buffer.from(JSON.stringify(doc) + '\n')
const create = (file, data) => writeFile(file, data, { mode: 0o600, flag: 'wx' })
const refOf = ({ entry }) => entry.name + '@' + entry.version
const ordered = (refs) => refs.every((ref, i) => !i || ref > refs[i - 1])

// Signatures cover the original manifest bytes. Keep those bytes unchanged,
// but never copy arbitrary additional registry index fields into a transfer.
function record({ entry, bytes }) {
  const { name, version, sha256, signature } = entry
  return {
    entry: { name, version, sha256, signature: Buffer.from(signature, 'base64').toString('base64') },
    bytes,
  }
}

function inspectTransfer(catalog, doc, bytes, operation, destination) {
  const { root, adapters } = doc
  const refs = blueprintClosure(catalog, root)
  for (const ref of adapters) {
    ensure(catalog.packages.get(ref)?.manifest.kind === 'Adapter', 'Expected an exact Adapter ' + ref)
    refs.add(ref)
  }
  ensure(
    refs.size === doc.records.length && doc.records.every((item) => refs.has(refOf(item))),
    'Unexpected release outside blueprint dependencies and selected adapters',
  )
  const releases = doc.records.map((item) => {
    const ref = refOf(item)
    const { manifest, signer, sha256 } = catalog.packages.get(ref)
    return { ref, kind: manifest.kind, signer, sha256 }
  })
  for (const ns of catalog.publishers.keys()) {
    const { expires } = catalog.policy.sources[ns]
    ensure(!expires || Date.parse(expires) > Date.now(), 'Expired publisher trust: ' + ns)
  }
  const summary = {
    operation,
    root,
    adapters,
    releases,
    bytes: bytes.length,
    sha256: sha(bytes),
    policyDigest: digest(catalog.policy),
    destination: resolve(destination),
    providerGrantsAdded: 0,
  }
  return { ...summary, review: digest(summary) }
}

export async function packBlueprint(policyFile, root, destination, adapters = [], review) {
  const base = dirname(resolve(policyFile))
  const policy = await loadPolicy(policyFile)
  const selected = adaptersSchema.parse(adapters).sort()
  ensure(ordered(selected), 'Duplicate adapter')
  // Only contact approved publishers of the requested root and its pins.
  // An unrelated unavailable registry must not prevent a handoff.
  const initial = await transferCatalog(base, policy, [exact.parse(root)])
  const first = initial.packages.get(root)
  const pins = dependencies(first.manifest)
  ensure(pins, 'Choose a prepared Blueprint with dependency pins')
  const refs = new Set([root, ...selected])
  for (const [request, pin] of Object.entries(pins.selections))
    refs.add(request.split('@')[0] + '@' + pin.version)
  ensure(refs.size <= 512, 'Transfer exceeds 512 releases')
  const catalog = await transferCatalog(base, policy, refs)
  const latest = catalog.packages.get(root)
  ensure(
    first.sha256 === latest.sha256 && first.signer === latest.signer,
    'Blueprint changed during export',
  )
  const doc = transferSchema.parse({
    apiVersion: 'orgkit/transfer-v1',
    root,
    adapters: selected,
    records: [...refs].sort().map((ref) => record(catalog.proofs.get(ref))),
  })
  const bytes = encode(doc)
  ensure(bytes.length <= limit, 'Transfer exceeds 32 MiB')
  const summary = inspectTransfer(catalog, doc, bytes, 'pack', destination)
  if (review === undefined) return summary
  ensure(review === summary.review, 'Blueprint export review changed')
  await create(summary.destination, bytes)
  return { ...summary, exported: true }
}

// Write only v1 registry files, re-encoded public keys and an inert policy.
// Filenames use verified digests or prefixed namespace slugs, never sender paths.
export async function materialize(catalog, destination, bindings, draft, behaviorSuites) {
  const sources = {}
  const registries = []
  for (const [ns, key] of catalog.publishers) {
    const location = 'registry-' + ns
    const publicKey = 'key-' + ns + '.pub'
    const folder = resolve(destination, location)
    const snapshot = {}
    const packages = []
    for (const [ref, proof] of catalog.proofs) {
      if (!ref.startsWith(ns + '/')) continue
      const { entry } = record(proof)
      snapshot[ref] = entry.sha256
      packages.push(entry)
    }
    const index = pretty({ apiVersion: 'orgkit/v1', packages })
    ensure(Buffer.byteLength(index) <= MAX_BYTES, 'Registry index too large')
    registries.push({ folder, index, packages, publicKey, key })
    const { expires, revoked } = catalog.policy.sources[ns]
    sources[ns] = {
      location,
      publicKey,
      fingerprint: fingerprint(key),
      snapshot,
      ...(expires ? { expires } : {}),
      ...(revoked ? { revoked } : {}),
    }
  }
  const policy = pretty(
    validatePolicy({ sources, providers: {}, ...(behaviorSuites && { behaviorSuites }) }),
  )
  if (behaviorSuites) ensure(Buffer.byteLength(policy) <= MAX_BYTES, 'Suite policy exceeds 1 MiB')
  // Validate all output before reserving a new directory. No activation
  // policy exists until the complete set of verified bytes has been saved.
  await mkdir(destination, { mode: 0o700 })
  for (const { folder, index, packages, publicKey, key } of registries) {
    await mkdir(folder, { mode: 0o700 })
    for (const entry of packages) {
      const { bytes } = catalog.proofs.get(entry.name + '@' + entry.version)
      await create(resolve(folder, entry.sha256 + '.json'), Buffer.from(bytes, 'base64'))
    }
    await create(resolve(folder, 'index.json'), index)
    await create(resolve(destination, publicKey), key.export({ type: 'spki', format: 'pem' }))
  }
  if (bindings) await create(resolve(destination, 'bindings.json'), pretty(bindings))
  if (draft) await create(resolve(destination, 'draft.json'), pretty(draft))
  const output = resolve(destination, 'policy.json')
  await create(output, policy)
  return output
}

export async function unpackBlueprint(policyFile, file, destination, sha256, review) {
  const bytes = await bounded(createReadStream(file), limit)
  ensure(sha(bytes) === sha256, 'Transfer digest mismatch')
  const parsed = parse(bytes, 'Transfer')
  ensure(
    Array.isArray(parsed?.records) &&
      parsed.records.length <= 512 &&
      Array.isArray(parsed.adapters) &&
      parsed.adapters.length <= 32,
    'Expected at most 512 releases and 32 adapters',
  )
  const doc = transferSchema.parse(parsed)
  ensure(bytes.equals(encode(doc)), 'Noncanonical transfer encoding')
  ensure(
    ordered(doc.adapters) && ordered(doc.records.map(refOf)),
    'Duplicate or unordered transfer reference',
  )
  const records = new Map()
  for (const item of doc.records) {
    const signature = Buffer.from(item.entry.signature, 'base64')
    ensure(
      signature.length === 64 && signature.toString('base64') === item.entry.signature,
      'Invalid transfer signature',
    )
    ensure(Buffer.from(item.bytes, 'base64').toString('base64') === item.bytes, 'Invalid transfer bytes')
    records.set(refOf(item), item)
  }
  const policy = await loadPolicy(policyFile)
  const catalog = await transferCatalog(
    dirname(resolve(policyFile)),
    policy,
    [...records.keys()],
    records,
  )
  const summary = inspectTransfer(catalog, doc, bytes, 'unpack', destination)
  if (review === undefined) return summary
  ensure(review === summary.review, 'Blueprint import review changed')
  const output = await materialize(catalog, summary.destination)
  return { ...summary, output }
}
