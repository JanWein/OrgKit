import { createReadStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { bounded } from './http.js'
import { digest, ensure, parse, pretty, read, sha } from './io.js'
import { publicFingerprint } from './publisher.js'
import { validatePolicy } from './schema.js'

const hex = z.string().regex(/^[a-f0-9]{64}$/)
export const requestSchema = z.strictObject({
  namespace: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  fingerprint: hex,
  revoked: z.array(hex).min(1).max(512),
})

export async function readRevocation(policy, file) {
  const base = dirname(resolve(policy))
  const bytes = await bounded(createReadStream(file))
  const parsed = requestSchema.safeParse(parse(bytes, 'Revocation request'))
  // No valid field name or value contains a colon. Reject duplicate members
  // even when a JSON parser would silently keep only the last occurrence.
  ensure(
    parsed.success && bytes.toString('utf8').split(':', 5).length === 4,
    'Invalid revocation request',
  )
  const { namespace, revoked } = parsed.data
  ensure(new Set(revoked).size === revoked.length, 'Duplicate revocation digest')
  const current = validatePolicy(await read(policy))
  ensure(Object.hasOwn(current.sources, namespace), 'Unknown publisher namespace')
  const source = current.sources[namespace]
  // A retired key file can already be unavailable during an incident.
  const key = await bounded(createReadStream(resolve(base, source.publicKey)), 4096)
  const signer = publicFingerprint(key)
  ensure(
    !source.fingerprint || source.fingerprint === signer,
    'Publisher key differs from approved fingerprint',
  )
  ensure(parsed.data.fingerprint === signer, 'Current publisher fingerprint required')
  return { namespace, signer, current, source, revoked, bytes }
}

// Inspect local policy records only. A revocation must still be possible when the
// registry is offline or the installed code can no longer be trusted to run.
export function impact(current, namespace, denied) {
  const source = current.sources[namespace]
  const added = new Set(denied)
  const affectedReferences = Object.entries(source.snapshot || {})
    .filter(([, hash]) => added.has(hash))
    .map(([ref, sha256]) => ({ ref, sha256 }))
  const affectedGrants = []
  for (const [provider, grant] of Object.entries(current.providers)) {
    const adapter = grant.origin?.namespace === namespace && added.has(grant.origin.release)
    const packages = grant.packages.filter((name) => name.startsWith(namespace + '/'))
    const components = grant.releases
      ? grant.releases.filter((hash) => packages.length && added.has(hash))
      : affectedReferences
          .filter(({ ref }) => packages.includes(ref.split('@')[0]))
          .map(({ sha256 }) => sha256)
    if (adapter || components.length)
      affectedGrants.push({ provider, ...(adapter && { adapter: grant.origin.release }), components })
  }
  return { affectedReferences, affectedGrants }
}

export async function revoke(policy, file, destination, approval) {
  ensure(policy && file && destination, 'Use revoke <file.json> <new-policy> --policy <old-policy>')
  const output = resolve(destination)
  ensure(dirname(output) === dirname(resolve(policy)), 'Keep new policy beside original')
  ensure(output !== resolve(policy) && output !== resolve(file), 'Choose a new policy file')
  const { namespace, signer, current, source, revoked, bytes } = await readRevocation(policy, file)
  const existing = new Set(source.revoked)
  const additions = revoked.filter((hash) => !existing.has(hash))
  ensure(additions.length, 'No additional revocations')
  const totalRevoked = existing.size + additions.length
  ensure(totalRevoked <= 512, 'Too many revoked releases for this namespace')
  const previousPolicy = digest(current)
  source.revoked = [...existing, ...additions]
  const summary = {
    operation: 'revoke',
    namespace,
    fingerprint: signer,
    previousPolicy,
    nextPolicy: digest(validatePolicy(current)),
    input: sha(bytes),
    destination: output,
    additions,
    alreadyRevoked: revoked.filter((hash) => existing.has(hash)),
    totalRevoked,
    ...impact(current, namespace, additions),
    providerGrantsAdded: 0,
  }
  const review = digest(summary)
  if (approval === undefined) return { ...summary, review }
  ensure(approval === review, 'Revocation review changed')
  await writeFile(output, pretty(current), { flag: 'wx', mode: 0o600 })
  return { ...summary, review, written: true }
}
