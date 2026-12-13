// Generic read-only provider. The signed plan contains field paths, never a host or token.
import { readFile, writeFile, rename, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
const operation = JSON.parse(await readFile(new URL('./operation.json', import.meta.url), 'utf8'))
const env = process.env
function requireValue(condition) {
  if (!condition) throw Error('Operation failed')
}
function pick(value, path) {
  for (const key of path) {
    requireValue(
      value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, key),
    )
    value = value[key]
  }
  return value
}
function row(item) {
  requireValue(item && typeof item === 'object' && !Array.isArray(item))
  return Object.fromEntries(
    Object.entries(operation.fields).map(([field, path]) => {
      const value = pick(item, path)
      requireValue(
        operation.types[field] === 'integer'
          ? Number.isSafeInteger(value)
          : typeof value === operation.types[field],
      )
      if (typeof value === 'number') requireValue(Number.isFinite(value))
      return [field, value]
    }),
  )
}
async function request(inputs) {
  const url = new URL(env.ORGKIT_DESTINATION)
  requireValue(
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      url.pathname === operation.path,
  )
  for (const key of operation.query) {
    const value = inputs[key]
    requireValue(['string', 'number', 'boolean'].includes(typeof value))
    url.searchParams.set(key, String(value))
  }
  const headers = { Accept: 'application/json' }
  if (operation.bearer) {
    requireValue(env.ORGKIT_SECRET_TOKEN && !/\s/.test(env.ORGKIT_SECRET_TOKEN))
    headers.Authorization = 'Bearer ' + env.ORGKIT_SECRET_TOKEN
  }
  requireValue(url.href.length <= 4096)
  const response = await fetch(url, {
    headers,
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  requireValue(
    response.status === 200 &&
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json',
  )
  let size = 0
  const parts = []
  for await (const part of response.body) {
    size += part.length
    requireValue(size <= 1024 * 1024)
    parts.push(part)
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))
  const selected = pick(JSON.parse(text), operation.select)
  requireValue(Array.isArray(selected) === operation.many)
  if (operation.many) requireValue(selected.length <= operation.limit)
  const data = operation.many ? selected.map(row) : row(selected)
  requireValue(Buffer.byteLength(JSON.stringify(data)) <= 900000)
  return data
}
async function handle(req) {
  requireValue(req.apiVersion === 'orgkit/provider-v1')
  if (req.op === 'destroy') {
    await rm('query.json', { force: true })
    return { ok: true }
  }
  if (req.op === 'status') {
    try {
      await request(JSON.parse(await readFile('query.json', 'utf8')))
      return { ok: true, healthy: true, summary: 'Source reachable' }
    } catch {
      return { ok: true, healthy: false, summary: 'Check endpoint, authentication and response shape' }
    }
  }
  requireValue(req.op === 'apply' && !req.migration)
  const data = await request(req.inputs)
  await writeFile('query.tmp', JSON.stringify(req.inputs), { mode: 0o600 })
  await rename('query.tmp', 'query.json')
  return {
    ok: true,
    outputs: { data },
    summary: operation.many ? data.length + ' records' : 'Read one object',
  }
}
try {
  console.log(JSON.stringify(await handle(JSON.parse(readFileSync(0, 'utf8')))))
} catch {
  console.log(
    JSON.stringify({
      ok: false,
      error: 'Check the approved GET destination, credentials, response fields and limits',
    }),
  )
}
