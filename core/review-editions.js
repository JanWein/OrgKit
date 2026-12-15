import { loadPolicy } from './baseline.js'
import { makeDraft } from './closure.js'
import { describeEditions } from './editions.js'
import { bounded } from './http.js'
import { checkedDocument, digest, ensure, MAX_BYTES } from './io.js'
import { inspectEdition, transferLimit } from './transfer.js'

const hex = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export async function reviewPolicy(file) {
  try {
    const policy = await loadPolicy(file, checkedDocument)
    ensure(!Object.keys(policy.providers).length, 'Provider grants')
    return digest(policy)
  } catch {
    throw Error(
      'Check the local transfer policy and revocation baseline. Use a policy with no provider grants.',
    )
  }
}

// Never echo validator errors, filesystem paths or content supplied by a publisher.
async function verify(file, archive, label) {
  ensure(hex(archive?.sha256), label + ' needs a lowercase SHA-256 digest.')
  try {
    return await inspectEdition(file, archive)
  } catch (e) {
    if (e.message === 'Transfer digest mismatch')
      throw Error(label + ' SHA-256 does not match the file.')
    throw Error(
      label + ' failed verification. Check the original file, approved keys, snapshot and revocations.',
    )
  }
}

function parentDraft({ catalog, summary }) {
  // Avoid shadowing any signed release, even if a publisher also uses "local".
  let patch = 0
  while (catalog.packages.has('local/edition@1.0.' + patch)) patch++
  try {
    const { manifest, sha256 } = makeDraft(
      catalog,
      summary.root,
      'local/edition@1.0.' + patch,
      summary.parentPorts,
    )
    return { manifest, sha256 }
  } catch {
    throw Error(
      'Cannot wrap this edition. Check the input schema, depth, dependency count and draft size.',
    )
  }
}

// Re-read both supplied archives on every request, including draft export.
// The digest only identifies this report. It cannot authorize unpack or apply.
export async function reviewEditions(
  { transferPolicy, previousTransferPolicy = transferPolicy },
  candidate,
  previous,
  draftDigest,
) {
  const next = await verify(transferPolicy, candidate, 'Candidate')
  const old =
    previous === undefined
      ? undefined
      : await verify(previousTransferPolicy, previous, 'Previous edition')
  ensure(
    !old || old.summary.part === next.summary.part,
    'Compare two complete blueprints or two blueprint parts.',
  )
  let report
  try {
    report = { apiVersion: 'orgkit/edition-review-v1', ...describeEditions(next, old) }
  } catch (e) {
    if (e.message === 'Release identity conflict between verified catalogs') throw e
    throw Error(
      'Cannot review this design. Check parameter constraints, workflow contracts and graph limits.',
    )
  }
  ensure(
    Buffer.byteLength(JSON.stringify(report)) <= 8 * MAX_BYTES,
    'Review exceeds 8 MiB. Compare smaller blueprints.',
  )
  const fingerprint = digest(report)
  if (draftDigest !== undefined)
    ensure(
      draftDigest === fingerprint,
      'Edition review changed. Review both files and operator policies again.',
    )
  const result = draftDigest === undefined ? { ...report, digest: fingerprint } : parentDraft(next)
  for (const [file, edition] of [
    [transferPolicy, next],
    [previousTransferPolicy, old],
  ]) {
    if (!edition) continue
    ensure(
      (await reviewPolicy(file)) === edition.summary.policyDigest,
      'Transfer policy changed. Review again.',
    )
    for (const ns of edition.catalog.publishers.keys()) {
      const { expires } = edition.catalog.policy.sources[ns]
      ensure(!expires || Date.parse(expires) > Date.now(), 'Publisher trust expired. Review again.')
    }
  }
  return result
}

// The length splits two raw files without re-encoding their canonical bytes.
// The browser never supplies a local path, policy document or key.
export async function editionRequest(req, options) {
  const h = req.headers
  const sha256 = h['x-orgkit-sha256']
  const split = h['x-orgkit-bytes']
  const prior = h['x-orgkit-previous-sha256']
  const draft = h['x-orgkit-draft']
  ensure(
    hex(sha256) && (prior === undefined || hex(prior)) && (draft === undefined || hex(draft)),
    'Invalid edition digest',
  )
  ensure(/^[1-9][0-9]{0,7}$/.test(split) && Number(split) <= transferLimit, 'Invalid candidate length')
  const length = Number(split)
  const limit = length + (prior ? transferLimit : 0)
  ensure(
    h['content-encoding'] === undefined &&
      (h['content-length'] === undefined || Number(h['content-length']) <= limit),
    'Invalid edition payload',
  )
  const bytes = await bounded(req, limit).catch(() => {
    throw Error('Could not read edition files within the 32 MiB limit per file.')
  })
  ensure(prior ? bytes.length > length : bytes.length === length, 'Incomplete edition payload')
  return reviewEditions(
    options,
    { bytes: bytes.subarray(0, length), sha256 },
    prior && { bytes: bytes.subarray(length), sha256: prior },
    draft,
  )
}
