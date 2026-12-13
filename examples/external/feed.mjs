// Read-only adapter for an existing HTTPS endpoint implementing the contact
// list contract. Only the operator can choose the destination and credentials.
import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
const req = JSON.parse(readFileSync(0, 'utf8'))
const file = 'snapshot.json'

async function fetchContacts() {
  const url = new URL(process.env.ORGKIT_SECRET_ENDPOINT)
  if (
    url.username ||
    url.password ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw Error()
  const res = await fetch(url, {
    headers: { Authorization: 'Bearer ' + process.env.ORGKIT_SECRET_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) throw Error()
  const chunks = []
  let total = 0
  for await (const part of res.body) {
    total += part.length
    if (total > 256 * 1024) throw Error()
    chunks.push(part)
  }
  const contacts = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!Array.isArray(contacts) || contacts.length > 100) throw Error()
  return contacts
}
async function handle() {
  if (req.op === 'destroy') {
    await rm(file, { force: true })
    await rm(file + '.tmp', { force: true })
    return {}
  }
  if (req.op === 'apply') {
    const contacts = await fetchContacts()
    await writeFile(file + '.tmp', JSON.stringify(contacts))
    await rename(file + '.tmp', file)
    return { outputs: { contacts }, summary: contacts.length + ' external contacts' }
  }
  const rows = JSON.parse(await readFile(file, 'utf8'))
  if (req.op === 'status') {
    const data = await fetchContacts()
    return {
      healthy: JSON.stringify(data) === JSON.stringify(rows),
      summary: rows.length + ' cached contacts',
    }
  }
  if (req.op === 'invoke' && req.action === 'search') {
    const term = req.input.query.toLowerCase()
    return { output: rows.filter((c) => (c.name + ' ' + c.email).toLowerCase().includes(term)) }
  }
  throw Error()
}
try {
  console.log(JSON.stringify({ ok: true, ...(await handle()) }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Directory unavailable or invalid response' }))
}
