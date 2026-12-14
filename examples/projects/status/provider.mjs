// Read one bounded status page per reconciliation. No polling loop, callbacks or CI code.
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const file = 'check.sqlite'
const states = new Set(['pending', 'running', 'success', 'failure', 'error', 'warning', 'skipped'])
function check(condition) {
  if (!condition) throw Error()
}

export function validateRule(rule) {
  const { context, creator } = rule
  check(
    Object.keys(rule).length === 2 &&
      typeof context === 'string' &&
      /^[\x20-\x7e]{1,100}$/.test(context) &&
      context === context.trim() &&
      typeof creator === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(creator),
  )
  return rule
}

export function readRuleDocument(file) {
  const source = readFileSync(file, 'utf8')
  const config = JSON.parse(source)
  // Count separators outside strings. JSON.parse alone hides duplicate keys,
  // including equivalent escaped spellings. CI contexts can contain colons.
  const members = source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1
  return { config, members }
}

function ruleFor(id) {
  const { config, members } = readRuleDocument(new URL('./rule.json', import.meta.url))
  if (!Object.hasOwn(config, 'rules')) {
    check(members === 2)
    return validateRule(config)
  }
  const { rules } = config
  check(Object.keys(config).length === 1 && rules && typeof rules === 'object' && !Array.isArray(rules))
  check(typeof id === 'string' && Object.hasOwn(rules, id))
  check(members === 1 + Object.keys(rules).length * 3)
  for (const [key, rule] of Object.entries(rules)) {
    check(/^[a-z][a-z0-9-]{0,47}(\/[a-z][a-z0-9-]{0,47}){0,23}$/.test(key))
    validateRule(rule)
  }
  // The runtime supplies the original storage ID after a supported rename.
  // Never select a rule from project data, a local suffix or editable inputs.
  return rules[id]
}

function classify(page, headers, repository, commit, { context, creator }) {
  // Gitea may return null for an empty list. The total in the body can be page-local.
  const entries = page?.statuses ?? []
  const total = headers.get('x-total-count')
  if (
    page?.sha !== commit ||
    page.repository?.full_name !== repository ||
    !Array.isArray(entries) ||
    entries.length > 50 ||
    page.total_count !== entries.length ||
    (total !== null && total !== String(entries.length)) ||
    /rel\s*=\s*"?next/i.test(headers.get('link') || '')
  )
    return 'unverified'
  const matches = entries.filter((item) => item?.context === context)
  if (!matches.length) return 'missing'
  const [record] = matches
  if (matches.length !== 1 || record.creator?.login !== creator || !states.has(record.status))
    return 'unverified'
  return record.status
}

export async function observe(url, repository, commit, rule, timeout = 4500) {
  const token = process.env.ORGKIT_SECRET_TOKEN
  check(token && !/\s/.test(token))
  try {
    const target = new URL('commits/' + commit + '/status?limit=50&page=1', url)
    const response = await fetch(target, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: 'token ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
    if (response.status !== 200) {
      await response.body?.cancel()
      return 'unavailable'
    }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 1024 * 1024) return 'unverified'
      chunks.push(chunk)
    }
    const page = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return classify(page, response.headers, repository, commit, rule)
  } catch {
    return 'unavailable'
  }
}

async function apply(db, req, previous) {
  check(typeof req.operationId === 'string' && /^[a-f0-9-]{36}$/.test(req.operationId))
  // Return the previous event batch verbatim if a Hub commit was interrupted.
  if (previous?.operation === req.operationId) return JSON.parse(previous.response)
  const { project, commit } = req.dependencies.head
  check(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  check(typeof commit === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit))
  const url = new URL(process.env.ORGKIT_DESTINATION)
  const path = url.pathname.match(/\/api\/v1\/repos\/([^/]+\/[^/]+)\/$/)
  check(
    path &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
  )
  const rule = ruleFor(req.id)
  const { context, creator } = rule
  const state = await observe(url, decodeURIComponent(path[1]), commit, rule)
  const result = { project, commit, context, creator, state }
  const events = []
  db.exec('BEGIN IMMEDIATE')
  if (state === 'success') {
    // Successful revisions stay deduplicated across polls and branch changes.
    const key = JSON.stringify([url.href, context, creator, project, commit])
    const first = db.prepare('INSERT OR IGNORE INTO passed VALUES (?)').run(key).changes
    if (first) events.push({ port: 'result', event: 'passed', data: { project, commit } })
  }
  const response = { outputs: { result }, events, summary: state }
  db.prepare('INSERT OR REPLACE INTO latest VALUES (1, ?, ?)').run(
    req.operationId,
    JSON.stringify(response),
  )
  db.exec('COMMIT')
  return response
}

async function main() {
  const req = JSON.parse(readFileSync(0, 'utf8'))
  check(req.apiVersion === 'orgkit/provider-v1' && req.package === 'forge/gitea-status')
  if (req.op === 'destroy') {
    for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true })
    return {}
  }
  if (req.op === 'status' && !existsSync(file)) return { healthy: false }
  const db = new DatabaseSync(file)
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS passed(identity TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS latest(id INTEGER PRIMARY KEY, operation TEXT, response TEXT)',
    )
    const previous = db.prepare('SELECT * FROM latest WHERE id=1').get()
    if (req.op === 'apply') return await apply(db, req, previous)
    check(previous)
    const result = JSON.parse(previous.response).outputs.result
    if (req.op === 'status')
      return {
        healthy: !['unverified', 'unavailable'].includes(result.state),
        summary: 'Last observed check: ' + result.state,
      }
    check(req.op === 'invoke' && req.port === 'result' && req.action === 'current')
    return { output: result }
  } finally {
    db.close()
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify({ ok: true, ...(await main()) }))
  } catch {
    console.log(
      JSON.stringify({ ok: false, error: 'Check the commit monitor configuration and storage' }),
    )
  }
}
