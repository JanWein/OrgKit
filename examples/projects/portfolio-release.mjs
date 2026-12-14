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
import {
  acceptRelease,
  keygen,
  openCatalog,
  publicFingerprint,
  publish,
  resolver,
} from '../../core/registry.js'
import { packBlueprint, unpackBlueprint } from '../../core/transfer.js'
import { designs } from './portfolio-design.mjs'
import { initialTeams } from './portfolio-config.mjs'

const rootRef = 'forge/live-portfolio@1.0.0'
const firstRef = 'forge/live-portfolio@0.9.0'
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

// The first transfer has its own reviewed digest. Its ten dependencies must
// already be present in the full transfer, under exactly the same signer.
async function receiveInitial(transfer, policy, archive, full) {
  const { initialArchive, initialSha256, publisher } = transfer
  ensure(local(initialArchive) && hex(initialSha256), 'Supply the initial archive and its digest')
  const bytes = await incoming(initialArchive, 32 * MAX_BYTES)
  ensure(sha(bytes) === initialSha256, 'Initial portfolio archive digest mismatch')
  await create(archive, bytes)
  // Use the ordinary offline importer in preview mode. No new registry or
  // provider grants are needed. Reuse the full registry after this check.
  const preview = await unpackBlueprint(policy, archive, dirname(archive), initialSha256)
  const shared = new Map(full.releases.filter((r) => r.ref !== rootRef).map((r) => [r.ref, r.sha256]))
  ensure(
    preview.root === firstRef &&
      !preview.adapters.length &&
      !preview.providerGrantsAdded &&
      preview.releases.length === 11 &&
      preview.releases.every(
        (r) => r.signer === publisher && (r.ref === firstRef || shared.get(r.ref) === r.sha256),
      ),
    'Expected the initial portfolio with the same ten signed dependencies',
  )
  // Parse the same pinned bytes. acceptRelease will also check the signature
  // against the exact manifest reconstructed from the recipient's team list.
  return JSON.parse(bytes.toString('utf8')).records.find(({ entry }) => ref(entry) === firstRef).entry
}

export async function portfolioRelease(directory, teams, transfer, initial) {
  ensure(local(directory), 'Use an absolute local portfolio directory')
  const subset = initial === undefined ? undefined : initialTeams(teams, initial)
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
  const initialArchive = join(directory, 'initial.json')
  const entry =
    subset && !issuing ? await receiveInitial(transfer, policy, initialArchive, review) : undefined
  forge.snapshot = Object.fromEntries(review.releases.map((r) => [r.ref, r.sha256]))
  await save()
  const catalog = await openCatalog(policy)
  const root = verify(catalog, drafts, publisher)
  const release = {
    source: catalog.policy.sources.forge,
    archive,
    sha256: review.sha256,
    publisher,
    root,
  }
  if (!subset) return release

  const draft = { ...designs(subset).at(-1), version: '0.9.0' }
  const { manifest } = designBlueprint(catalog, { root: draft })
  ensure(
    isDeepStrictEqual(manifest.metadata['orgkit.dependencies'], root.metadata['orgkit.dependencies']),
    'Staged portfolio dependency pins differ',
  )
  const first = issuing
    ? await publish(manifest, location, keys.privateKey)
    : await acceptRelease(manifest, entry, location, 'forge', createPublicKey(await readFile(publicKey)))
  forge.snapshot[firstRef] = first.sha256
  await save()
  const combined = await openCatalog(policy)
  ensure(
    combined.packages.size === 12 && combined.packages.get(firstRef)?.sha256 === first.sha256,
    'Expected both portfolio versions in the reviewed registry',
  )
  const planned = await packBlueprint(policy, firstRef, initialArchive)
  if (issuing) await packBlueprint(policy, firstRef, initialArchive, [], planned.review)
  else
    ensure(
      planned.sha256 === transfer.initialSha256,
      'Initial transfer differs from the verified catalog',
    )
  const targets = {
    publisher,
    initial: [...initial],
    versions: { '0.9.0': first.sha256, '1.0.0': forge.snapshot[rootRef] },
  }
  return {
    ...release,
    source: combined.policy.sources.forge,
    first: manifest,
    targets,
    initialArchive,
    initialSha256: planned.sha256,
  }
}

export async function portfolioOutbox(directory, release) {
  const { source, archive, sha256, initialArchive, initialSha256, publisher } = release
  await mkdir(directory, { mode: 0o700 })
  const output = (file) => join(directory, file)
  const key = await readFile(source.publicKey)
  ensure(publicFingerprint(key) === publisher, 'Portfolio key changed')
  await create(output('forge.pub'), key)
  const transfer = {
    publicKey: output('forge.pub'),
    archive: output('blueprint.json'),
    publisher,
    sha256,
  }
  const copy = async (input, file, expected, receipt) => {
    const bytes = await incoming(input, 32 * MAX_BYTES)
    ensure(sha(bytes) === expected, 'Portfolio archive changed')
    await create(file, bytes)
    await create(output(receipt), expected + '\n')
  }
  await copy(archive, transfer.archive, sha256, 'SHA256.txt')
  if (initialArchive) {
    transfer.initialArchive = output('initial.json')
    transfer.initialSha256 = initialSha256
    await copy(initialArchive, transfer.initialArchive, initialSha256, 'initial-SHA256.txt')
  }
  return transfer
}
