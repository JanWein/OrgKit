import { generateKeyPairSync, sign, verify, createPublicKey, KeyObject } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { dirname, resolve } from 'node:path'
import semver from 'semver'
import { fingerprint, publicFingerprint } from './publisher.js'
import { loadPolicy } from './baseline.js'
import { projectPolicy } from './activation-pin.js'
import {
  checkedDocument,
  ensure,
  exclusive,
  MAX_BYTES,
  optional,
  parse,
  pretty,
  read,
  sha,
  write,
} from './io.js'
import { validateManifest, validatePolicy } from './schema.js'
import { bounded, request, secret as registrySecret } from './http.js'

export const signatureData = ({ name, version, sha256 }) =>
  Buffer.from(`orgkit/v1\n${name}\n${version}\n${sha256}\n`)
const refOf = (m) => m.name + '@' + m.version
export { fingerprint, publicFingerprint }
export async function publisherKeys(base, source) {
  const load = async (path, pin) => {
    const bytes = await readFile(resolve(base, path))
    if (pin) ensure(publicFingerprint(bytes) === pin, 'Publisher key differs from approved fingerprint')
    const key = createPublicKey(bytes)
    ensure(key.asymmetricKeyType === 'ed25519', 'Expected an Ed25519 publisher key')
    return key
  }
  const keys = [load(source.publicKey, source.fingerprint)]
  for (const path of source.previousKeys || []) keys.push(load(path))
  const old = source.transition
  if (old && Date.parse(old.until) > Date.now()) keys.push(load(old.publicKey, old.fingerprint))
  return Promise.all(keys)
}

// Only legacy sources accept previousKeys without per-release constraints.
// Grants carry the immutable adapter digest but no package reference.
export function checkPublisher(source, signer, hash, ref) {
  if (!source.fingerprint || signer === source.fingerprint) return
  const old = source.transition
  ensure(
    old &&
      old.fingerprint === signer &&
      Date.parse(old.until) > Date.now() &&
      (ref ? old.releases[ref] === hash : Object.values(old.releases).includes(hash)),
    'Release outside publisher transition',
  )
}
// Preserve the entry-only v1 pin for adapters without optional bindings.
// Inventory, image, target and worker identity are execution inputs as well.
export function executionPin(grant) {
  const hash = (value) => sha(JSON.stringify(value))
  const base =
    grant.runner === 'remote'
      ? hash([grant.endpoint, grant.sha256, ...(grant.workerClient ? [grant.workerClient] : [])])
      : grant.inventory
        ? hash([grant.sha256, grant.inventory, grant.container || null])
        : grant.sha256
  const pin =
    !grant.destination && !grant.workerPin
      ? base
      : hash([base, grant.destination || null, grant.workerPin || null])
  return grant.checkpointSources?.length
    ? hash([pin, 'checkpointSources', [...grant.checkpointSources].sort()])
    : pin
}
function verifyRelease(entry, namespace, key) {
  const { name, version, sha256, signature } = entry
  ensure(
    typeof name === 'string' &&
      name.split('/')[0] === namespace &&
      /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/.test(name),
    'Namespace violation in ' + namespace,
  )
  ensure(
    typeof version === 'string' &&
      semver.valid(version) === version &&
      typeof sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(sha256),
    'Bad index entry in ' + namespace,
  )
  ensure(
    typeof signature === 'string' &&
      verify(null, signatureData(entry), key, Buffer.from(signature, 'base64')),
    'Untrusted signature for ' + refOf(entry),
  )
}
export async function keygen(prefix) {
  const keys = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  })
  await mkdir(dirname(prefix), { recursive: true, mode: 0o700 })
  await writeFile(prefix + '.key', keys.privateKey, { flag: 'wx', mode: 0o600 })
  await writeFile(prefix + '.pub', keys.publicKey, { flag: 'wx' })
  return { publicKey: prefix + '.pub', privateKey: prefix + '.key' }
}
export async function publish(manifest, directory, key, tokenEnv) {
  const { name, version } = validateManifest(manifest)
  const bytes = Buffer.from(pretty(manifest))
  ensure(bytes.length <= MAX_BYTES, 'Package exceeds 1 MiB')
  const entry = { name, version, sha256: sha(bytes) }
  const secret = await readFile(key)
  const publicKey = createPublicKey(secret)
  ensure(publicKey.asymmetricKeyType === 'ed25519', 'Expected Ed25519 key')
  entry.signature = sign(null, signatureData(entry), secret).toString('base64')
  if (/^https?:\/\//i.test(directory)) {
    ensure(tokenEnv, 'Specify --token-env for remote publication')
    return request(directory.replace(/\/$/, '') + '/releases', registrySecret(tokenEnv), {
      entry,
      manifest,
    })
  }
  return acceptRelease(manifest, entry, directory, name.split('/')[0], publicKey)
}

