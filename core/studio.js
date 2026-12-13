import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { ensure, MAX_BYTES, parse, read } from './io.js'
import { openCatalog } from './registry.js'
import { compose } from './compose.js'
import { runtime } from './runtime.js'
import { validateManifest } from './schema.js'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
}
export async function asset(url, res) {
  if (!(url === '/' || /^\/assets\/[a-zA-Z0-9._-]+$/.test(url) || url === '/logo.svg')) return false
  const file = url === '/' ? '/index.html' : url
  const bytes = await readFile(new URL('../dist' + file, import.meta.url))
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  )
  res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' })
  res.end(bytes)
  return true
}
async function body(req) {
  const chunks = []
  let bytes = 0
  for await (const part of req) {
    bytes += part.length
    ensure(bytes <= MAX_BYTES, 'Request exceeds 1 MiB')
    chunks.push(part)
  }
  return parse(Buffer.concat(chunks))
}

export async function serve({ policy, state, root, port = 0 }) {
  const initial = validateManifest(await read(root))
  ensure(initial.kind === 'Blueprint', 'Choose a Blueprint')
  await openCatalog(policy)
  const server = createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    const host = '127.0.0.1:' + server.address().port
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return send(403, { error: 'Local requests only' })
    try {
      const url = req.url
      if (req.method === 'GET' && url === '/api/workspace') {
        const catalog = await openCatalog(policy)
        return send(200, {
          root: initial,
          packages: [...catalog.packages.values()],
          sources: Object.keys(catalog.policy.sources),
        })
      }
      if (
        req.method === 'POST' &&
        ['/api/plan', '/api/apply', '/api/status', '/api/check'].includes(url)
      ) {
        if (
          req.headers.origin !== 'http://' + host ||
          req.headers['content-type'] !== 'application/json'
        )
          return send(403, { error: 'Same-origin JSON required' })
        const data = await body(req)
        if (url === '/api/check') {
          ensure(data.root?.kind === 'Blueprint', 'Choose a Blueprint')
          return send(200, validateManifest(data.root))
        }
        const catalog = await openCatalog(policy)
        const engine = runtime(catalog, state)
        if (url === '/api/status') return send(200, await engine.status())
        const plan = await compose(catalog, data.root, data.inputs || {})
        if (url === '/api/plan') return send(200, await engine.plan(plan))
        ensure(typeof data.review === 'string' && data.review, 'A reviewed plan is required')
        return send(200, await engine.apply(plan, { review: data.review, prune: data.prune === true }))
      }
      if (req.method === 'GET' && (await asset(url, res))) return
      send(404, { error: 'Unknown route' })
    } catch (e) {
      send(400, { error: e.message })
    }
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => ok(server))
  })
}
