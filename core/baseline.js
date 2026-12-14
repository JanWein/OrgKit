import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { bounded } from './http.js'
import { digest, ensure, exclusive, MAX_BYTES, parse, pretty, read, sha, write } from './io.js'
import { publicFingerprint } from './publisher.js'
import { impact, readRevocation, requestSchema } from './revocation.js'
import { validatePolicy } from './schema.js'

const apiVersion = 'orgkit/revocations-v1'
export const baselineSchema = z.strictObject({
  apiVersion: z.literal(apiVersion),
  publishers: z.array(requestSchema).min(1).max(100),
})

export function baselinePath(value = process.env.ORGKIT_REVOCATIONS) {
  ensure(
    value && isAbsolute(value) && (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(value)),
    'Expected absolute revocation baseline path with a drive letter on Windows',
  )
  return resolve(value)
}

// Include real parents of paths that are about to be created, so a directory
// alias cannot put the operator's only copy inside a restored storage tree.
async function physical(path) {
  const suffix = []
  for (;;) {
    try {
      return resolve(await realpath(path), ...suffix)
    } catch (e) {
      if (e.code !== 'ENOENT' || path === dirname(path)) throw e
      suffix.unshift(basename(path))
      path = dirname(path)
    }
  }
}

export async function separateBaseline(roots, startup = false) {
  if (process.env.ORGKIT_REVOCATIONS === undefined) return
  const file = baselinePath()
  const actual = await physical(file)
  for (const root of roots) {
    for (const path of [relative(resolve(root), file), relative(await physical(resolve(root)), actual)])
      ensure(
        path === '..' || path.startsWith('..' + sep) || isAbsolute(path),
        'Keep the revocation baseline outside service storage, backup and restore directories',
      )
  }
  if (startup) await load(file)
}

async function load(file, creating = false) {
  const stat = await lstat(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e
    if (!creating) throw Error('Missing revocation baseline')
  })
  if (!stat) return { publishers: [], sha256: null }
  ensure(stat.isFile() && stat.nlink === 1, 'Expected a separate regular revocation baseline file')
  const bytes = await bounded(createReadStream(file), 5 * MAX_BYTES)
  const data = parse(bytes, 'Revocation baseline')
  const result = baselineSchema.safeParse(data)
  // Re-encode to reject duplicate properties and ambiguous edits. Operator
  // files have a single representation and are replaced as a whole.
  ensure(result.success && bytes.equals(Buffer.from(pretty(result.data))), 'Invalid revocation baseline')
  const { publishers } = result.data
  const seen = new Set()
  for (const { namespace, revoked } of publishers) {
    ensure(!seen.has(namespace), 'Duplicate baseline publisher')
    seen.add(namespace)
    ensure(new Set(revoked).size === revoked.length, 'Duplicate baseline digest')
  }
  return { publishers, sha256: sha(bytes) }
}

function union(a = [], b = []) {
  const revoked = [...new Set([...a, ...b])]
  ensure(revoked.length <= 512, 'Too many revoked releases for this namespace')
  return revoked
}

// Intake has operator-pinned fingerprints before it obtains any publisher keys.
// Both the listing and the fetched release must later verify against that pin.
export async function applyIntakeBaseline(sources) {
  if (process.env.ORGKIT_REVOCATIONS === undefined) return
  const { publishers } = await load(baselinePath())
  for (const { namespace, fingerprint, revoked } of publishers) {
    const source = sources[namespace]
    if (!source) continue
    ensure(
      source.fingerprint === fingerprint,
      'Revocation baseline fingerprint mismatch for ' + namespace,
    )
    source.revoked = union(source.revoked, revoked)
  }
}

// Only the process operator selects this file. No registry, policy field,
// restored database, project input or API call can disable it or choose a path.
async function enforce(file, policy, report = false) {
  const baseline = await load(baselinePath())
  const publishers = []
  const unusedNamespaces = []
  const covered = new Set()
  for (const grant of Object.values(policy.providers)) {
    if (grant.origin) covered.add(grant.origin.namespace)
    for (const name of grant.packages) covered.add(name.split('/')[0])
  }
  for (const row of baseline.publishers) {
    const { namespace, fingerprint, revoked } = row
    const source = policy.sources[namespace]
    if (!source) {
      ensure(!covered.has(namespace), 'Missing guarded publisher ' + namespace)
      unusedNamespaces.push(namespace)
      continue
    }
    const key = await bounded(createReadStream(resolve(dirname(file), source.publicKey)), 4096)
    ensure(
      publicFingerprint(key) === fingerprint &&
        (!source.fingerprint || source.fingerprint === fingerprint),
      'Revocation baseline fingerprint mismatch for ' + namespace,
    )
    ensure(!source.previousKeys?.length, 'Retire unbounded previous publisher keys for ' + namespace)
    delete source.previousKeys
    source.fingerprint = fingerprint
    if (report) {
      const missingFromPolicy = revoked.filter((hash) => !source.revoked?.includes(hash))
      publishers.push({ ...row, missingFromPolicy, ...impact(policy, namespace, revoked) })
    }
    source.revoked = union(source.revoked, revoked)
  }
  return { sha256: baseline.sha256, publishers, unusedNamespaces }
}

export async function loadPolicy(file, readDocument = read) {
  const policy = validatePolicy(await readDocument(file))
  if (process.env.ORGKIT_REVOCATIONS !== undefined) await enforce(file, policy)
  return policy
}

export async function checkRevocations(file) {
  return enforce(file, validatePolicy(await read(file)), true)
}

// Only this explicit operator command can replace a live baseline. Preview is
// read-only. Recompute the review under the writer lock to avoid lost updates.
export async function recordRevocations(policy, notice, file, approval, previousKey) {
  const destination = baselinePath(file)
  ensure(
    destination !== resolve(policy) && destination !== resolve(notice),
    'Use a separate baseline file',
  )
  const update = async () => {
    const { namespace, signer, current, source, revoked, bytes } = await readRevocation(policy, notice)
    const baseline = await load(destination, true)
    const { publishers } = baseline
    const prior = publishers.find((item) => item.namespace === namespace)
    const change = prior && prior.fingerprint !== signer
    ensure(
      change ? previousKey === prior.fingerprint : previousKey === undefined,
      'Confirm the outgoing baseline fingerprint with --previous-key only for a key change',
    )
    const denied = union(union(prior?.revoked, source.revoked), revoked)
    const additions = denied.filter((item) => !prior?.revoked.includes(item))
    ensure(change || additions.length, 'No additional revocations')
    ensure(prior || publishers.length < 100, 'Too many baseline publishers')
    const entry = { namespace, fingerprint: signer, revoked: denied }
    const next = {
      apiVersion,
      publishers: [...publishers.filter((row) => row !== prior), entry],
    }
    const summary = {
      operation: 'record-revocations',
      namespace,
      fingerprint: signer,
      ...(change ? { previousKey } : {}),
      input: sha(bytes),
      policy: digest(current),
      previousBaseline: baseline.sha256,
      initializing: !baseline.sha256,
      requiresKeyRetirement: Boolean(source.previousKeys?.length),
      sha256: sha(pretty(next)),
      destination,
      additions,
      ...impact(current, namespace, denied),
      totalRevoked: denied.length,
      providerGrantsAdded: 0,
    }
    const review = digest(summary)
    if (approval === undefined) return { ...summary, review }
    ensure(approval === review, 'Revocation baseline review changed')
    await write(destination, next)
    return { ...summary, review, written: true }
  }
  return approval === undefined ? update() : exclusive(destination + '.lock', update)
}
