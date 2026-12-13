// Project only the account attributes required for the review. No upstream writes.
import { readFileSync, writeFileSync, rmSync, renameSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
const snapshot = 'directory.json'
const fingerprint = (accounts) => createHash('sha256').update(JSON.stringify(accounts)).digest('hex')

async function scim(group) {
  const url = new URL(process.env.ORGKIT_DESTINATION)
  const token = process.env.ORGKIT_SECRET_TOKEN
  if (
    !token ||
    !group ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw Error()
  const accounts = []
  const signal = AbortSignal.timeout(9000)
  let total
  for (let page = 0; page < 10; page++) {
    const start = accounts.length + 1
    url.search = new URLSearchParams({
      attributes: 'id,active,groups',
      count: '100',
      startIndex: String(start),
    })
    const response = await fetch(url, {
      signal,
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/scim+json' },
    })
    if (response.status !== 200) throw Error()
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 1024 * 1024) throw Error()
      chunks.push(chunk)
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    total ??= data.totalResults
    if (
      !Number.isInteger(total) ||
      total < 0 ||
      total > 100 ||
      data.totalResults !== total ||
      (data.startIndex ?? start) !== start ||
      !Array.isArray(data.Resources) ||
      (data.itemsPerPage ?? data.Resources.length) !== data.Resources.length
    )
      throw Error()
    for (const { id, active, groups } of data.Resources) {
      // An omitted group list can also mean missing rights. Never assume that implies no access.
      if (
        typeof active !== 'boolean' ||
        !Array.isArray(groups) ||
        groups.some((g) => typeof g.value !== 'string' || !g.value)
      )
        throw Error()
      accounts.push({ id, active, privileged: groups.some((g) => g.value === group) })
    }
    if (accounts.length === total) return accounts
    if (!data.Resources.length || accounts.length > total) throw Error()
  }
  throw Error()
}
function checked(accounts) {
  if (
    accounts.length > 100 ||
    new Set(accounts.map((a) => a.id)).size !== accounts.length ||
    accounts.some((a) => typeof a.id !== 'string' || !a.id.trim() || a.id.length > 128)
  )
    throw Error()
  return accounts.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}
async function handle(req) {
  if (req.apiVersion !== 'orgkit/provider-v1' || !['office/scim', 'office/roster'].includes(req.package))
    throw Error()
  if (req.op === 'destroy') {
    for (const path of [snapshot, snapshot + '.tmp']) rmSync(path, { force: true })
    return {}
  }
  const remote = req.package === 'office/scim'
  if (req.op === 'status') {
    if (!existsSync(snapshot)) return { healthy: false }
    const { group, hash } = JSON.parse(readFileSync(snapshot, 'utf8'))
    return { healthy: !!hash && (!remote || fingerprint(checked(await scim(group))) === hash) }
  }
  if (req.op !== 'apply') throw Error()
  const { group, members } = req.inputs
  const accounts = checked(remote ? await scim(group) : members)
  writeFileSync(snapshot + '.tmp', JSON.stringify({ group, hash: fingerprint(accounts) }), {
    mode: 0o600,
    flush: true,
  })
  renameSync(snapshot + '.tmp', snapshot)
  return { outputs: { accounts }, summary: accounts.length + ' accounts' }
}
try {
  console.log(JSON.stringify({ ok: true, ...(await handle(JSON.parse(readFileSync(0, 'utf8')))) }))
} catch {
  console.log(
    JSON.stringify({
      ok: false,
      error: 'Check directory access, account IDs, active state and group lists',
    }),
  )
}
