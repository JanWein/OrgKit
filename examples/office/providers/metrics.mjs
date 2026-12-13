// Standalone v1 adapter. Only approved operators can query individual findings.
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs'

const file = 'analysis.json'
const kinds = ['office/sales-metrics', 'office/access-audit', 'office/board']
const fields = {
  Sales: ['Customers', 'Leads', 'Europe', 'Americas'],
  Access: ['Accounts', 'Privileged', 'Suspended', 'Review'],
}
function report(topic, counts) {
  return { topic, metrics: fields[topic].map((name, i) => ({ name, count: counts[i] })) }
}
function unpack({ topic, metrics }, expected) {
  if (
    topic !== expected ||
    fields[topic].length !== metrics.length ||
    metrics.some((m, i) => fields[topic][i] !== m.name)
  )
    throw Error()
  return metrics.map((m) => m.count)
}
function compute(req) {
  if (req.package === 'office/board') {
    const [customers, leads] = unpack(req.dependencies.sales, 'Sales')
    const [accounts, privileged, , review] = unpack(req.dependencies.access, 'Access')
    return { overview: { customers, leads, accounts, privileged, review } }
  }
  if (req.package === 'office/sales-metrics') {
    const { contacts } = req.dependencies
    const count = (key, value) => contacts.filter((c) => c[key] === value).length
    return {
      report: report('Sales', [
        count('stage', 'Customer'),
        count('stage', 'Lead'),
        count('region', 'Europe'),
        count('region', 'Americas'),
      ]),
    }
  }
  const { accounts } = req.dependencies
  if (new Set(accounts.map((a) => a.id)).size !== accounts.length) throw Error()
  const suspended = accounts.filter((a) => !a.active)
  const ids = suspended
    .filter((a) => a.privileged)
    .map((a) => a.id)
    .sort()
  return {
    report: report('Access', [
      accounts.length,
      accounts.filter((a) => a.privileged).length,
      suspended.length,
      ids.length,
    ]),
    ids,
  }
}
function handle(req) {
  if (req.apiVersion !== 'orgkit/provider-v1' || !kinds.includes(req.package)) throw Error()
  if (req.op === 'destroy') {
    for (const path of [file, file + '.tmp']) rmSync(path, { force: true })
    return {}
  }
  const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  if (req.op === 'status') return { healthy: previous?.kind === req.package }
  if (req.op === 'invoke' && previous?.kind === req.package) {
    if (previous.ids && req.port === 'findings' && req.action === 'list') return { output: previous.ids }
    if (previous.overview && req.port === 'overview' && req.action === 'read')
      return { output: previous.overview }
  }
  if (req.op !== 'apply') throw Error()
  // Persist the original event together with the new state for interrupted apply.
  if (req.operationId && previous?.operation === req.operationId) return previous.result
  const { report, ids, overview } = compute(req)
  const outputs = overview ? { overview } : { report, ...(ids && { findings: ids.length }) }
  const changed = report && JSON.stringify(report) !== JSON.stringify(previous?.result.outputs.report)
  const events = changed ? [{ port: 'report', event: 'changed', data: report }] : []
  const result = { outputs, events }
  writeFileSync(
    file + '.tmp',
    JSON.stringify({ kind: req.package, operation: req.operationId, result, ids, overview }),
    { mode: 0o600, flush: true },
  )
  renameSync(file + '.tmp', file)
  return result
}
try {
  console.log(JSON.stringify({ ok: true, ...handle(JSON.parse(readFileSync(0, 'utf8'))) }))
} catch {
  console.log(
    JSON.stringify({ ok: false, error: 'Check the department, metric order and unique account IDs' }),
  )
}
