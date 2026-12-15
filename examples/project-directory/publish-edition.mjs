// SPDX-License-Identifier: MIT
// Controlled publishers for the late-update exercise. Each invocation signs
// one edition. The consumer only needs the public directory and its digest.
import { createPublicKey } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ensure, read, regularBytes, sha } from '../../core/io.js'
import { checkReview } from '../../core/pins.js'
import { fingerprint, keygen, publicFingerprint, publish, transferCatalog } from '../../core/registry.js'
import { materialize } from '../../core/transfer.js'
import { receive } from './activate.mjs'
import { editionDraft, editionLeaves } from './editions.mjs'

const stages = [0, 1, 2]
const refs = ({ sources }) => Object.values(sources).flatMap((s) => Object.keys(s.snapshot))

async function fresh(path) {
  const dir = resolve(path)
  const existing = await lstat(dir).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  ensure(!existing, 'Choose a new directory')
  return resolve(await realpath(dirname(dir)), basename(dir))
}

function outside(parent, child) {
  const path = relative(parent, child)
  return path === '..' || path.startsWith('..' + sep) || isAbsolute(path)
}

async function prepare(directory, keys, previous) {
  // Rebuild only from verified release proofs, never copy a publisher tree.
  const doc = previous
    ? await read(await materialize(previous, directory))
    : { sources: {}, providers: {} }
  if (!previous) {
    await mkdir(keys, { mode: 0o700 })
    await mkdir(directory, { mode: 0o700 })
  }
  for (const name of ['forge', 'departments', 'organisations']) {
    const prefix = resolve(keys, name)
    if (!previous) await keygen(prefix)
    const bytes = await regularBytes(prefix + '.key', 4096, 'Expected one private signing key')
    const key = createPublicKey(bytes)
    const pin = fingerprint(key)
    ensure(
      publicFingerprint(await regularBytes(prefix + '.pub', 4096, 'Expected one public key')) === pin &&
        (!previous || doc.sources[name].fingerprint === pin),
      'Signing key differs from the approved publisher ' + name,
    )
    if (!previous) {
      const publicKey = name + '.pub'
      await writeFile(resolve(directory, publicKey), key.export({ type: 'spki', format: 'pem' }))
      doc.sources[name] = { location: name, publicKey, fingerprint: pin, snapshot: {} }
    }
  }
  return doc
}

export async function publishEdition(target, keys, stage, previousPolicy) {
  ensure(
    stages.includes(stage) &&
      (stage === 0 ? previousPolicy === undefined : typeof previousPolicy?.policy === 'string'),
    'Choose edition 0 without a predecessor or 1 or 2 with the previous approved policy',
  )
  const output = await fresh(target)
  const signing = stage ? await realpath(keys) : await fresh(keys)
  const root = await realpath(resolve(import.meta.dirname, '../..'))
  ensure(outside(root, signing), 'Keep signing keys outside the OrgKit directory')
  const paths = [output, signing]
  if (stage) paths.push(await realpath(dirname(resolve(previousPolicy.policy))))
  for (const [i, path] of paths.entries())
    for (const other of paths.slice(i + 1))
      ensure(outside(path, other) && outside(other, path), 'Keep keys and publications separate')

  const previous = stage
    ? await receive(previousPolicy, stages.slice(0, stage), { strict: true })
    : undefined
  const scratch = await mkdtemp(resolve(tmpdir(), 'orgkit-publish-edition-'))
  try {
    const directory = resolve(scratch, 'catalog')
    const doc = await prepare(directory, signing, previous)
    const verify = () => transferCatalog(directory, doc, refs(doc))
    async function release(manifest) {
      const name = manifest.name.split('/')[0]
      const source = doc.sources[name]
      const entry = await publish(
        manifest,
        resolve(directory, source.location),
        resolve(signing, name + '.key'),
      )
      source.snapshot[entry.name + '@' + entry.version] = entry.sha256
    }
    if (!previous) for (const item of await editionLeaves()) await release(item)
    for (const layer of ['desk', 'project', 'departments', 'organisations']) {
      const { manifest, review } = await editionDraft(await verify(), stage, layer)
      checkReview(manifest, review)
      await release(manifest)
    }
    const policy = await materialize(await verify(), output)
    return { policy, sha256: sha(await readFile(policy)) }
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [target, keys, stage, policy, sha256, ...rest] = process.argv.slice(2)
  ensure(
    target &&
      keys &&
      /^[012]$/.test(stage) &&
      !rest.length &&
      (stage === '0' ? policy === undefined : policy && /^[a-f0-9]{64}$/.test(sha256)),
    'Usage: node examples/project-directory/publish-edition.mjs NEW_DIR KEY_DIR STAGE [PREVIOUS_POLICY APPROVED_SHA256]',
  )
  const previous = policy === undefined ? undefined : { policy, sha256 }
  console.log(JSON.stringify(await publishEdition(target, keys, Number(stage), previous)))
}
