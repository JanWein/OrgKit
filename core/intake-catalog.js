import { createPublicKey } from 'node:crypto'
import semver from 'semver'
import { checkMirror } from './ecosystem.js'
import { intakeReader } from './registry.js'
import { ensure, MAX_BYTES } from './io.js'

const refOf = (item) => item.name + '@' + item.version
const stable = /^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}$/
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// Each selected namespace has one signed snapshot and one operator-approved
// location. An advertised URL is never the source of a registry request.
export function intakeCatalog({ base, sources }, snapshots, issue) {
  const listings = new Map()
  for (const candidate of snapshots.values()) {
    const { namespace, apiVersion } = candidate.publisher
    if (apiVersion !== 'orgkit/listing-v1') continue
    if (!listings.has(namespace)) listings.set(namespace, [])
    listings.get(namespace).push(candidate)
  }
  const catalog = {
    packages: new Map(),
    proofs: new Map(),
    publishers: new Map(),
    policy: { sources: {}, providers: {} },
  }
  const choices = new Map()
  const decisions = []
  function choose(namespace) {
    const all = (listings.get(namespace) || []).sort((a, b) => compare(a.listing, b.listing))
    const candidates = all.map(({ listing, publisher, indexes }) => ({
      listing,
      fingerprint: publisher.fingerprint,
      indexes: [...indexes].sort(),
    }))
    const hashes = new Map()
    let conflictingDigests = false
    for (const { packages } of all)
      for (const item of packages) {
        const ref = refOf(item)
        if (hashes.has(ref) && hashes.get(ref) !== item.sha256) conflictingDigests = true
        hashes.set(ref, item.sha256)
      }
    const decision = {
      namespace,
      candidates,
      conflictingDigests,
      conflictingKeys: new Set(candidates.map((c) => c.fingerprint)).size > 1,
    }
    decisions.push(decision)
    if (!Object.hasOwn(sources, namespace)) return { error: 'publisher-unapproved' }
    const configured = sources[namespace]
    const { listing, ...source } = configured
    decision.fingerprint = source.fingerprint
    if (source.expires && !(Date.parse(source.expires) > Date.now()))
      return { error: 'publisher-expired' }
    if (!all.length) return { error: 'listing-missing' }
    const trusted = all.filter((s) => s.publisher.fingerprint === source.fingerprint)
    if (!trusted.length) return { error: 'publisher-key-mismatch' }
    const remote = /^https?:\/\//i.test(source.location)
    const eligible = trusted.filter(
      (s) =>
        (!remote || s.publisher.location === source.location) && (!listing || s.listing === listing),
    )
    if (!eligible.length) return { error: 'listing-mismatch' }
    if (eligible.length !== 1) return { error: 'listing-ambiguous' }
    const selected = eligible[0]
    const key = createPublicKey(selected.envelope.publicKey)
    decision.listing = selected.listing
    decision.expires = new Date(
      Math.min(
        Date.parse(selected.publisher.expires),
        source.expires ? Date.parse(source.expires) : Infinity,
      ),
    ).toISOString()
    source.expires = decision.expires
    catalog.publishers.set(namespace, key)
    catalog.policy.sources[namespace] = source
    return { selected, key, source }
  }

  const read = intakeReader(base)
  const attempted = new Set()
  const deadline = Date.now() + 120000
  let bytes = 0
  async function load(request, pin, kinds, parent) {
    const [name, range] = request.split('@')
    const namespace = name.split('/')[0]
    const refuse = (code, ref = request) => {
      issue(code, { namespace, ref, ...(parent && { parent }) })
      return undefined
    }
    if (!choices.has(namespace)) choices.set(namespace, choose(namespace))
    const { error, selected, key, source } = choices.get(namespace)
    if (error) return refuse(error)
    if (pin && pin.signer !== source.fingerprint) return refuse('pin-mismatch')
    const matches = selected.packages.filter(
      (item) =>
        item.name === name &&
        stable.test(item.version) &&
        semver.satisfies(item.version, range) &&
        (!pin || item.version === pin.version),
    )
    if (!matches.length) return refuse('release-missing')
    const permitted = source.snapshot
      ? matches.filter((item) => source.snapshot[refOf(item)] === item.sha256)
      : matches
    if (!permitted.length) return refuse('outside-snapshot')
    const offer = permitted.sort((a, b) => semver.rcompare(a.version, b.version))[0]
    const ref = refOf(offer)
    if (pin && offer.sha256 !== pin.sha256) return refuse('pin-mismatch', ref)
    // A withdrawn or broken newest match never silently selects an older one.
    if (source.revoked?.includes(offer.sha256)) return refuse('release-revoked', ref)
    if (!kinds.includes(offer.kind)) return refuse('wrong-kind', ref)
    if (!attempted.has(ref)) {
      ensure(attempted.size < 512 && Date.now() < deadline, 'Intake exceeds 512 releases or two minutes')
      attempted.add(ref)
      let verified
      try {
        verified = await read(namespace, source, key, ref, offer.sha256)
        // Check the signed title, ports, kind and description against the
        // manifest, just as a full mirror would, without loading its siblings.
        checkMirror(
          { packages: new Map([[ref, verified.record]]) },
          { ...selected.publisher, packages: [offer] },
        )
      } catch {
        return refuse('release-unverified', ref)
      }
      bytes += Buffer.byteLength(verified.proof.bytes, 'base64')
      ensure(bytes <= 32 * MAX_BYTES, 'Selected releases exceed 32 MiB')
      catalog.packages.set(ref, verified.record)
      catalog.proofs.set(ref, verified.proof)
    }
    return catalog.packages.get(ref)?.manifest
  }
  return { catalog, load, decisions }
}
