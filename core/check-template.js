// Shared by the CLI and Studio. A template is deliberately invalid until
// the recipient supplies local files, a reviewer pin and a reviewed digest.
export function checkTemplate(report) {
  if (
    report?.scope !== 'evidence-checklist' ||
    !report.expected ||
    report.expected !== report.outputs.length ||
    report.untestable.length ||
    report.outputs.some((row) => !row.suite || row.status !== 'pending')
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
