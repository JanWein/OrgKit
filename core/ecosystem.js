import { readFile, mkdir, writeFile, lstat } from 'node:fs/promises'
import { resolve, dirname, extname, isAbsolute } from 'node:path'
import { createPublicKey, sign, verify } from 'node:crypto'
import semver from 'semver'
import { z } from 'zod'
import { createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { read, pretty, digest, ensure, sha, MAX_BYTES, parse } from './io.js'
import {
  openCatalog,
  publish,
  fingerprint as keyId,
  publisherKeys,
  localMirror,
  mirrorSource,
  reviewSource,
} from './registry.js'
import { inventory, treeDigest } from './artifacts.js'
import { validatePolicy } from './schema.js'
import { bounded, serviceURL } from './http.js'

const text = z.string().min(1).max(500)
const offer = z.strictObject({
  name: text,
  version: text,
  title: text,
  offers: z.array(text),
  requires: z.array(text),
})
export const profileSchema = z.strictObject({
  apiVersion: z.literal('orgkit/publisher-v1'),
  namespace: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  owner: text,
  license: text,
  source: text,
  location: text,
  expires: text,
  compatibility: text.optional(),
  packages: z.array(offer).max(512),
})
// Additional opt-in document. Preserve the publisher-v1 signing order and wire format.
export const listingSchema = profileSchema.extend({
  apiVersion: z.literal('orgkit/listing-v1'),
  packages: z
    .array(
      offer.extend({
        kind: z.enum(['Capability', 'Component', 'Blueprint', 'Adapter']),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        description: text.optional(),
      }),
    )
    .max(512),
})
function validate(profile) {
  const detailed = profile?.apiVersion === 'orgkit/listing-v1'
  const p = (detailed ? listingSchema : profileSchema).parse(profile)
  serviceURL(p.location)
  ensure(Date.parse(p.expires) > Date.now(), 'Expired profile')
  const seen = new Set()
  for (const item of p.packages) {
    ensure(item.name.startsWith(p.namespace + '/') && semver.valid(item.version), 'Invalid package')
    if (detailed) {
      const ref = item.name + '@' + item.version
      ensure(
        /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/.test(item.name) &&
          semver.valid(item.version) === item.version &&
          !seen.has(ref),
        'Invalid or duplicate release',
      )
      seen.add(ref)
    }
  }
  return p
}
export const signed = (p) => Buffer.from(p.apiVersion + '\n' + digest(p))
function describe({ manifest: m, sha256 }, detailed) {
  return {
    name: m.name,
    version: m.version,
    title: m.title,
    offers: Object.values(m.provides || {}),
    requires: Object.values(m.requires || {}),
    ...(detailed && { kind: m.kind, sha256, ...(m.description && { description: m.description }) }),
  }
}
export async function profile(policy, description, keyFile, detailed = false) {
  const config = await read(description)
  const cat = await openCatalog(policy)
  const key = await readFile(keyFile)
  const pem = (k) => createPublicKey(k).export({ format: 'pem', type: 'spki' }).toString()
  const publicKey = pem(key)
  ensure(
    publicKey === pem(await readFile(resolve(cat.base, cat.policy.sources[config.namespace].publicKey))),
    'Publisher key mismatch',
  )
  const packages = [...cat.packages.values()]
    .filter(
      ({ manifest: m }) =>
        m.name.startsWith(config.namespace + '/') &&
        (detailed || ['Component', 'Blueprint'].includes(m.kind)),
    )
    .map((record) => describe(record, detailed))
  const data = validate({
    ...config,
    apiVersion: detailed ? 'orgkit/listing-v1' : 'orgkit/publisher-v1',
    packages,
  })
  return { data, publicKey, signature: sign(null, signed(data), key).toString('base64') }
}
export function inspectProfile(item) {
  ensure(item.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'), 'Expected SPKI public key')
  const key = createPublicKey(item.publicKey)
  const p = validate(item.data)
  ensure(
    key.asymmetricKeyType === 'ed25519' &&
      verify(null, signed(p), key, Buffer.from(item.signature, 'base64')),
    'Invalid profile signature',
  )
  return { ...p, fingerprint: keyId(key) }
}
export async function discover(index, query = '') {
  return inspectDirectory(await read(index), query)
}
export function inspectDirectory(indexData, query = '') {
  ensure(typeof query === 'string' && query.length <= 500, 'Invalid search')
  const items = Array.isArray(indexData) ? indexData : [indexData]
  ensure(items.length <= 128, 'Too many publisher profiles')
  const matches = [],
    errors = []
  for (const [i, item] of items.entries()) {
    try {
      const { packages, ...publisher } = inspectProfile(item)
      for (const candidate of packages)
        if (
          [candidate.name, candidate.title, ...candidate.offers].some((s) =>
            s.toLowerCase().includes(query.toLowerCase()),
          )
        )
          matches.push({ publisher, ...candidate })
    } catch (e) {
      errors.push({ index: i, error: e.message })
    }
  }
  return { matches, errors }
}
export function publicCatalog(catalog) {
  return [...catalog.packages.values()].map(({ manifest, sha256, signer }) => {
    const { content, ...descriptor } = manifest
    if (manifest.kind === 'Adapter' && descriptor.metadata?.bundle) {
      const { payload, ...bundle } = descriptor.metadata.bundle
      descriptor.metadata = { ...descriptor.metadata, bundle }
    }
    return { manifest: descriptor, sha256, signer }
  })
}
async function create(file, data) {
  await writeFile(file, data, { flag: 'wx', mode: 0o600 })
}
export function snapshot(p) {
  ensure(p.apiVersion === 'orgkit/listing-v1' && p.packages.length, 'Use a nonempty detailed listing')
  return Object.fromEntries(p.packages.map((m) => [m.name + '@' + m.version, m.sha256]))
}
export const readListing = async (file) => parse(await bounded(createReadStream(file)), 'Listing')

export function checkMirror(catalog, p, permittedHistory) {
  ensure(Date.parse(p.expires) > Date.now(), 'Expired profile')
  for (const offer of p.packages) {
    const ref = offer.name + '@' + offer.version
    const record = catalog.packages.get(ref)
    ensure(
      record &&
        (record.signer === p.fingerprint ||
          (permittedHistory?.fingerprint === record.signer &&
            permittedHistory.releases[ref] === record.sha256)) &&
        isDeepStrictEqual(describe(record, true), offer),
      'Listing does not match the reviewed release ' + ref,
    )
  }
}

// Standard registry files only. Preserve signed bytes even for publishers
// using different JSON formatting. Omit untrusted fields from index records.
export async function mirror(policy, file, directory, approval) {
  const item = await readListing(file)
  const p = inspectProfile(item)
  const { fingerprint, ...data } = p
  const catalog = await mirrorSource(policy, p.namespace, snapshot(p), fingerprint)
  checkMirror(catalog, p)
  const entries = [],
    files = new Map()
  for (const m of p.packages) {
    const { entry, bytes } = catalog.proofs.get(m.name + '@' + m.version)
    const { name, version, sha256, signature } = entry
    entries.push({
      name,
      version,
      sha256,
      signature: Buffer.from(signature, 'base64').toString('base64'),
    })
    files.set(sha256 + '.json', Buffer.from(bytes, 'base64'))
  }
  const index = JSON.stringify({ apiVersion: 'orgkit/v1', packages: entries })
  const listing = JSON.stringify({
    data,
    publicKey: createPublicKey(item.publicKey).export({ format: 'pem', type: 'spki' }),
    signature: Buffer.from(item.signature, 'base64').toString('base64'),
  })
  ensure(
    Buffer.byteLength(index) <= MAX_BYTES && Buffer.byteLength(listing) <= MAX_BYTES,
    'Oversized mirror index',
  )
  const destination = resolve(directory)
  const summary = {
    namespace: p.namespace,
    fingerprint,
    expires: p.expires,
    advertisedLocation: p.location,
    listing: sha(listing),
    index: sha(index),
    releases: p.packages.map(({ name, version, kind, sha256 }) => ({ name, version, kind, sha256 })),
    adapters: p.packages.filter((m) => m.kind === 'Adapter').length,
    bytes: [...files.values()].reduce((sum, b) => sum + b.length, 0),
    destination,
  }
  const review = digest(summary)
  if (approval === undefined) return { ...summary, review }
  ensure(review === approval, 'Mirror review changed')
  await writeMirror(destination, files, index, listing)
  return { ...summary, review, exported: true }
}
export async function writeMirror(destination, files, index, listing) {
  await mkdir(destination, { mode: 0o700 })
  for (const [name, bytes] of files) await create(resolve(destination, name), bytes)
  await create(resolve(destination, 'index.json'), index)
  await create(resolve(destination, 'listing.json'), listing)
}

export async function trust(
  file,
  fingerprint,
  destination,
  policy,
  tokenEnv,
  freeze = false,
  offline = false,
) {
  ensure(!offline || tokenEnv === undefined, 'Offline mirrors cannot use registry credentials')
  const item = offline ? await readListing(file) : await read(file)
  const p = inspectProfile(item)
  ensure(p.fingerprint === fingerprint, 'Verify publisher fingerprint independently')
  const current = policy ? validatePolicy(await read(policy)) : { sources: {}, providers: {} }
  ensure(!Object.hasOwn(current.sources, p.namespace), 'Namespace already assigned')
  const folder = dirname(resolve(destination))
  if (policy) ensure(dirname(resolve(policy)) === folder, 'Keep new policy beside original')
  const publicKey = p.namespace + '-' + p.fingerprint.slice(0, 12) + '.pub'
  current.sources[p.namespace] = {
    publicKey,
    location: offline ? dirname(resolve(file)) : p.location,
    expires: p.expires,
    ...(tokenEnv ? { tokenEnv } : {}),
    ...(freeze || offline ? { snapshot: snapshot(p) } : {}),
  }
  validatePolicy(current)
  if (offline) {
    const source = current.sources[p.namespace]
    checkMirror(
      await localMirror(source.location, p.namespace, source, createPublicKey(item.publicKey)),
      p,
    )
  }
  await savePublisherKey(destination, publicKey, createPublicKey(item.publicKey))
  await create(destination, pretty(current))
  return { namespace: p.namespace, destination, providerGrantsAdded: 0 }
}
export async function savePublisherKey(destination, publicKey, key) {
  const keyFile = resolve(dirname(resolve(destination)), publicKey)
  const pem = key.export({ format: 'pem', type: 'spki' })
  ensure(keyFile !== resolve(destination), 'Choose a separate policy file')
  try {
    await create(keyFile, pem)
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    // Retrying after a conflicting policy filename must not replace a key.
    const info = await lstat(keyFile)
    ensure(
      info.isFile() && info.size === Buffer.byteLength(pem) && (await readFile(keyFile, 'utf8')) === pem,
      'Conflicting publisher key file',
    )
  }
}

// Only the current key can expand a reviewed snapshot. A new endpoint, removed
// version or changed digest requires a separate trust decision by the operator.
export async function updateSnapshot(policy, file, destination, approval, offline = false) {
  const p = inspectProfile(offline ? await readListing(file) : await read(file))
  const current = validatePolicy(await read(policy))
  const base = dirname(resolve(policy))
  ensure(dirname(resolve(destination)) === base, 'Keep new policy beside original')
  const source = current.sources[p.namespace]
  ensure(
    source?.snapshot &&
      (offline ? isAbsolute(source.location) && !source.tokenEnv : source.location === p.location),
    'Expected same registry and snapshot policy',
  )
  const [key] = await publisherKeys(base, source)
  ensure(keyId(key) === p.fingerprint, 'Current publisher key required')
  const next = snapshot(p)
  for (const [ref, hash] of Object.entries(source.snapshot))
    ensure(next[ref] === hash, 'Removed or changed reviewed release ' + ref)
  const additions = p.packages.filter((m) => !Object.hasOwn(source.snapshot, m.name + '@' + m.version))
  ensure(additions.length, 'No additional releases')
  ensure(
    additions.every((m) => !source.revoked?.includes(m.sha256)),
    'Revoked release in update',
  )
  const location = offline ? dirname(resolve(file)) : p.location
  if (offline) {
    ensure(location !== source.location, 'Use a separate directory for the new mirror')
    checkMirror(
      await localMirror(location, p.namespace, { ...source, snapshot: next, expires: p.expires }, key),
      p,
    )
  } else if (source.fingerprint) {
    // A current listing can describe mixed historical signatures. Only the
    // current key may sign releases newly added to a rotated snapshot.
    const added = { ...p, packages: additions }
    const subset = { ...source, snapshot: snapshot(added), expires: p.expires }
    delete subset.transition
    checkMirror(await reviewSource(base, p.namespace, subset, key), added)
  }
  const summary = {
    namespace: p.namespace,
    fingerprint: p.fingerprint,
    location,
    ...(offline && { previousLocation: source.location, advertisedLocation: p.location }),
    previousPolicy: digest(current),
    previousExpiry: source.expires,
    expires: p.expires,
    additions,
    listing: digest(p),
  }
  const review = digest(summary)
  if (!approval) return { ...summary, review }
  ensure(approval === review, 'Snapshot review changed')
  source.location = location
  source.snapshot = next
  source.expires = p.expires
  await create(destination, pretty(validatePolicy(current)))
  return { destination, additions: additions.length, providerGrantsAdded: 0 }
}

// The directory must be a dedicated, already-built distribution tree.
export async function bundle(name, version, folder, registry, key, tokenEnv, provenance) {
  const meta = await read(provenance)
  const { entry, source, revision, builder, license } = z
    .strictObject({ entry: text, source: text, revision: text, builder: text, license: text })
    .parse(meta)
  const files = await inventory(folder, true)
  const runner = { '.mjs': 'node', '.py': 'python', '.wasm': 'wasm' }[extname(entry)]
  ensure(
    runner && files.length <= 128 && files.some(([name]) => name === entry),
    'Invalid bundle entry or size',
  )
  const payload = {}
  for (const [name, hash] of files) {
    const bytes = await readFile(resolve(folder, name))
    ensure(hash === sha(bytes), 'Build output changed')
    payload[name] = bytes.toString('base64')
  }
  return publish(
    {
      apiVersion: 'orgkit/v1',
      kind: 'Adapter',
      name,
      version,
      title: name.split('/')[1],
      runner,
      sha256: sha(Buffer.from(payload[entry], 'base64')),
      content: payload[entry],
      metadata: {
        bundle: {
          entry,
          source,
          revision,
          builder,
          license,
          files,
          inventory: digest(files),
          payload: Object.fromEntries(Object.entries(payload).filter(([k]) => k !== entry)),
        },
      },
    },
    registry,
    key,
    tokenEnv,
  )
}

// Inspect the same inventory for a staged installation or a catalog-only review.
export function inspectAdapterFiles(a) {
  const b = a.metadata?.bundle
  const entry = b?.entry || 'adapter.' + { node: 'mjs', python: 'py', wasm: 'wasm' }[a.runner]
  const payload = { ...b?.payload, [entry]: a.content }
  const files = Object.keys(payload)
    .sort()
    .map((k) => [k, sha(Buffer.from(payload[k], 'base64'))])
  ensure(
    files.length <= 128 &&
      files.every(([path]) => path.split('/').every((part) => /^[\w@-][\w@.-]{0,100}$/.test(part))),
    'Invalid bundle path',
  )
  if (b)
    ensure(digest(files) === b.inventory && digest(b.files) === b.inventory, 'Bundle inventory mismatch')
  return { entry, payload, files }
}

export async function install(policy, component, adapter, dir, approval, replace = false) {
  const cat = await openCatalog(policy)
  const m = cat.packages.get(component)?.manifest
  const a = cat.packages.get(adapter)?.manifest
  ensure(m?.kind === 'Component' && a?.kind === 'Adapter', 'Use exact Component and Adapter refs')
  const prior = cat.policy.providers[m.provider]
  if (replace)
    ensure(
      prior?.origin &&
        prior.packages.length === 1 &&
        prior.packages[0] === m.name &&
        prior.inventory &&
        !prior.container &&
        prior.runner === a.runner,
      'Replacement requires a single installed package with the same runner',
    )
  const b = a.metadata?.bundle
  const { entry, payload, files } = inspectAdapterFiles(a)
  const summary = {
    policyDigest: digest(cat.policy),
    ...(replace
      ? {
          replaces: {
            origin: prior.origin,
            releases: prior.releases,
            reset:
              'Review all permissions, connections and data retention in the new policy before activation.',
          },
        }
      : {}),
    component,
    adapter,
    componentDigest: cat.packages.get(component).sha256,
    componentSigner: cat.packages.get(component).signer,
    adapterSigner: cat.packages.get(adapter).signer,
    release: cat.packages.get(adapter).sha256,
    provider: m.provider,
    runner: a.runner,
    inputs: m.requires || {},
    outputs: m.provides || {},
    files,
    actions: [],
    secrets: [],
    provenance: b && { source: b.source, revision: b.revision, builder: b.builder, license: b.license },
  }
  const review = digest(summary)
  const target = resolve(dir, 'code')
  if (!approval) {
    await mkdir(dir, { mode: 0o700 })
    for (const [name] of files) {
      const path = resolve(target, name)
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await create(path, Buffer.from(payload[name], 'base64'))
    }
    return { ...summary, review }
  }
  ensure(
    review === approval && (await treeDigest(target)) === digest(files),
    'Review or installed bytes changed',
  )
  ensure(replace || !Object.hasOwn(cat.policy.providers, m.provider), 'Provider already bound')
  const grant = {
    file: resolve(target, entry),
    runner: a.runner,
    sha256: a.sha256,
    inventory: digest(files),
    inventoryRoot: target,
    origin: { namespace: a.name.split('/')[0], release: summary.release, signer: summary.adapterSigner },
    releases: [summary.componentDigest],
    packages: [m.name],
    actions: [],
    flows: [...new Set(Object.values(m.requires || {}))],
  }
  const output = resolve(cat.base, 'policy-' + review.slice(0, 12) + '.json')
  cat.policy.providers[m.provider] = grant
  await create(output, pretty(validatePolicy(cat.policy)))
  return { output, grant }
}
