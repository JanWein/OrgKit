import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import semver from 'semver'
import { ensure, exclusive, MAX_BYTES, optional, parse, pretty, read, sha, write } from './io.js'
import { validateManifest, validatePolicy } from './schema.js'
import { request, secret as registrySecret } from './http.js'

const signatureData = ({ name, version, sha256 }) =>
  Buffer.from(`orgkit/v1\n${name}\n${version}\n${sha256}\n`)
const refOf = (m) => m.name + '@' + m.version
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

export async function acceptRelease(manifest, descriptor, directory, namespace, publicKey) {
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
    for (const prior of data.packages) verifyRelease(prior, name.split('/')[0], publicKey)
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
    const bytes = await readFile(resolve(base, location, file))
    ensure(bytes.length <= MAX_BYTES, 'Registry file exceeds 1 MiB')
    return bytes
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
  ensure(response.ok && response.body, 'Registry returned HTTP ' + response.status)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    ensure(size <= MAX_BYTES, 'Registry file exceeds 1 MiB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function openCatalog(policyPath) {
  const base = dirname(resolve(policyPath))
  const policy = validatePolicy(await read(policyPath))
  const packages = new Map()
  for (const [namespace, source] of Object.entries(policy.sources)) {
    const key = createPublicKey(await readFile(resolve(base, source.publicKey)))
    ensure(key.asymmetricKeyType === 'ed25519', 'Expected an Ed25519 publisher key')
    const get = (file) => retrieve(base, source, file)
    const index = parse(await get('index.json'), namespace)
    ensure(
      index.apiVersion === 'orgkit/v1' && Array.isArray(index.packages) && index.packages.length <= 512,
      'Invalid index for ' + namespace,
    )
    for (const entry of index.packages) {
      verifyRelease(entry, namespace, key)
      const { sha256 } = entry
      ensure(!packages.has(refOf(entry)), 'Duplicate ' + refOf(entry))
      const bytes = await get(sha256 + '.json')
      ensure(sha(bytes) === sha256, 'Digest mismatch for ' + refOf(entry))
      const m = validateManifest(parse(bytes, refOf(entry)))
      ensure(refOf(m) === refOf(entry), 'Mislabeled package ' + refOf(entry))
      packages.set(refOf(entry), { manifest: m, sha256 })
    }
  }
  return { policy, base, packages }
}
export function resolver(catalog, locked) {
  const selections = {}
  function select(ref) {
    const [name, range] = ref.split('@')
    const pinned = locked?.selections?.[ref]
    if (locked) ensure(pinned, 'No lock entry for ' + ref)
    const versions = Array.from(catalog.packages.values())
      .filter((p) => p.manifest.name === name)
      .map((p) => p.manifest.version)
    const version = pinned?.version ?? semver.maxSatisfying(versions, range)
    const record = catalog.packages.get(name + '@' + version)
    ensure(record && semver.satisfies(version, range), 'No compatible release for ' + ref)
    if (pinned) ensure(record.sha256 === pinned.sha256, 'Lock digest mismatch for ' + ref)
    selections[ref] = { version, sha256: record.sha256 }
    return record.manifest
  }
  return { select, selections }
}
