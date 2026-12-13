import { readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
const req = JSON.parse(readFileSync(0, 'utf8'))
const { ORGKIT_DESTINATION: destination, ORGKIT_SECRET_ENDPOINT: legacy } = process.env
const { delivery } = req

function receiver() {
  if (destination === undefined && legacy === undefined) {
    if (process.env.ORGKIT_SECRET_TOKEN !== undefined) throw Error()
    return
  }
  if (legacy !== undefined && destination !== undefined && destination !== legacy) throw Error()
  const endpoint = destination ?? legacy
  const url = new URL(endpoint)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.href !== endpoint && url.origin !== endpoint) ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
    !process.env.ORGKIT_SECRET_TOKEN
  )
    throw Error()
  return url
}

// Only this two-field status document can confirm completion. Reject duplicate
// fields too. Neither the delivery ID nor the status token contains a colon.
async function status(res) {
  if (
    res.status !== 200 ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(res.headers.get('content-type'))
  )
    return 'failed'
  const chunks = []
  let length = 0
  for await (const chunk of res.body) {
    length += chunk.length
    if (length > 1024) return 'failed'
    chunks.push(chunk)
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    const data = JSON.parse(text)
    if (
      text.split(':').length === 3 &&
      data?.id === delivery &&
      ['running', 'succeeded'].includes(data.status)
    )
      return data.status
  } catch {
    // Never surface remote text, including parse errors.
  }
  return 'failed'
}

async function forward(db, url, body) {
  // Persist the binding before POST. A crash before receiving and recording
  // the response still requires a receiver with durable Idempotency-Key support.
  const binding = createHash('sha256')
    .update(JSON.stringify([url.href, body]))
    .digest('hex')
  db.prepare("INSERT OR IGNORE INTO receivers(id,binding,phase) VALUES (?, ?, 'posting')").run(
    delivery,
    binding,
  )
  const row = db.prepare('SELECT * FROM receivers WHERE id=?').get(delivery)
  if (row.binding !== binding) throw Error()
  if (row.phase === 'done') return { output: delivery }
  if (!['posting', 'checking'].includes(row.phase)) throw Error()
  const check = row.phase === 'checking'
  const asyncAllowed = destination?.endsWith('/')
  if (check && !asyncAllowed) throw Error()
  // The Hub may have lost our previous response. Preserve the receiver's
  // deadline locally and round up without moving it on these early replays.
  if (check) {
    const remaining = Math.ceil((row.notBefore - Date.now()) / 1000)
    if (remaining > 0) return { pending: { retryAfterSeconds: Math.min(3600, remaining) } }
  }
  const operation = new URL('operations/' + delivery, url)
  function record(phase, notBefore = 0) {
    const result = db
      .prepare('UPDATE receivers SET phase=?, notBefore=? WHERE id=? AND phase=? AND notBefore=?')
      .run(phase, notBefore, delivery, row.phase, row.notBefore)
    if (result.changes !== 1 || phase === 'failed') throw Error()
  }
  const res = await fetch(check ? operation : url, {
    method: check ? 'GET' : 'POST',
    redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + process.env.ORGKIT_SECRET_TOKEN,
      'Cache-Control': 'no-store',
      ...(check
        ? { Accept: 'application/json' }
        : { 'Idempotency-Key': delivery, 'Content-Type': 'application/json' }),
    },
    body: check ? undefined : body,
    signal: AbortSignal.timeout(6000),
  })
  try {
    if (res.status >= 400) throw Error()
    if (res.status >= 300) record('failed')
    if (!check && res.status !== 202) {
      // The original synchronous receiver protocol replays the same key.
      if (destination) record('done')
      return { output: delivery }
    }
    if (check) {
      const state = await status(res)
      if (state === 'failed') record('failed')
      if (state === 'succeeded') {
        record('done')
        return { output: delivery }
      }
    } else {
      // Never resolve or follow an arbitrary Location, even on the same origin.
      const location = res.headers.get('location')
      if (!asyncAllowed || (location !== operation.href && location !== operation.pathname))
        record('failed')
    }
    const delay = res.headers.get('retry-after') ?? '5'
    if (!/^[1-9][0-9]{0,3}$/.test(delay) || Number(delay) > 3600) record('failed')
    const retryAfterSeconds = Number(delay)
    record('checking', Date.now() + 1000 * retryAfterSeconds)
    return { pending: { retryAfterSeconds } }
  } finally {
    if (!res.bodyUsed) await res.body?.cancel().catch(() => {})
  }
}

async function handle() {
  if (req.op === 'destroy') {
    rmSync('ready', { force: true })
    return {}
  }
  const url = receiver()
  if (req.op === 'apply') {
    writeFileSync('ready', '1')
    return { outputs: { queue: 'follow-up' } }
  }
  if (req.op === 'status') return { healthy: existsSync('ready') }
  if (
    req.op !== 'invoke' ||
    req.port !== 'queue' ||
    req.action !== 'open' ||
    !req.input ||
    typeof delivery !== 'string' ||
    !/^[a-f0-9]{64}$/.test(delivery)
  )
    throw Error()
  const body = JSON.stringify(req.input)
  const db = new DatabaseSync('tasks.sqlite')
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, payload TEXT); CREATE TABLE IF NOT EXISTS receivers(id TEXT PRIMARY KEY, binding TEXT NOT NULL, phase TEXT NOT NULL, notBefore INTEGER NOT NULL DEFAULT 0)',
    )
    if (
      !db
        .prepare('PRAGMA table_info(receivers)')
        .all()
        .some((column) => column.name === 'notBefore')
    )
      db.exec('ALTER TABLE receivers ADD COLUMN notBefore INTEGER NOT NULL DEFAULT 0')
    const prior = db.prepare('SELECT payload FROM tasks WHERE id=?').get(delivery)
    if (prior && (url || prior.payload !== body)) throw Error()
    if (url) return await forward(db, url, body)
    if (db.prepare('SELECT id FROM receivers WHERE id=?').get(delivery)) throw Error()
    if (!prior) db.prepare('INSERT INTO tasks VALUES (?,?)').run(delivery, body)
    return { output: delivery }
  } finally {
    db.close()
  }
}
try {
  console.log(JSON.stringify({ ok: true, ...(await handle()) }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Approved delivery could not be completed' }))
}
