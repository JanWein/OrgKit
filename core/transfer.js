import { createReadStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { blueprintClosure, partGraph } from './closure.js'
import { compatible } from './compose.js'
import { bounded } from './http.js'
import { checkedDocument, digest, ensure, MAX_BYTES, parse, pretty, sha } from './io.js'
import { loadPolicy } from './baseline.js'
import { dependencies } from './pins.js'
import { fingerprint, transferCatalog } from './registry.js'
import { validatePolicy } from './schema.js'

export const transferLimit = 32 * MAX_BYTES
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

// The original transfer remains closed over a complete, unbound root.
// A part carries one concrete contract per input port and no Adapter releases.
const port = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const contract = z.strictObject({ port, ref: exact })
export const partTransferSchema = z.strictObject({
  apiVersion: z.literal('orgkit/part-transfer-v1'),
  root: exact,
  contracts: z.array(contract).min(1).max(100),
  records: transferSchema.shape.records,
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

// The root publisher signs requests, not a particular parent's implementation.
// Do not use the sender's live registry to silently choose a version for a range.
function selectContracts(manifest, supplied) {
  const requests = manifest.requires || {}
  const ports = Object.keys(requests).sort()
  ensure(ports.length, 'A blueprint part needs at least one required parent port')
  ensure(Object.keys(manifest.exports || {}).length, 'Export at least one port for reuse')
  const choices = new Map()
  ensure(Array.isArray(supplied) && supplied.length <= 100, 'Expected up to 100 parent contracts')
  for (const arg of supplied) {
    ensure(typeof arg === 'string' && arg.length <= 180, 'Expected port=exact contract')
    const [key, ref, ...rest] = arg.split('=')
    contract.parse({ port: key, ref })
    ensure(
      !rest.length && Object.hasOwn(requests, key) && !choices.has(key),
      'Unknown or duplicate parent port',
    )
    ensure(compatible(requests[key], ref), 'Incompatible parent contract for ' + key)
    choices.set(key, ref)
  }
  return ports.map((key) => {
    const ref = choices.get(key) ?? requests[key]
    ensure(
      exact.safeParse(ref).success,
      'Choose an exact --contract ' + key + '=name@version for ' + requests[key],
    )
    return { port: key, ref }
  })
}

function inspectPart(catalog, { root, contracts }) {
  const { manifest } = catalog.packages.get(root) || {}
  ensure(manifest && dependencies(manifest), 'Choose a prepared Blueprint with dependency pins')
  ensure(Object.keys(manifest.exports || {}).length, 'Export at least one port for reuse')
  // Resolve only within the actual transfer. A second included version may
  // win a range. Reject ambiguity rather than changing the approved contract.
  const { refs, parentPorts } = partGraph(catalog, manifest)
  const keys = Object.keys(parentPorts).sort()
  ensure(contracts.length === keys.length, 'Incomplete parent contract list')
  for (const [i, { port, ref }] of contracts.entries()) {
    ensure(keys[i] === port && parentPorts[port].ref === ref, 'Unexpected parent contract for ' + port)
    refs.add(ref)
  }
  return { refs, parentPorts }
}

function inspectTransfer(catalog, doc, bytes, operation, destination) {
  const { root, adapters = [] } = doc
  const { refs, parentPorts } = doc.contracts
    ? inspectPart(catalog, doc)
    : { refs: blueprintClosure(catalog, root) }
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
    ...(parentPorts && { part: true, parentPorts }),
    adapters,
    releases,
    bytes: bytes.length,
    sha256: sha(bytes),
    policyDigest: digest(catalog.policy),
    ...(operation !== 'inspect' && { destination: resolve(destination) }),
    providerGrantsAdded: 0,
  }
  return operation === 'inspect' ? summary : { ...summary, review: digest(summary) }
}

export function packBlueprint(policyFile, root, destination, adapters = [], review) {
  return pack(policyFile, root, destination, adapters, review)
}

export function packPart(policyFile, root, destination, contracts = [], review) {
  return pack(policyFile, root, destination, [], review, contracts)
}

async function pack(policyFile, root, destination, adapters, review, supplied) {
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
  if (supplied === undefined && Object.keys(first.manifest.requires || {}).length)
    throw new Error(
      'Missing binding ' +
        Object.keys(first.manifest.requires)[0] +
        '. Use --part to transfer a blueprint part.',
    )
  const contracts = supplied === undefined ? undefined : selectContracts(first.manifest, supplied)
  const refs = new Set([root, ...selected])
  for (const { ref } of contracts || []) refs.add(ref)
  for (const [request, pin] of Object.entries(pins.selections))
    refs.add(request.split('@')[0] + '@' + pin.version)
  ensure(refs.size <= 512, 'Transfer exceeds 512 releases')
  const catalog = await transferCatalog(base, policy, refs)
  const latest = catalog.packages.get(root)
  ensure(
    first.sha256 === latest.sha256 && first.signer === latest.signer,
    'Blueprint changed during export',
  )
  const records = [...refs].sort().map((ref) => record(catalog.proofs.get(ref)))
  const doc = contracts
    ? partTransferSchema.parse({ apiVersion: 'orgkit/part-transfer-v1', root, contracts, records })
    : transferSchema.parse({ apiVersion: 'orgkit/transfer-v1', root, adapters: selected, records })
  const bytes = encode(doc)
  ensure(bytes.length <= transferLimit, 'Transfer exceeds 32 MiB')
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

export function unpackBlueprint(policyFile, file, destination, sha256, review) {
  return unpack(policyFile, file, destination, sha256, review, false)
}

export function unpackPart(policyFile, file, destination, sha256, review) {
  return unpack(policyFile, file, destination, sha256, review, true)
}

async function unpack(policyFile, file, destination, sha256, review, part) {
  const { catalog, summary } = await inspectArchive(policyFile, file, destination, sha256, part)
  if (review === undefined) return summary
  ensure(review === summary.review, 'Blueprint import review changed')
  const output = await materialize(catalog, summary.destination)
  return { ...summary, output }
}

// Binding and standalone import verify the same bytes with the same operator policy.
export async function inspectArchive(policyFile, file, destination, sha256, part) {
  const bytes = await bounded(createReadStream(file), transferLimit)
  return verifyArchive(policyFile, bytes, sha256, { destination, part: !!part })
}

// Inspection only. No path, import approval, network fallback or activation.
// The CLI unpack path still requires an explicit choice of transfer format.
export async function inspectEdition(policyFile, { bytes, sha256 }) {
  return verifyArchive(policyFile, bytes, sha256)
}

async function verifyArchive(policyFile, bytes, sha256, unpacking) {
  ensure(Buffer.isBuffer(bytes) && bytes.length <= transferLimit, 'Transfer exceeds 32 MiB')
  ensure(sha(bytes) === sha256, 'Transfer digest mismatch')
  const parsed = parse(bytes, 'Transfer')
  const part = unpacking ? unpacking.part : parsed?.apiVersion === 'orgkit/part-transfer-v1'
  if (part) ensure(parsed?.apiVersion !== 'orgkit/transfer-v1', 'Omit --part for a complete blueprint')
  else ensure(parsed?.apiVersion !== 'orgkit/part-transfer-v1', 'Use --part for a blueprint part')
  ensure(
    Array.isArray(parsed?.records) &&
      parsed.records.length <= 512 &&
      (part
        ? Array.isArray(parsed.contracts) && parsed.contracts.length <= 100
        : Array.isArray(parsed.adapters) && parsed.adapters.length <= 32),
    part
      ? 'Expected a blueprint part with at most 512 releases and 100 parent contracts'
      : 'Expected at most 512 releases and 32 adapters',
  )
  const doc = (part ? partTransferSchema : transferSchema).parse(parsed)
  ensure(bytes.equals(encode(doc)), 'Noncanonical transfer encoding')
  ensure(
    ordered(part ? doc.contracts.map((row) => row.port) : doc.adapters) &&
      ordered(doc.records.map(refOf)),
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
  const policy = await loadPolicy(policyFile, unpacking ? undefined : checkedDocument)
  if (!unpacking) ensure(!Object.keys(policy.providers).length, 'Use a grant-free transfer policy')
  const catalog = await transferCatalog(
    dirname(resolve(policyFile)),
    policy,
    [...records.keys()],
    records,
  )
  return {
    catalog,
    summary: inspectTransfer(
      catalog,
      doc,
      bytes,
      unpacking ? 'unpack' : 'inspect',
      unpacking?.destination,
    ),
  }
}
