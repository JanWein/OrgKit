// SPDX-License-Identifier: MIT
import { createPublicKey } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { designBlueprint } from '../../core/closure.js'
import { bounded } from '../../core/http.js'
import { ensure, MAX_BYTES, pretty, sha, write } from '../../core/io.js'
import { pinRelease } from '../../core/pins.js'
import { keygen, openCatalog, publicFingerprint, publish, resolver } from '../../core/registry.js'
import { packBlueprint, unpackBlueprint } from '../../core/transfer.js'
import { designs } from './portfolio-design.mjs'

const rootRef = 'forge/live-portfolio@1.0.0'
const ref = (m) => m.name + '@' + m.version
const create = (path, data) => writeFile(path, data, { mode: 0o600, flag: 'wx' })
const hex = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const local = (file) =>
  typeof file === 'string' &&
  isAbsolute(file) &&
  !/^[\\/]{2}/.test(file) &&
  (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(file))

async function incoming(path, limit) {
  const info = await lstat(path).catch(() => null)
  ensure(info?.isFile() && info.size <= limit, 'Expected a regular portfolio file within the size limit')
  return bounded(createReadStream(path), limit)
}

async function receive(transfer, publicKey, archive) {
  ensure(
    transfer &&
      local(transfer.archive) &&
      local(transfer.publicKey) &&
      hex(transfer.sha256) &&
      hex(transfer.publisher),
    'Supply a local portfolio archive, public key, expected digest and publisher fingerprint',
  )
  const key = await incoming(transfer.publicKey, 4096)
  ensure(publicFingerprint(key) === transfer.publisher, 'Wrong portfolio publisher')
  const bytes = await incoming(transfer.archive, 32 * MAX_BYTES)
  ensure(sha(bytes) === transfer.sha256, 'Portfolio archive digest mismatch')
  await create(publicKey, createPublicKey(key).export({ type: 'spki', format: 'pem' }))
  await create(archive, bytes)
}

function prepare(catalog, draft) {
  if (draft.name !== 'forge/live-desk') return designBlueprint(catalog, { root: draft }).manifest
  // The desk needs a parent revision port, so it cannot be a standalone root.
  // Pin its two components and their capabilities. The enclosing project design
  // verifies the complete graph, including the parent binding and every pin.
  const { select, selections } = resolver(catalog)
  for (const offer of Object.values(draft.provides)) select(offer)
  for (const node of Object.values(draft.nodes)) select(node.use)
  return pinRelease(catalog, draft, selections).manifest
}

// Rebuild each signed blueprint from the local design and the releases already
// checked below it. Compare objects independently of team order, and require
// the original signed bytes to have exactly one pretty-printed representation.
function verify(catalog, drafts, publisher) {
  const packages = new Map()
  for (const draft of drafts) {
    const record = catalog.packages.get(ref(draft))
    const expected = draft.kind === 'Blueprint' ? prepare({ ...catalog, packages }, draft) : draft
    ensure(
      record?.signer === publisher &&
        sha(pretty(record.manifest)) === record.sha256 &&
        isDeepStrictEqual(record.manifest, expected),
      'Unexpected portfolio release or team configuration: ' + ref(draft),
    )
    packages.set(ref(draft), record)
  }
  return packages.get(rootRef).manifest
}

export async function portfolioRelease(directory, teams, transfer) {
  ensure(local(directory), 'Use an absolute local portfolio directory')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  ensure(!(await readdir(directory)).length, 'Use an empty portfolio directory')
  const drafts = designs(teams)
  const archive = join(directory, 'blueprint.json')
  const policy = join(directory, 'policy.json')
  const publicKey = join(directory, 'forge.pub')
  const location = join(directory, 'registries', 'forge')
  const issuing = transfer === undefined
  const keys = issuing ? await keygen(join(directory, 'forge')) : undefined
  if (!issuing) await receive(transfer, publicKey, archive)
  const publisher = issuing ? publicFingerprint(await readFile(publicKey)) : transfer.publisher
  const forge = { location, publicKey, fingerprint: publisher }
  const save = () => write(policy, { sources: { forge }, providers: {} })
  await save()
  let review
  if (issuing) {
    for (const draft of drafts) {
      const manifest = draft.kind === 'Blueprint' ? prepare(await openCatalog(policy), draft) : draft
      await publish(manifest, location, keys.privateKey)
    }
    review = await packBlueprint(policy, rootRef, archive)
  } else {
    review = await unpackBlueprint(policy, archive, dirname(location), transfer.sha256)
  }
  ensure(
    review.root === rootRef &&
      !review.adapters.length &&
      !review.providerGrantsAdded &&
      review.releases.length === 11 &&
      review.releases.every((r) => r.signer === publisher),
    'Expected the signed eleven-release portfolio without executable adapters',
  )
  if (issuing) {
    await packBlueprint(policy, rootRef, archive, [], review.review)
  } else {
    // The core writes a fresh inert registry. Keep only the verified releases,
    // using the same private registry layout as a locally issued portfolio.
    const folder = dirname(location)
    const { output } = await unpackBlueprint(policy, archive, folder, transfer.sha256, review.review)
    await rename(join(folder, 'registry-forge'), location)
    await unlink(output)
    await unlink(join(folder, 'key-forge.pub'))
  }
  ensure(sha(await readFile(archive)) === review.sha256, 'Portfolio archive changed')
  forge.snapshot = Object.fromEntries(review.releases.map((r) => [r.ref, r.sha256]))
  await save()
  const catalog = await openCatalog(policy)
  const root = verify(catalog, drafts, publisher)
  return { source: catalog.policy.sources.forge, archive, sha256: review.sha256, publisher, root }
}
