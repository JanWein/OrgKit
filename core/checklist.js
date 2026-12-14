import { isDeepStrictEqual } from 'node:util'
import { checkedSize, checkRequirements } from './check-requirements.js'
import { updateGraph } from './closure.js'
import { checkExpiry, readMappings, verifySubmittedChecks } from './install-checks.js'
import { checkedDocument, ensure, pretty, sha } from './io.js'
import { installationCatalog } from './registry.js'
import { releaseBindings } from './release-bindings.js'
import { validateManifest } from './schema.js'

const key = (row) => row.component + '#' + row.port

// Local files are operator inputs. Never accept these paths on a design API.
export async function checkContext({ root, policy, releases }) {
  const draft = validateManifest(await checkedDocument(root, 'Blueprint'))
  ensure(draft.kind === 'Blueprint', 'Expected a blueprint')
  const mapping = await readMappings(releases)
  const catalog = await installationCatalog(policy, true)
  const graph = updateGraph(catalog, draft)
  const bindings = releaseBindings(catalog, graph.selections, graph.resources, mapping, false)
  const report = checkRequirements(catalog, graph, sha(pretty(draft)), mapping, updateGraph)

  return { catalog, report, mapping, bindings }
}

export async function planChecks({ root, policy, releases, checks }) {
  const { catalog, report, mapping, bindings } = await checkContext({ root, policy, releases })
  const rows = outputRows(report)
  const verified =
    checks === undefined
      ? []
      : (await verifySubmittedChecks(checks, catalog, new Map(rows), mapping, bindings)).checks
  return markChecks(catalog, report, rows, verified)
}

export function outputRows(report) {
  return new Map(report.outputs.map((row) => [key(row), row]))
}

export function markChecks(catalog, report, rows, verified) {
  for (const check of verified) {
    const row = rows.get(key(check))
    ensure(
      row.status === 'pending' &&
        row.suite === check.suite &&
        isDeepStrictEqual(row.suiteSource, check.suiteSource) &&
        row.provider === check.provider &&
        row.adapter === check.adapter &&
        row.caseCount === check.cases,
      'Verified evidence differs from expected selection',
    )
    Object.assign(row, { status: 'verified', reviewer: check.reviewer, review: check.review })
  }
  report.matched = verified.length
  report.complete = report.matched > 0 && report.matched === report.expected && !report.untestable.length
  checkedSize(report)
  checkExpiry(catalog, verified)
  return report
}
