// SPDX-License-Identifier: MIT
// A recipient key is supplied only by the person confirming an installation
// or a refresh. The service files contain only a public key and signed data.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { checkedJSON, digest, ensure, MAX_BYTES, pretty, regularBytes, sha } from '../../core/io.js'
import { fingerprint, signatureData } from '../../core/registry.js'

export async function identity(file, policy, stack) {
  const path = await realpath(file)
  for (const root of [
    resolve(import.meta.dirname, '../..'),
    dirname(resolve(policy)),
    ...(stack ? [stack] : []),
  ]) {
    const distance = relative(await realpath(root), path)
    ensure(
      isAbsolute(distance) || distance.startsWith('..' + sep),
      'Keep the recipient key outside the runtime, installation and publication',
    )
  }
  const bytes = await regularBytes(file, 4096, 'Expected a separate recipient signing key')
  const privateKey = createPrivateKey(bytes)
  ensure(privateKey.asymmetricKeyType === 'ed25519', 'Use an Ed25519 recipient key')
  const publicKey = createPublicKey(privateKey)
  return { privateKey, publicKey, signer: fingerprint(publicKey) }
}

// Compare file identities, including credential aliases. Never read a service
// credential to decide whether it is also the recipient signing key.
export async function separateKey(file, credentials) {
  const key = await stat(file, { bigint: true })
  for (const path of new Set(credentials)) {
    const info = await stat(path, { bigint: true })
    ensure(
      key.dev !== info.dev || key.ino !== info.ino,
      'Keep signing keys separate from service credentials',
    )
  }
}

// Preview and signing use exactly the same bytes and registry wire format.
export function localProof(manifest, identity) {
  const bytes = Buffer.from(pretty(manifest))
  const { name, version } = manifest
  ensure(name === 'local/teams' && bytes.length <= MAX_BYTES, 'Expected a private team selection')
  const entry = { name, version, sha256: sha(bytes) }
  if (identity)
    entry.signature = sign(null, signatureData(entry), identity.privateKey).toString('base64')
  return { entry, bytes: bytes.toString('base64') }
}

export async function document(path) {
  return checkedJSON(
    await regularBytes(path, MAX_BYTES, 'Expected an unchanged installation file'),
    'Installation file',
  )
}

// Registration records the fixed inputs of this profile. The Hub's current
// catalog grows later, but all grants, paths and trust rules must stay fixed.
// Local service ports can change. Preview always binds their actual values.
export async function registration(base, policy, bootstrap, root) {
  const initial = structuredClone(policy)
  const services = {}
  const ports = {}
  for (const name of ['registry', 'worker', 'hub']) {
    const { port, ...config } = await document(resolve(base, name + '.json'))
    ensure(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid service port')
    services[name] = digest(config)
    ports[name] = port
  }
  function bind(name, address) {
    if (!ports[name]) ports[name] = Number(address.port)
    ensure(ports[name] === Number(address.port), 'Wrong ' + name + ' service port')
  }
  for (const [name, source] of Object.entries(initial.sources)) {
    const address = new URL(source.location)
    ensure(
      address.origin + '/' + name === source.location &&
        address.hostname === '127.0.0.1' &&
        address.protocol === 'http:' &&
        address.port,
      'Expected a local registry',
    )
    bind('registry', address)
    source.location = name
    source.snapshot = bootstrap.sources[name].snapshot
  }
  for (const grant of Object.values(initial.providers)) {
    const address = new URL(grant.endpoint)
    ensure(
      address.origin + '/v1/execute' === grant.endpoint &&
        address.hostname === '127.0.0.1' &&
        address.protocol === 'http:' &&
        address.port,
      'Expected a local worker',
    )
    bind('worker', address)
    grant.endpoint = '/v1/execute'
  }
  ensure(ports.worker !== ports.registry, 'Use separate worker and registry ports')
  return {
    services,
    signer: bootstrap.sources.local.fingerprint,
    company: digest(root),
    bootstrap: digest(bootstrap),
    hub: digest(initial),
    worker: digest(await document(resolve(base, 'worker/policy.json'))),
  }
}