function verifyAny(entry, namespace, keys) {
  let error
  for (const key of keys) {
    try {
      verifyRelease(entry, namespace, key)
      return key
    } catch (e) {
      error = e
    }
  }
  throw error
}
export async function acceptRelease(
  manifest,
  descriptor,
  directory,
  namespace,
  publicKey,
  previous = [],
) {
  const { name, version, sha256, signature } = descriptor
  const entry = { name, version, sha256, signature }
  verifyRelease(entry, namespace, publicKey)
  const bytes = Buffer.from(pretty(manifest))
  ensure(bytes.length <= MAX_BYTES && sha(bytes) === sha256, 'Release digest mismatch')
  ensure(refOf(validateManifest(manifest)) === refOf(entry), 'Mislabeled package')
  return exclusive(resolve(directory, '.publish.lock'), async () => {
    const index = resolve(directory, 'index.json')
    const data = await optional(index, { apiVersion: 'orgkit/v1', packages: [] })
    ensure(data.apiVersion === 'orgkit/v1' && Array.isArray(data.packages), 'Invalid registry index')
    for (const prior of data.packages) verifyAny(prior, name.split('/')[0], [publicKey, ...previous])
    ensure(!data.packages.some((p) => refOf(p) === refOf(entry)), refOf(entry) + ' is immutable')
    data.packages.push(entry)
    ensure(data.packages.length <= 512 && Buffer.byteLength(pretty(data)) <= MAX_BYTES, 'Registry full')
    await write(resolve(directory, entry.sha256 + '.json'), manifest)
    await write(index, data)
    return entry
  })
}

