import { createPublicKey } from 'node:crypto'
import { dirname, isAbsolute, resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { checkMirror, inspectProfile, readListing, savePublisherKey, snapshot } from './ecosystem.js'
import { digest, ensure, pretty, read } from './io.js'
import { fingerprint, localMirror, publicFingerprint, publisherKeys, reviewSource } from './registry.js'
import { validatePolicy } from './schema.js'

// This is an operator decision. A new signed listing cannot grant its own key
// authority, redirect read credentials or replace a provider permission.
export async function rotatePublisher(
  policy,
  file,
  pin,
  destination,
  { until, mirror = false, review } = {},
) {
  const base = dirname(resolve(policy))
  ensure(
    dirname(resolve(destination)) === base && resolve(policy) !== resolve(destination),
    'Use a new policy beside the original',
  )
  const item = await readListing(file)
  ensure(
    typeof item.publicKey === 'string' && publicFingerprint(item.publicKey) === pin,
    'Confirm the replacement fingerprint independently',
  )
  const listing = inspectProfile(item)
  const { namespace, location, expires } = listing
  const next = snapshot(listing)
  const current = validatePolicy(await read(policy))
  const previousPolicy = digest(current)
  const source = current.sources[namespace]
  ensure(source?.snapshot, 'Rotation requires a reviewed snapshot')
  const local = dirname(resolve(file))
  if (mirror) {
    ensure(
      isAbsolute(source.location) && !source.tokenEnv && local !== source.location,
      'Use a new local mirror beside its listing',
    )
    ensure(until === undefined, 'Mirrors require a complete switch')
  } else ensure(source.location === location, 'Keep the approved registry location')

  const { transition: prior, ...active } = source
  const [old, ...legacy] = await publisherKeys(base, active)
  const before = fingerprint(old)
  const closing = before === pin
  ensure(!closing || (prior && until === undefined), 'A different replacement key is required')
  ensure(prior?.fingerprint !== pin, 'Cannot restore the outgoing key during rotation')
  ensure(!legacy.some((key) => fingerprint(key) === pin), 'Cannot promote a previous key')
  const retired = []
  const additions = []
  const eligible = {}
  for (const [ref, hash] of Object.entries(source.snapshot)) {
    if (!Object.hasOwn(next, ref)) {
      ensure(
        until === undefined && (prior?.releases[ref] === hash || source.revoked?.includes(hash)),
        'Missing reviewed release ' + ref,
      )
      retired.push(ref)
      continue
    }
    ensure(next[ref] === hash, 'Changed reviewed release ' + ref)
    eligible[ref] = hash
  }
  for (const [ref, hash] of Object.entries(next)) {
    ensure(!source.revoked?.includes(hash), 'Revoked release in replacement listing ' + ref)
    if (!Object.hasOwn(source.snapshot, ref)) additions.push(ref)
  }

  const outgoing = source.publicKey
  const previousLocation = source.location
  const previousExpiry = source.expires
  const currentKey = createPublicKey(item.publicKey)
  const publicKey = closing ? outgoing : namespace + '-' + pin.slice(0, 12) + '.pub'
  delete source.previousKeys
  delete source.transition
  Object.assign(source, { publicKey, fingerprint: pin, snapshot: next, expires })
  if (mirror) source.location = local
  if (until !== undefined) {
    ensure(!prior && !legacy.length, 'Finish the previous transition first')
    const end = Date.parse(until)
    ensure(
      end > Date.now() &&
        end <= Date.parse(expires) &&
        (!previousExpiry || end <= Date.parse(previousExpiry)),
      'Transition deadline must be in the future within both trust periods',
    )
    source.transition = { publicKey: outgoing, fingerprint: before, until, releases: eligible }
  }
  validatePolicy(current)
  const catalog = mirror
    ? await localMirror(local, namespace, source, currentKey)
    : await reviewSource(base, namespace, source, currentKey, old)
  checkMirror(catalog, listing, source.transition)
  if (source.transition) ensure(Date.parse(until) > Date.now(), 'Transition deadline has passed')

  const releases = [...catalog.packages].map(([ref, record]) => ({
    ref,
    sha256: record.sha256,
    signer: record.signer,
  }))
  const grants = []
  for (const [provider, grant] of Object.entries(current.providers)) {
    if (grant.origin?.namespace !== namespace) continue
    const { release, signer } = grant.origin
    const accepted = signer === pin && Object.values(next).includes(release)
    const temporary = source.transition && signer === before && Object.values(eligible).includes(release)
    grants.push({
      provider,
      release,
      signer,
      status: accepted ? 'current' : temporary ? 'temporary' : 'reinstall',
    })
  }
  const summary = {
    namespace,
    previousPolicy,
    previousFingerprint: before,
    fingerprint: pin,
    previousKeys: legacy.map(fingerprint),
    outgoingTransition: prior?.fingerprint,
    mode: closing ? 'retire' : until === undefined ? 'replace' : 'transition',
    previousLocation,
    location: source.location,
    advertisedLocation: location,
    previousExpiry,
    expires,
    until,
    listing: digest(listing),
    releases,
    additions,
    retired,
    grants,
    destination: resolve(destination),
    nextPolicy: digest(current),
    providerGrantsAdded: 0,
  }
  const expected = digest(summary)
  if (review === undefined) return { ...summary, review: expected }
  ensure(review === expected, 'Publisher rotation review changed')
  if (!closing) await savePublisherKey(destination, publicKey, currentKey)
  await writeFile(destination, pretty(current), { flag: 'wx', mode: 0o600 })
  return { ...summary, review: expected, written: true }
}
