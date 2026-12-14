import { resolve, extname } from 'node:path'
import semver from 'semver'
import { inspectAdapterFiles } from './ecosystem.js'
import { digest, ensure } from './io.js'

const name = /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/
const version = /^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}$/
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value)
const hex = (value) => matches(value, /^[a-f0-9]{64}$/)
const dictionary = (value) =>
  value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value))

// The catalog has already checked signatures over the publisher's original
// bytes. Preserve their digests even when JSON formatting differs locally.
function release(catalog, ref) {
  const record = catalog.packages.get(ref)
  const m = record?.manifest
  ensure(
    matches(m?.name, name) &&
      matches(m.version, version) &&
      ref === m.name + '@' + m.version &&
      hex(record.sha256) &&
      hex(record.signer),
    'Expected an exact verified catalog release',
  )
  return record
}

export function adapterFiles(manifest) {
  const { runner, metadata } = manifest
  ensure(
    manifest.kind === 'Adapter' && ['node', 'python', 'wasm'].includes(runner),
    'Expected an Adapter release with a supported runner',
  )
  const bundle = metadata?.bundle
  if (bundle !== undefined)
    ensure(
      dictionary(bundle) &&
        typeof bundle.entry === 'string' &&
        extname(bundle.entry) === { node: '.mjs', python: '.py', wasm: '.wasm' }[runner] &&
        (bundle.payload === undefined ||
          (dictionary(bundle.payload) && !Object.hasOwn(bundle.payload, bundle.entry))),
      'Invalid adapter bundle entry or payload',
    )
  const contents = [manifest.content, ...Object.values(bundle?.payload || {})]
  ensure(
    manifest.content &&
      contents.length <= 128 &&
      contents.every(
        (data) => typeof data === 'string' && Buffer.from(data, 'base64').toString('base64') === data,
      ),
    'Invalid adapter payload encoding',
  )
  const { entry, files, payload } = inspectAdapterFiles(manifest)
  // A signed inventory must also describe a tree that can be materialized
  // and accepted by the installer's inventory scan.
  const directories = files.map(([file]) => file + '/')
  for (const [file] of files)
    ensure(
      !/\.lock(\/|$)/.test(file) &&
        !/\.(key|pem|pfx|secret|sqlite)(\/|$)/i.test(file) &&
        !directories.some((prefix) => file.startsWith(prefix)),
      'Invalid adapter inventory path',
    )
  ensure(
    files.some(([file, hash]) => file === entry && hash === manifest.sha256),
    'Invalid adapter entry digest',
  )
  return { entry, inventory: digest(files), files, payload }
}

// compose independently verifies the installed bytes and policy permissions.
// Match that grant to the selected signed release, including its entry path.
function checkGrant(catalog, provider, record, files, components) {
  const grant = catalog.policy?.providers?.[provider]
  const m = record.manifest
  ensure(
    grant?.runner === m.runner &&
      grant.sha256 === m.sha256 &&
      grant.origin?.namespace === m.name.split('/')[0] &&
      grant.origin.release === record.sha256 &&
      grant.origin.signer === record.signer &&
      grant.inventory === files.inventory &&
      grant.inventoryRoot &&
      grant.file &&
      resolve(catalog.base, grant.inventoryRoot, files.entry) === resolve(catalog.base, grant.file),
    'Installed adapter does not match the reviewed release',
  )
  for (const component of components)
    ensure(
      Array.isArray(grant.packages) &&
        grant.packages.includes(component.manifest.name) &&
        Array.isArray(grant.releases) &&
        grant.releases.includes(component.sha256),
      'Installed adapter requires an approved component release',
    )
}

// Build one deterministic subject per exact release, including shared
// adapters and packages reached through several distinct version ranges.
export function releaseBindings(catalog, selections, resources, releases, installed) {
  ensure(
    typeof installed === 'boolean' &&
      dictionary(releases) &&
      dictionary(selections) &&
      Array.isArray(resources) &&
      resources.length,
    'Expected release selections and explicit adapter mappings',
  )
  const records = new Map(),
    components = new Set(),
    providers = new Map()
  for (const [request, pin] of Object.entries(selections)) {
    const [pkg, range] = request.split('@')
    ensure(
      matches(pkg, name) &&
        request === pkg + '@' + range &&
        matches(range?.replace(/^[~^]/, ''), version) &&
        matches(pin?.version, version) &&
        semver.satisfies(pin.version, range),
      'Invalid release selection',
    )
    const ref = pkg + '@' + pin.version
    const record = release(catalog, ref)
    ensure(
      ['Blueprint', 'Capability', 'Component'].includes(record.manifest.kind) &&
        record.sha256 === pin.sha256 &&
        (pin.signer === undefined || record.signer === pin.signer),
      'Release selection differs from the verified catalog',
    )
    if (record.manifest.kind === 'Component') components.add(ref)
    records.set(ref, record)
  }
  for (const step of resources) {
    const ref = step.package + '@' + step.version
    const record = records.get(ref)
    ensure(
      record?.manifest.kind === 'Component' &&
        record.manifest.name === step.package &&
        record.manifest.version === step.version &&
        matches(step.provider, name) &&
        record.manifest.provider === step.provider,
      'Resource differs from the selected component',
    )
    components.delete(ref)
    if (!providers.has(step.provider)) providers.set(step.provider, new Set())
    providers.get(step.provider).add(record)
  }
  ensure(
    !components.size &&
      Object.keys(releases).length === providers.size &&
      [...providers.keys()].every((provider) => Object.hasOwn(releases, provider)),
    'Map every selected provider to exactly one Adapter release',
  )
  const inventories = new Map()
  const adapters = [...providers.keys()].sort().map((provider) => {
    const ref = releases[provider]
    const record = release(catalog, ref)
    if (!inventories.has(ref)) inventories.set(ref, adapterFiles(record.manifest))
    if (installed) checkGrant(catalog, provider, record, inventories.get(ref), providers.get(provider))
    records.set(ref, record)
    return { provider, release: ref, runner: record.manifest.runner }
  })
  const names = [...records.keys()].sort()
  return {
    subject: names.map((name) => ({ name, digest: { sha256: records.get(name).sha256 } })),
    publishers: names.map((name) => ({ name, signer: records.get(name).signer })),
    adapters,
  }
}
