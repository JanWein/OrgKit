// An archive is retained when a workflow is disconnected. File names never come from event data.
import { readFileSync, writeFileSync, mkdirSync, linkSync, rmSync, existsSync } from 'node:fs'

function document({ topic, metrics }) {
  const keys =
    topic === 'Sales'
      ? ['Customers', 'Leads', 'Europe', 'Americas']
      : topic === 'Access'
        ? ['Accounts', 'Privileged', 'Suspended', 'Review']
        : []
  if (
    !keys.length ||
    keys.length !== metrics.length ||
    metrics.some(
      ({ name, count }, i) => keys[i] !== name || !Number.isInteger(count) || count < 0 || count > 100,
    )
  )
    throw Error()
  const rows = metrics.map((m) => '| ' + m.name + ' | ' + m.count + ' |')
  return Buffer.from(
    ['# ' + topic + ' report', '', '| Metric | Count |', '| --- | ---: |', ...rows, ''].join('\n'),
  )
}
async function dav(method, name = '', body) {
  const url = new URL(process.env.ORGKIT_DESTINATION)
  const auth = process.env.ORGKIT_SECRET_CREDENTIAL
  if (
    !auth ||
    !auth.includes(':') ||
    !url.pathname.endsWith('/') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw Error()
  url.pathname += name
  const headers = { Authorization: 'Basic ' + Buffer.from(auth).toString('base64') }
  if (method === 'PUT')
    Object.assign(headers, { 'If-None-Match': '*', 'Content-Type': 'text/markdown; charset=utf-8' })
  if (method === 'PROPFIND') headers.Depth = '0'
  const response = await fetch(url, {
    method,
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (method === 'GET' && response.status === 200) {
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > 4096) throw Error()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }
  await response.body?.cancel()
  if (method === 'PROPFIND' && response.status === 207) return
  if (method === 'PUT' && [201, 204, 412].includes(response.status)) return
  throw Error()
}
function saveLocal(name, bytes) {
  const path = 'reports/' + name
  const temp = path + '.pending'
  writeFileSync(temp, bytes, { mode: 0o600, flush: true })
  try {
    linkSync(temp, path)
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
  } finally {
    rmSync(temp, { force: true })
  }
  return readFileSync(path)
}
async function handle(req) {
  if (
    req.apiVersion !== 'orgkit/provider-v1' ||
    !['office/webdav', 'office/local-archive'].includes(req.package)
  )
    throw Error()
  const remote = req.package === 'office/webdav'
  if (req.op === 'destroy') return {}
  if (req.op === 'apply' || req.op === 'status') {
    if (remote) await dav('PROPFIND')
    else if (req.op === 'apply') mkdirSync('reports', { recursive: true, mode: 0o700 })
    return req.op === 'status'
      ? { healthy: remote || existsSync('reports') }
      : { outputs: { store: remote ? 'webdav' : 'local' } }
  }
  if (
    req.op !== 'invoke' ||
    req.port !== 'store' ||
    req.action !== 'save' ||
    !/^[a-f0-9]{64}$/.test(req.delivery)
  )
    throw Error()
  const bytes = document(req.input)
  const name = req.input.topic.toLowerCase() + '-' + req.delivery + '.md'
  if (remote) await dav('PUT', name, bytes)
  const saved = remote ? await dav('GET', name) : saveLocal(name, bytes)
  if (!bytes.equals(saved)) throw Error()
  return { output: name }
}
try {
  console.log(JSON.stringify({ ok: true, ...(await handle(JSON.parse(readFileSync(0, 'utf8')))) }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Report archive unavailable or conflicting content' }))
}