async function retrieve(base, source, file) {
  const { location, tokenEnv } = source
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(location)) {
    return bounded(createReadStream(resolve(base, location, file)))
  }
  const url = new URL(location.replace(/\/?$/, '/') + file)
  ensure(
    !url.username && !url.password && !url.search && !url.hash,
    'Use tokenEnv for registry authentication',
  )
  ensure(
    url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)),
    'HTTPS required outside loopback',
  )
  const headers = {}
  if (tokenEnv) {
    ensure(process.env[tokenEnv], 'Missing registry credential ' + tokenEnv)
    headers.Authorization = 'Bearer ' + process.env[tokenEnv]
  }
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    throw new Error('Registry returned HTTP ' + response.status)
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    ensure(size <= MAX_BYTES, 'Registry file exceeds 1 MiB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// An exact lock limits the required sources and blobs. Cache entries are
// untrusted, including on a second read. Check signatures against today's policy.
export async function openCatalog(policyPath, lock, cacheDir, activation) {
  const base = dirname(resolve(policyPath))
  const policy = await projectPolicy(policyPath, activation)
  return readCatalog(base, policy, lock, cacheDir)
}

// Installation starts from a recipient-owned policy. Parse it once, before
// contacting a registry, and keep that same trust snapshot for every proof.
export async function installationCatalog(policyPath, offline = false) {
  const policy = await loadPolicy(policyPath, checkedDocument)
  ensure(!Object.keys(policy.providers).length, 'Use an installation policy with no provider grants')
  if (offline)
    for (const { location } of Object.values(policy.sources))
      ensure(!/^[a-z][a-z0-9+.-]*:\/\//i.test(location), 'Use a local catalog for offline review')
  return readCatalog(dirname(resolve(policyPath)), policy)
}

// Keep the worker's grant and package checks on the same policy snapshot.
export function workerCatalog(base, policy, selections) {
  return readCatalog(base, policy, { selections })
}

// Inspect just one already-approved source. Only release references from the
// signed listing are requested. Never follow its advertised registry address.
export async function mirrorSource(policyPath, namespace, snapshot, signer) {
  const base = dirname(resolve(policyPath))
  const source = (await loadPolicy(policyPath)).sources[namespace]
  ensure(source, 'Publisher is missing from operator policy')
  const [key] = await publisherKeys(base, source)
  ensure(fingerprint(key) === signer, 'Current publisher key required for export')
  for (const [ref, hash] of Object.entries(snapshot)) {
    ensure(!source.snapshot || source.snapshot[ref] === hash, 'Release outside snapshot ' + ref)
    ensure(!source.revoked?.includes(hash), 'Revoked release ' + ref)
  }
  const selected = { ...source, snapshot }
  // An export is always verified against the current key alone. Historical
  // allowances can refer to packages outside the chosen subset.
  delete selected.transition
  return readMirror(base, namespace, selected, { key, exactIndex: false })
}

// Verify the files beside a listing before creating any local trust files.
// The caller has already checked the signing key against an independent pin.
export async function localMirror(base, namespace, source, key) {
  return readMirror(base, namespace, { ...source, location: '.' }, { key, exactIndex: true })
}

function readMirror(base, namespace, source, options) {
  const policy = validatePolicy({ sources: { [namespace]: source }, providers: {} })
  return readCatalog(base, policy, undefined, undefined, options)
}

// One intake operation shares an index per approved source, including concurrent
// requests. The caller supplies the operator's location and the independently
// pinned listing key. No public key file is installed or read.
export function intakeReader(base) {
  const indexes = new Map()
  return async (namespace, source, key, ref, sha256) => {
    ensure(
      key instanceof KeyObject &&
        key.type === 'public' &&
        key.asymmetricKeyType === 'ed25519' &&
        fingerprint(key) === source?.fingerprint,
      'Publisher key differs from approved fingerprint',
    )
    ensure(
      typeof namespace === 'string' && typeof ref === 'string' && typeof sha256 === 'string',
      'Expected an exact release and digest',
    )
    ensure(
      source.snapshot === undefined || source.snapshot?.[ref] === sha256,
      'Release outside snapshot ' + ref,
    )
    ensure(!source.revoked?.includes(sha256), 'Revoked release ' + ref)
    const approved = {
      ...source,
      publicKey: 'listing.json',
      snapshot: source.snapshot ?? { [ref]: sha256 },
    }
    const index = () => {
      const id = JSON.stringify([namespace, approved.location, approved.fingerprint, approved.tokenEnv])
      if (!indexes.has(id)) {
        indexes.set(
          id,
          retrieve(base, approved, 'index.json').then((bytes) => {
            ensure(isUtf8(bytes), 'Expected UTF-8 registry index')
            return parse(bytes, namespace)
          }),
        )
      }
      return indexes.get(id)
    }
    const { packages, proofs } = await readMirror(base, namespace, approved, {
      key,
      refs: new Set([ref]),
      index,
    })
    ensure(
      !approved.expires || Date.parse(approved.expires) > Date.now(),
      'Expired publisher trust: ' + namespace,
    )
    const record = packages.get(ref)
    ensure(record?.sha256 === sha256, 'Missing reviewed release ' + ref)
    // Keep the shared index private even if a caller edits the returned proof.
    return { record, proof: structuredClone(proofs.get(ref)) }
  }
}

// The replacement key has been checked against an operator-supplied pin. Its
// public file must not be written before the operator confirms the review.
export function reviewSource(base, namespace, source, current, previous) {
  ensure(fingerprint(current) === source.fingerprint, 'Wrong replacement publisher key')
  const keys = [current]
  if (source.transition) {
    ensure(
      previous && fingerprint(previous) === source.transition.fingerprint,
      'Wrong previous publisher key',
    )
    keys.push(previous)
  }
  return readMirror(base, namespace, source, { keys, exactIndex: false })
}

// A portable blueprint is a subset of several registries. With supplied
// records the only external reads allowed here are local operator keys.
export async function transferCatalog(base, policy, requested, records) {
  const refs = new Set(requested)
  const publishers = new Map()
  for (const namespace of new Set([...refs].map((ref) => ref.split('/')[0]))) {
    const source = policy.sources[namespace]
    ensure(source, 'Unknown publisher ' + namespace)
    const bytes = await bounded(createReadStream(resolve(base, source.publicKey)), 4096)
    const pin = publicFingerprint(bytes)
    ensure(
      !source.fingerprint || pin === source.fingerprint,
      'Publisher key differs from approved fingerprint',
    )
    publishers.set(namespace, createPublicKey(bytes))
  }
  const catalog = await readCatalog(base, policy, undefined, undefined, { refs, records, publishers })
  for (const ref of refs) ensure(catalog.packages.has(ref), 'Missing transfer release ' + ref)
  return { ...catalog, publishers }
}

async function readCatalog(base, policy, lock, cacheDir, mirror) {
  let mirrorBytes = 0
  for (const [provider, pin] of Object.entries(lock?.providers || {})) {
    const grant = policy.providers[provider]
    ensure(
      grant && executionPin(grant) === pin,
      'Lock does not match resolved packages or providers: ' + provider,
    )
  }
  const packages = new Map()
  const wanted = new Map(),
    proofs = new Map()
  if (lock)
    for (const [req, pin] of Object.entries(lock.selections)) {
      ensure(/^[0-9a-f]{64}$/.test(pin.sha256), 'Invalid lock digest')
      const ref = req.split('@')[0] + '@' + pin.version
      wanted.set(ref, pin.sha256)
    }
  for (const [namespace, source] of Object.entries(policy.sources)) {
    if (mirror?.publishers && !mirror.publishers.has(namespace)) continue
    const selected = [...wanted.keys()].filter((ref) => ref.startsWith(namespace + '/'))
    if (lock && !selected.length) continue
    ensure(
      !source.expires || Date.parse(source.expires) > Date.now(),
      'Expired publisher trust: ' + namespace,
    )
    const keys = mirror
      ? mirror.keys || [mirror.publishers?.get(namespace) ?? mirror.key]
      : await publisherKeys(base, source)
    function check(entry, expected) {
      const key = verifyAny(entry, namespace, keys)
      const ref = refOf(entry)
      ensure(!expected || expected === ref, 'Cache label mismatch')
      ensure(!packages.has(ref), 'Duplicate ' + ref)
      if (source.revoked?.includes(entry.sha256)) {
        ensure(!lock && !mirror?.refs, 'Revoked release ' + ref)
        return null
      }
      ensure(
        !source.snapshot || source.snapshot[ref] === entry.sha256,
        'Release outside snapshot ' + ref,
      )
      if (lock) ensure(wanted.get(ref) === entry.sha256, 'Lock digest mismatch for ' + ref)
      const signer = fingerprint(key)
      checkPublisher(source, signer, entry.sha256, ref)
      return { ref, entry, signer }
    }
    function accept({ ref, entry, signer }, bytes) {
      ensure(bytes.length <= MAX_BYTES && sha(bytes) === entry.sha256, 'Digest mismatch for ' + ref)
      if (mirror?.refs) ensure(isUtf8(bytes), 'Expected UTF-8 transfer manifest ' + ref)
      if (mirror) {
        mirrorBytes += bytes.length
        ensure(mirrorBytes <= 32 * MAX_BYTES, 'Mirror exceeds 32 MiB')
      }
      const m = validateManifest(parse(bytes, ref))
      ensure(refOf(m) === ref, 'Mislabeled package ' + ref)
      packages.set(ref, { manifest: m, sha256: entry.sha256, signer })
      proofs.set(ref, { entry, bytes: bytes.toString('base64') })
    }
    if (lock && cacheDir) {
      for (const ref of selected) {
        const cached = await optional(resolve(cacheDir, wanted.get(ref) + '.json'), null)
        if (cached) accept(check(cached.entry, ref), Buffer.from(cached.bytes, 'base64'))
      }
      if (selected.every((ref) => packages.has(ref))) continue
    }
    if (mirror?.records) {
      for (const [ref, record] of mirror.records) {
        if (!ref.startsWith(namespace + '/')) continue
        accept(check(record.entry, ref), Buffer.from(record.bytes, 'base64'))
      }
      continue
    }
    const get = (file) => retrieve(base, source, file)
    const index = mirror?.index ? await mirror.index() : parse(await get('index.json'), namespace)
    ensure(
      index.apiVersion === 'orgkit/v1' && Array.isArray(index.packages) && index.packages.length <= 512,
      'Invalid index for ' + namespace,
    )
    if (mirror?.exactIndex)
      ensure(
        index.packages.length === Object.keys(source.snapshot).length,
        'Mirror index must match the listing',
      )
    // Validate the entire selected index before requesting any manifest.
    const seen = new Set()
    const pending = []
    for (const entry of index.packages) {
      const ref = refOf(entry)
      if (lock && !wanted.has(ref)) continue
      if (mirror?.refs && !mirror.refs.has(ref)) continue
      if (source.snapshot && !Object.hasOwn(source.snapshot, ref)) continue
      ensure(!seen.has(ref), 'Duplicate ' + ref)
      seen.add(ref)
      if (packages.has(ref)) continue
      const checked = check(entry)
      if (checked) pending.push(checked)
    }
    // Bound per-read concurrency and preserve index order, including errors.
    // Finish each batch before returning or starting any further requests.
    const width = 4
    for (let i = 0; i < pending.length; i += width) {
      const batch = pending.slice(i, i + width)
      const files = await Promise.allSettled(batch.map(({ entry }) => get(entry.sha256 + '.json')))
      for (const [j, file] of files.entries()) {
        if (file.status === 'rejected') throw file.reason
        accept(batch[j], file.value)
      }
    }
    if (!lock && !mirror?.refs && source.snapshot)
      for (const [ref, hash] of Object.entries(source.snapshot))
        ensure(
          source.revoked?.includes(hash) || packages.get(ref)?.sha256 === hash,
          'Missing reviewed release ' + ref,
        )
  }
  for (const ref of wanted.keys()) ensure(packages.has(ref), 'Missing locked release ' + ref)
  return { policy, base, packages, proofs }
}
export async function cacheSelections(catalog, lock, dir) {
  for (const [req, pin] of Object.entries(lock.selections)) {
    const ref = req.split('@')[0] + '@' + pin.version
    const proof = catalog.proofs.get(ref)
    ensure(proof && pin.sha256 === proof.entry.sha256, 'Unknown selection ' + ref)
    await write(resolve(dir, pin.sha256 + '.json'), proof)
  }
}
export function resolver(catalog, locked, preferred) {
  const selections = {}
  function select(ref, expected) {
    const [name, range] = ref.split('@')
    const pinned = (locked || preferred)?.selections?.[ref]
    if (locked) ensure(pinned, 'No lock entry for ' + ref)
    const versions = Array.from(catalog.packages.values())
      .filter((p) => p.manifest.name === name)
      .map((p) => p.manifest.version)
    const version = pinned?.version ?? expected?.version ?? semver.maxSatisfying(versions, range)
    const record = catalog.packages.get(name + '@' + version)
    ensure(record && semver.satisfies(version, range), 'No compatible release for ' + ref)
    if (pinned) ensure(record.sha256 === pinned.sha256, 'Lock digest mismatch for ' + ref)
    if (expected)
      ensure(
        version === expected.version &&
          record.sha256 === expected.sha256 &&
          record.signer === expected.signer,
        'Blueprint dependency differs from the reviewed version, digest or signer for ' + ref,
      )
    ensure(!selections[ref] || selections[ref].version === version, 'Conflicting versions for ' + ref)
    selections[ref] = { version, sha256: record.sha256 }
    return record.manifest
  }
  return { select, selections }
}
