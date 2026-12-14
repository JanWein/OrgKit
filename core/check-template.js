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
    checkEntry(row.exports.length === 1 ? row.exports[0] : row.port, row.fixtures),
  )
  return { apiVersion: 'orgkit/install-checks-v1', checks }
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
