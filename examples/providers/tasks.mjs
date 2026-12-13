import { readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
const req = JSON.parse(readFileSync(0, 'utf8'))
const endpoint = process.env.ORGKIT_SECRET_ENDPOINT
async function handle() {
  if (req.op === 'apply') {
    writeFileSync('ready', '1')
    return { outputs: { queue: 'follow-up' } }
  }
  if (req.op === 'status') return { healthy: existsSync('ready') }
  if (req.op === 'destroy') {
    rmSync('ready', { force: true })
    return {}
  }
  if (req.op !== 'invoke' || req.action !== 'open' || !/^[a-f0-9]{64}$/.test(req.delivery)) throw Error()
  if (endpoint) {
    if (!process.env.ORGKIT_SECRET_TOKEN) throw Error()
    const url = new URL(endpoint)
    if (
      url.username ||
      url.password ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
    )
      throw Error()
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Idempotency-Key': req.delivery,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.ORGKIT_SECRET_TOKEN,
      },
      body: JSON.stringify(req.input),
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) throw Error()
  } else {
    const db = new DatabaseSync('tasks.sqlite')
    try {
      db.exec('CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, payload TEXT)')
      db.prepare('INSERT OR IGNORE INTO tasks VALUES (?,?)').run(req.delivery, JSON.stringify(req.input))
    } finally {
      db.close()
    }
  }
  return { output: req.delivery }
}
try {
  console.log(JSON.stringify({ ok: true, ...(await handle()) }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Approved delivery could not be completed' }))
}
