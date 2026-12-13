import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { ensure, MAX_BYTES, parse, sha } from './io.js'

export const loopback = (host) => ['127.0.0.1', '[::1]', '::1', 'localhost'].includes(host)
export function serviceURL(location) {
  const url = new URL(location)
  ensure(
    !url.username && !url.password && !url.search && !url.hash,
    'Credentials and parameters are not allowed in service URLs',
  )
  ensure(
    url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname)),
    'HTTPS required outside loopback',
  )
  return url
}
export function secret(name) {
  const token = process.env[name]
  ensure(
    typeof name === 'string' &&
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
      token?.length >= 24 &&
      !/\s/.test(token),
    'Missing or short service credential ' + name,
  )
  return token
}
export function bearer(req) {
  return /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '')?.[1]
}
export function matches(token, value) {
  return !!token && !!value && timingSafeEqual(Buffer.from(sha(token)), Buffer.from(sha(value)))
}

export async function bounded(stream, limit = MAX_BYTES) {
  const chunks = []
  let size = 0
  for await (const part of stream) {
    size += part.length
    ensure(size <= limit, 'Message too large')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}
export async function jsonBody(req, limit) {
  ensure(req.headers['content-type']?.split(';')[0] === 'application/json', 'JSON required')
  return parse(await bounded(req, limit))
}
export async function request(location, token, payload, timeout = 30000) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const body = payload === undefined ? undefined : JSON.stringify(payload)
  if (body) headers['Content-Type'] = 'application/json'
  const url = serviceURL(location)
  const options = {
    method: body ? 'POST' : 'GET',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  }
  // An idle connection can close while being reused. Retry once before headers,
  // only for a read, within the original timeout. Never replay a command.
  const response = await fetch(url, options).catch((error) => {
    if (
      options.method !== 'GET' ||
      options.signal.aborted ||
      !['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(error.cause?.code)
    )
      throw error
    return fetch(url, options)
  })
  const result = parse(await bounded(response.body, 16 * MAX_BYTES))
  ensure(
    response.ok,
    'Service HTTP ' + response.status + ': ' + String(result?.error || 'Request failed').slice(0, 400),
  )
  return result
}

// TLS termination may also live at a reverse proxy on this host.
export async function listen({ base, host = '127.0.0.1', port = 0, tls }, handler) {
  ensure(loopback(host) || tls, 'Non-loopback listeners require TLS certificate and key')
  ensure(Number.isInteger(port) && port >= 0 && port < 65536, 'Invalid port')
  const server = tls
    ? https({
        cert: await readFile(resolve(base, tls.cert)),
        key: await readFile(resolve(base, tls.key)),
        minVersion: 'TLSv1.2',
      })
    : http()
  server.requestTimeout = 30000
  server.headersTimeout = 10000
  server.on('request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    const send = (status, value, type = 'application/json') => {
      if (res.writableEnded) return
      const bytes = Buffer.isBuffer(value) ? value : JSON.stringify(value)
      res.writeHead(status, { 'Content-Type': type })
      res.end(bytes)
    }
    try {
      if (req.method !== 'GET' && req.method !== 'POST')
        return send(405, { error: 'Method not allowed' })
      await handler(req, res, send)
    } catch (e) {
      const safe =
        e.code || e instanceof TypeError
          ? 'Invalid request or unavailable resource'
          : String(e.message).slice(0, 500)
      send(400, { error: safe })
    }
  })
  server.listen(port, host)
  await once(server, 'listening')
  return server
}
