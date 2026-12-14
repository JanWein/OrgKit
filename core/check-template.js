const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// Check each signed export in both directions. A contract-wide suite is
// shared by all implementations. Output-specific approvals may come from
// different blueprints, but must describe the same suite for that contract.
export function validSuiteBindings(outputs) {
  const targeted = new Set(
    outputs.filter((row) => row.suiteSource?.target !== undefined).map((row) => row.contract),
  )
  const contracts = new Map()
  const identities = new Map()
  const exports = new Map()
  function agrees(map, key, ...values) {
    const known = map.get(key)
    if (!known) map.set(key, values)
    return !known || known.every((value, i) => value === values[i])
  }
  for (const { component, port, contract, status, suite, suiteSource: source } of outputs) {
    const byOutput = targeted.has(contract)
    if (source === undefined) {
      if (byOutput) {
        if (status !== 'missing-suite' && status !== 'invalid-suite') return false
      } else if (!agrees(contracts, contract, undefined)) return false
      continue
    }
    if (!source || status !== 'pending' || !digest(suite)) return false
    const { harness, target, sha256, signer } = source
    if (typeof harness !== 'string' || typeof source.port !== 'string') return false
    if (!digest(sha256) || !digest(signer) || !agrees(identities, harness, sha256, signer)) return false
    const key = harness + '#' + source.port
    if (!agrees(exports, key, contract, suite, target)) return false
    if (byOutput) {
      if (target !== component + '#' + port || !agrees(contracts, contract, suite)) return false
    } else if (!agrees(contracts, contract, key)) return false
  }
  return true
}

// Shared by the CLI and Studio. A template is deliberately invalid until
// the recipient supplies local files, a reviewer pin and a reviewed digest.
export function checkTemplate(report) {
  if (
    report?.scope !== 'evidence-checklist' ||
    !report.expected ||
    report.expected !== report.outputs.length ||
    report.untestable.length ||
    report.outputs.some((row) => !row.suite || row.status !== 'pending') ||
    !validSuiteBindings(report.outputs)
  )
    throw Error('A template needs a usable behavior suite for every output and no submitted checks')
  const checks = report.outputs.map((row) =>
    checkEntry(
      row.suiteSource?.port ?? (row.exports.length === 1 ? row.exports[0] : row.port),
      row.fixtures,
    ),
  )
  return { apiVersion: 'orgkit/install-checks-v1', checks }
}

// Compare the raw verified identities before projecting any public summary.
export function matchesSuiteSource(source, candidate, port) {
  return (
    source === undefined ||
    Boolean(
      source &&
      candidate?.pinned === true &&
      source.harness === candidate.ref &&
      source.port === port &&
      source.sha256 === candidate.sha256 &&
      source.signer === candidate.signer,
    )
  )
}

// An unrelated output with an embedded suite cannot claim an export that
// the operator selected for another implementation.
export function matchesSuiteExport(outputs, row, candidate, port) {
  if (row.suiteSource) return matchesSuiteSource(row.suiteSource, candidate, port)
  return !outputs.some(
    ({ suiteSource }) => suiteSource?.harness === candidate.ref && suiteSource.port === port,
  )
}

export function checkEntry(port, fixtures) {
  return {
    harness: '',
    port,
    ...(fixtures.length ? { fixtures: '' } : {}),
    evidence: '',
    publicKey: '',
    reviewer: '',
    review: '',
  }
}
