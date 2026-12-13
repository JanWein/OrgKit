import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname, extname } from 'node:path'
import { createPublicKey, sign, verify } from 'node:crypto'
import semver from 'semver'
import { z } from 'zod'
import { read, pretty, digest, ensure, sha } from './io.js'
import { openCatalog, publish } from './registry.js'
import { inventory, treeDigest } from './artifacts.js'
import { validatePolicy } from './schema.js'
import { serviceURL } from './http.js'

const text = z.string().min(1).max(500)
export const profileSchema = z.strictObject({
  apiVersion: z.literal('orgkit/publisher-v1'),
  namespace: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  owner: text,
  license: text,
  source: text,
  location: text,
  expires: text,
  compatibility: text.optional(),
  packages: z
    .array(
      z.strictObject({
        name: text,
        version: text,
        title: text,
        offers: z.array(text),
        requires: z.array(text),
      }),
    )
    .max(512),
})
function validate(profile) {
  const p = profileSchema.parse(profile)
  serviceURL(p.location)
  ensure(Date.parse(p.expires) > Date.now(), 'Expired profile')
  for (const item of p.packages)
    ensure(item.name.startsWith(p.namespace + '/') && semver.valid(item.version), 'Invalid package')
  return p
}
const signed = (p) => Buffer.from('orgkit/publisher-v1\n' + digest(p))
export async function profile(policy, description, keyFile) {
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
    .map((r) => r.manifest)
    .filter(
      (m) => m.name.startsWith(config.namespace + '/') && ['Component', 'Blueprint'].includes(m.kind),
    )
    .map((m) => ({
      name: m.name,
      version: m.version,
      title: m.title,
      offers: Object.values(m.provides || {}),
      requires: Object.values(m.requires || {}),
    }))
  const data = validate({ ...config, apiVersion: 'orgkit/publisher-v1', packages })
  return { data, publicKey, signature: sign(null, signed(data), key).toString('base64') }
}
function inspectProfile(item) {
  ensure(item.publicKey.startsWith('-----BEGIN PUBLIC KEY-----'), 'Expected SPKI public key')
  const key = createPublicKey(item.publicKey)
  const p = validate(item.data)
  ensure(
    key.asymmetricKeyType === 'ed25519' &&
      verify(null, signed(p), key, Buffer.from(item.signature, 'base64')),
    'Invalid profile signature',
  )
  return { ...p, fingerprint: sha(key.export({ format: 'der', type: 'spki' })) }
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
  return [...catalog.packages.values()].map(({ manifest, sha256 }) => {
    const { content, ...descriptor } = manifest
    if (manifest.kind === 'Adapter' && descriptor.metadata?.bundle) {
      const { payload, ...bundle } = descriptor.metadata.bundle
      descriptor.metadata = { ...descriptor.metadata, bundle }
    }
    return { manifest: descriptor, sha256 }
  })
}
async function create(file, data) {
  await writeFile(file, data, { flag: 'wx', mode: 0o600 })
}
export async function trust(file, fingerprint, destination, policy, tokenEnv) {
  const item = await read(file)
  const p = inspectProfile(item)
  ensure(p.fingerprint === fingerprint, 'Verify publisher fingerprint independently')
  const current = policy ? validatePolicy(await read(policy)) : { sources: {}, providers: {} }
  ensure(!Object.hasOwn(current.sources, p.namespace), 'Namespace already assigned')
  const folder = dirname(resolve(destination))
  if (policy) ensure(dirname(resolve(policy)) === folder, 'Keep new policy beside original')
  const publicKey = p.namespace + '-' + p.fingerprint.slice(0, 12) + '.pub'
  current.sources[p.namespace] = {
    publicKey,
    location: p.location,
    expires: p.expires,
    ...(tokenEnv ? { tokenEnv } : {}),
  }
  validatePolicy(current)
  await create(resolve(folder, publicKey), item.publicKey)
  await create(destination, pretty(current))
  return { namespace: p.namespace, destination, providerGrantsAdded: 0 }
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
export async function install(policy, component, adapter, dir, approval) {
  const cat = await openCatalog(policy)
  const m = cat.packages.get(component)?.manifest
  const a = cat.packages.get(adapter)?.manifest
  ensure(m?.kind === 'Component' && a?.kind === 'Adapter', 'Use exact Component and Adapter refs')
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
  const summary = {
    component,
    adapter,
    componentDigest: cat.packages.get(component).sha256,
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
  ensure(!Object.hasOwn(cat.policy.providers, m.provider), 'Provider already bound')
  const grant = {
    file: resolve(target, entry),
    runner: a.runner,
    sha256: a.sha256,
    inventory: digest(files),
    inventoryRoot: target,
    origin: { namespace: a.name.split('/')[0], release: summary.release },
    releases: [summary.componentDigest],
    packages: [m.name],
    actions: [],
    flows: Object.values(m.requires || {}),
  }
  const output = resolve(cat.base, 'policy-' + review.slice(0, 12) + '.json')
  cat.policy.providers[m.provider] = grant
  await create(output, pretty(validatePolicy(cat.policy)))
  return { output, grant }
}
