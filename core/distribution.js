import { createPublicKey } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname, extname } from 'node:path'
import { ensure, MAX_BYTES, optional, read, sha } from './io.js'
import { bearer, jsonBody, listen, matches, secret } from './http.js'
import { acceptRelease, openCatalog, publish } from './registry.js'
import { registrySchema } from './config.js'

export async function registry(file) {
  const config = registrySchema.parse(await read(file))
  const base = dirname(resolve(file))
  const namespaces = new Map()
  ensure(config.apiVersion === 'orgkit/registry-v1', 'Expected registry-v1 configuration')
  for (const [ns, source] of Object.entries(config.namespaces)) {
    ensure(/^[a-z][a-z0-9-]{0,47}$/.test(ns), 'Invalid namespace')
    const key = createPublicKey(await readFile(resolve(base, source.publicKey)))
    ensure(key.asymmetricKeyType === 'ed25519', 'Ed25519 public key required')
    const reader = source.readTokenEnv ? secret(source.readTokenEnv) : null
    const writer = source.writeTokenEnv ? secret(source.writeTokenEnv) : null
    ensure(
      source.public === true ? !reader : !!reader,
      'Specify public: true or a readTokenEnv for ' + ns,
    )
    ensure(!reader || reader !== writer, 'Use different read and write credentials')
    const previous = await Promise.all(
      (source.previousKeys || []).map(async (file) =>
        createPublicKey(await readFile(resolve(base, file))),
      ),
    )
    ensure(
      previous.every((k) => k.asymmetricKeyType === 'ed25519'),
      'Ed25519 public keys required',
    )
    namespaces.set(ns, { key, previous, reader, writer, dir: resolve(base, config.storage, ns) })
  }
  return listen({ ...config, base }, async (req, res, send) => {
    const path = /^\/([a-z][a-z0-9-]{0,47})\/(index\.json|[a-f0-9]{64}\.json|releases)$/.exec(req.url)
    const source = path && namespaces.get(path[1])
    if (!source) return send(404, { error: 'Unknown registry path' })
    const { dir, key, reader, writer } = source
    if (req.method === 'POST') {
      if (path[2] !== 'releases' || !matches(bearer(req), writer))
        return send(403, { error: 'Publish denied' })
      const { manifest, entry } = await jsonBody(req, MAX_BYTES + 4096)
      const release = await acceptRelease(manifest, entry, dir, path[1], key, source.previous)
      return send(201, release)
    }
    if (reader && !matches(bearer(req), reader)) return send(401, { error: 'Read denied' })
    const index = await optional(resolve(dir, 'index.json'), { apiVersion: 'orgkit/v1', packages: [] })
    if (path[2] === 'index.json') return send(200, index)
    if (!index.packages.some((p) => p.sha256 + '.json' === path[2]))
      return send(404, { error: 'Unknown blob' })
    send(200, await readFile(resolve(dir, path[2])))
  })
}

export async function publishAdapter(name, version, file, directory, key, tokenEnv) {
  const runner = new Map([
    ['.mjs', 'node'],
    ['.py', 'python'],
    ['.wasm', 'wasm'],
  ]).get(extname(file))
  ensure(runner, 'Adapter file must be .mjs, .py or .wasm')
  const bytes = await readFile(file)
  return publish(
    {
      apiVersion: 'orgkit/v1',
      kind: 'Adapter',
      name,
      version,
      title: name.split('/')[1],
      runner,
      sha256: sha(bytes),
      content: bytes.toString('base64'),
    },
    directory,
    key,
    tokenEnv,
  )
}

// Installation is deliberately separate from authorizing an adapter in policy.
export async function fetchAdapter(policy, ref, file) {
  const record = (await openCatalog(policy)).packages.get(ref)
  const m = record?.manifest
  ensure(m?.kind === 'Adapter', 'Specify an exact Adapter release')
  ensure(!m.metadata?.bundle, 'Use install for a complete adapter bundle')
  ensure(
    extname(file) === { node: '.mjs', python: '.py', wasm: '.wasm' }[m.runner],
    'Destination extension must match the runner',
  )
  await writeFile(file, Buffer.from(m.content, 'base64'), { flag: 'wx', mode: 0o600 })
  return { file: resolve(file), runner: m.runner, sha256: m.sha256, release: record.sha256 }
}
