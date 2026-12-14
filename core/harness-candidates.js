import { checkedSize } from './check-requirements.js'
import { matchesSuiteSource } from './check-template.js'
import { ensure, MAX_BYTES } from './io.js'
import { dependencies } from './pins.js'

const pageSize = 8
export const validOffset = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000

// Follow exports to physical outputs. A repeated instance or alias must
// never increase coverage. Keep the first alias in stable ASCII order.
export function harnessCandidate(catalog, checklist, ref, makeDraft) {
  const record = catalog.packages.get(ref)
  const child = record?.manifest
  ensure(
    child?.kind === 'Blueprint' &&
      child.name + '@' + child.version === ref &&
      /^[a-f0-9]{64}$/.test(record.signer) &&
      /^[a-f0-9]{64}$/.test(record.sha256),
    'Choose an exact signed Blueprint release',
  )
  const identity = { ref, signer: record.signer, sha256: record.sha256, pinned: !!dependencies(child) }
  const rows = checklist.outputs.filter((row) => row.status === 'pending' && row.caseCount)
  const contracts = new Set(Object.values(child.provides || {}))
  ensure(
    rows.some((row) => contracts.has(row.contract)),
    'No matching behavior suite',
  )
  // Use the signed release as a dependency so its digest and publisher
  // participate in subsequent behavior statements, including for v1 roots.
  const draft = makeDraft(catalog, ref, 'harness/test-' + record.sha256.slice(0, 32) + '@1.0.0')
  const { resources, workflows, outputs } = draft.graph
  ensure(!workflows.length, 'Test blueprints must be workflow-free')
  const leaves = new Map(resources.map((resource) => [resource.id, resource]))
  const matches = new Map()
  const sources = new Map(rows.map((row) => [row.component + '#' + row.port, row.suiteSource]))
  for (const name of Object.keys(outputs).sort()) {
    const { id, port, contract } = outputs[name]
    const leaf = leaves.get(id)
    const key = leaf.package + '@' + leaf.version + '#' + port
    if (!matchesSuiteSource(sources.get(key), identity, name)) continue
    if (!matches.has(key)) matches.set(key, { name, contract, provider: leaf.provider })
  }
  const tests = []
  for (const { component, port, contract, provider, fixtures, caseCount, readActions } of rows) {
    const match = matches.get(component + '#' + port)
    if (match?.contract === contract && match.provider === provider)
      tests.push({ component, port, contract, export: match.name, fixtures, caseCount, readActions })
  }
  ensure(tests.length, 'No matching component output with a usable behavior suite')
  const candidate = {
    ...identity,
    providers: [...new Set(resources.map((resource) => resource.provider))].sort(),
    resources: resources.length,
    tests,
  }
  return { candidate, draft }
}

// Page over signed Blueprint records, including nonmatches, to bound the
// number of catalog graphs expanded in one request. Never fetch dependencies.
export function harnessPage(catalog, checklist, offset, makeDraft) {
  ensure(validOffset(offset) && checklist?.outputs, 'Invalid harness offset or unavailable checklist')
  const refs = []
  for (const [ref, record] of catalog.packages) if (record.manifest.kind === 'Blueprint') refs.push(ref)
  refs.sort()
  const candidates = []
  // Reserve space for both page metadata and the CLI header. Defer a
  // whole record to the next page rather than truncating its tests.
  let remaining = 2 * MAX_BYTES - 512
  let index = offset
  for (; index < Math.min(offset + pageSize, refs.length); index++) {
    let candidate
    try {
      candidate = harnessCandidate(catalog, checklist, refs[index], makeDraft).candidate
    } catch {
      // An unrelated or incomplete graph must not block other releases.
      // Selecting the exact ref separately diagnoses the refusal.
      continue
    }
    const size = Buffer.byteLength(JSON.stringify(candidate)) + 1
    if (size > remaining) {
      ensure(index > offset, 'Test blueprint exceeds page limit. Inspect a smaller design.')
      break
    }
    remaining -= size
    candidates.push(candidate)
  }
  return checkedSize({ offset, nextOffset: index < refs.length ? index : null, candidates })
}
