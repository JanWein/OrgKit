// A fresh process and a separate SQLite store per component. No OrgKit imports.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const file = 'project.sqlite'
const req = JSON.parse(readFileSync(0, 'utf8'))
const { op, operationId, delivery, input } = req
const kind = req.package
const git = kind === 'forge/git' || kind === 'forge/gitea'
const tickets = kind === 'forge/tickets' || kind === 'forge/gitea-issues'
const channel = kind === 'forge/channel-log' || kind === 'forge/matrix'
const matrix = kind === 'forge/matrix'
const remote = matrix || kind === 'forge/gitea' || kind === 'forge/gitea-issues'
const check = (condition) => {
  if (!condition) throw Error()
}
const validHead = ({ project, commit }) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project) && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)
const signature = ({ project, commit }) => project + '@' + commit
const dbJSON = (row) => row && JSON.parse(row.data)

async function call(path, body, timeout = 4500) {
  const base = new URL(process.env.ORGKIT_DESTINATION)
  check(
    !base.username &&
      !base.password &&
      !base.search &&
      !base.hash &&
      base.pathname.endsWith('/') &&
      (base.protocol === 'https:' || (base.protocol === 'http:' && base.hostname === '127.0.0.1')),
  )
  const token = process.env.ORGKIT_SECRET_TOKEN
  check(token && !/\s/.test(token))
  const response = await fetch(new URL(path, base), {
    method: body ? (matrix ? 'PUT' : 'POST') : 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: (matrix ? 'Bearer ' : 'token ') + token,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    check(bytes <= 1024 * 1024)
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (
    matrix &&
    path === 'state/m.room.encryption' &&
    response.status === 404 &&
    value.errcode === 'M_NOT_FOUND'
  )
    return null
  check(response.ok)
  return value
}
const commits = (timeout) => call('commits?limit=1&page=1', undefined, timeout)
async function head(project) {
  let commit
  if (remote) {
    commit = (await commits())[0].sha
  } else {
    const path = process.env.ORGKIT_SECRET_REPOSITORY
    check(path && isAbsolute(path))
    commit = execFileSync('git', ['-C', path, 'rev-parse', '--verify', 'HEAD^{commit}'], {
      encoding: 'utf8',
      timeout: 4500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  }
  check(validHead({ project, commit }))
  return { project, commit }
}
async function checkRoom() {
  check((await call('state/m.room.create')) && (await call('state/m.room.encryption')) === null)
}
function message({ project, commit, number }) {
  check(Number.isSafeInteger(number) && number > 0 && validHead({ project, commit }))
  return project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
}
async function issue(db, beforeCreate) {
  const title = 'Review ' + input.project + ' at ' + input.commit.slice(0, 12)
  const marker = 'orgkit-delivery-' + delivery
  const body = 'Review Git commit ' + input.commit + '.\n\n' + marker
  const match = (record) =>
    record?.body === body &&
    record.title === title &&
    Number.isSafeInteger(record.number) &&
    record.number > 0
  const prior = db.prepare('SELECT * FROM attempts WHERE id=?').get(delivery)
  if (prior) {
    check(prior.data === JSON.stringify(input))
    // Gitea POST is not idempotent. A lost response permits readback only.
    for (let page = 1; page <= 10; page++) {
      const rows = await call('issues?state=all&type=issues&limit=50&page=' + page)
      check(Array.isArray(rows))
      const found = rows.find(match)
      if (found) return found.number
      if (!rows.length) break
    }
    throw Error()
  }
  // A failed check is safe to retry. Once recorded, the only recovery is readback.
  if (beforeCreate) await beforeCreate(commits)
  db.prepare('INSERT INTO attempts VALUES(?,?)').run(delivery, JSON.stringify(input))
  const created = await call('issues', { title, body })
  check(match(created))
  check(match(await call('issues/' + created.number)))
  return created.number
}
async function invoke(db, beforeCreate) {
  check(
    (git && req.port === 'head') ||
      (tickets && req.port === 'queue') ||
      (channel && req.port === 'channel'),
  )
  if (git && req.action === 'current')
    return { output: dbJSON(db.prepare('SELECT data FROM state').get()).outputs.head }
  if (!git && req.action === 'recent')
    return {
      output: db.prepare('SELECT data FROM receipts ORDER BY rowid DESC LIMIT 20').all().map(dbJSON),
    }
  check(/^[0-9a-f]{64}$/.test(delivery) && validHead(input))
  check((tickets && req.action === 'open') || (channel && req.action === 'post'))
  const prev = db.prepare('SELECT * FROM receipts WHERE id=?').get(delivery)
  if (prev) {
    check(prev.request === JSON.stringify(input))
    return { output: tickets ? dbJSON(prev) : dbJSON(prev).reference }
  }
  let record
  if (tickets) {
    check(db.prepare('SELECT 1 FROM observed WHERE key=?').get(signature(input)))
    const number = remote
      ? await issue(db, beforeCreate)
      : db.prepare('SELECT count(*)+1 AS n FROM receipts').get().n
    record = { project: input.project, commit: input.commit, number }
  } else {
    const text = message(input)
    check(text === input.text)
    let reference = 'local-' + delivery
    if (matrix) {
      await checkRoom()
      const event = await call('send/m.room.message/' + delivery, {
        msgtype: 'm.text',
        body: text,
        'm.mentions': {},
      })
      check(
        typeof event.event_id === 'string' && event.event_id.length > 0 && event.event_id.length <= 400,
      )
      reference = event.event_id
    }
    record = { text, reference }
  }
  db.prepare('INSERT INTO receipts(id,request,data) VALUES(?,?,?)').run(
    delivery,
    JSON.stringify(input),
    JSON.stringify(record),
  )
  return { output: tickets ? record : record.reference }
}
async function apply(db, previous) {
  if (operationId && previous?.operation === operationId) return dbJSON(previous)
  const old = dbJSON(previous)?.outputs
  const events = []
  const outputs = {}
  if (git) {
    outputs.head = await head(req.inputs.project)
    if (!old || signature(old.head) !== signature(outputs.head))
      events.push({ port: 'head', event: 'changed', data: outputs.head })
  }
  if (tickets && remote) check(Array.isArray(await call('issues?limit=1&type=issues')))
  if (matrix) await checkRoom()
  db.exec('BEGIN IMMEDIATE')
  if (tickets) {
    const { head } = req.dependencies
    check(validHead(head))
    db.prepare('INSERT OR IGNORE INTO observed VALUES(?)').run(signature(head))
    outputs.queue = { opened: db.prepare('SELECT count(*) AS n FROM receipts').get().n }
    // Actions never trigger another write directly. Confirmed creations become
    // events on the next apply, atomically with the replayable response.
    for (const row of db
      .prepare('SELECT * FROM receipts WHERE emitted=0 ORDER BY rowid LIMIT 100')
      .all()) {
      const ticket = dbJSON(row)
      events.push({ port: 'queue', event: 'created', data: { ...ticket, text: message(ticket) } })
      db.prepare('UPDATE receipts SET emitted=1 WHERE id=?').run(row.id)
    }
  }
  if (channel)
    outputs.channel = {
      tickets: req.dependencies.queue.opened,
      messages: db.prepare('SELECT count(*) AS n FROM receipts').get().n,
    }
  const result = { outputs, events }
  db.prepare('INSERT OR REPLACE INTO state VALUES(1,?,?)').run(
    operationId || null,
    JSON.stringify(result),
  )
  db.exec('COMMIT')
  return result
}
async function main(prepareWriter) {
  check(req.apiVersion === 'orgkit/provider-v1' && (git || tickets || channel))
  if (prepareWriter) check(kind === 'forge/gitea-issues')
  const beforeCreate = prepareWriter?.(req)
  if (prepareWriter) check(typeof beforeCreate === 'function')
  if (op === 'destroy') {
    // Keep ticket and message receipts after disconnect. Never delete upstream work.
    if (git)
      for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true })
    return {}
  }
  if (op === 'status' && !existsSync(file)) return { healthy: false }
  const db = new DatabaseSync(file)
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,operation TEXT,data TEXT); CREATE TABLE IF NOT EXISTS observed(key TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,data TEXT); CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,request TEXT,data TEXT,emitted INTEGER DEFAULT 0)',
    )
    const previous = db.prepare('SELECT * FROM state').get()
    if (op === 'apply') return await apply(db, previous)
    if (op === 'status') {
      if (!previous) return { healthy: false }
      if (git) {
        const { head: prior } = dbJSON(previous).outputs
        return { healthy: signature(prior) === signature(await head(prior.project)) }
      }
      if (matrix) await checkRoom()
      if (tickets && remote) check(Array.isArray(await call('issues?limit=1&type=issues')))
      return { healthy: db.prepare('PRAGMA quick_check').get().quick_check === 'ok' }
    }
    if (op === 'invoke' && previous) return await invoke(db, beforeCreate)
    throw Error()
  } finally {
    db.close()
  }
}
export async function runProjectProvider(prepareWriter) {
  try {
    console.log(JSON.stringify({ ok: true, ...(await main(prepareWriter)) }))
  } catch {
    console.log(
      JSON.stringify({
        ok: false,
        error: 'Check repository, delivery history, project code and service access',
      }),
    )
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await runProjectProvider()
