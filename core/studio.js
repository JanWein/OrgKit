import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { ensure, MAX_BYTES, parse, read, optional, write } from './io.js'
import { resolve } from 'node:path'
import { openCatalog } from './registry.js'
import { compose } from './compose.js'
import { recommend } from './recommend.js'
import { runtime } from './runtime.js'
import { validateManifest } from './schema.js'
import { inspectDirectory, publicCatalog } from './ecosystem.js'
import { browse } from './market.js'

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

// Authoring uses current signed releases only. Never resolve a deployment lock
// or include local policy paths and registry errors in the browser response.
export async function reviewDraftUpdate(policy, data, activation) {
  const { reviewUpdate } = await import('./update.js')
  const catalog = await openCatalog(policy, undefined, undefined, activation).catch(() => {
    throw new Error('Cannot verify the current catalog for update review')
  })
  return reviewUpdate(catalog, data)
}

export async function serve({
  policy,
  state,
  root,
  port = 0,
  indexes,
  transferPolicy,
  previousTransferPolicy,
  editionSamples,
}) {
  let initial, editionRequest
  let reviewing = false
  if (transferPolicy !== undefined) {
    ensure(!policy && !state && !root && !indexes, 'Open transfer review in a separate Studio session')
    const editions = await import('./review-editions.js')
    await editions.reviewPolicy(transferPolicy)
    if (previousTransferPolicy !== undefined) await editions.reviewPolicy(previousTransferPolicy)
    editionRequest = editions.editionRequest
  } else {
    ensure(previousTransferPolicy === undefined, 'Specify a transfer policy')
    initial = validateManifest(await read(root))
    ensure(initial.kind === 'Blueprint', 'Choose a Blueprint')
    await openCatalog(policy)
  }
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
      // Dedicated local reviewer. No deployment, draft storage, discovery,
      // catalog or authoring routes are reachable in this mode.
      if (editionRequest) {
        if (req.method === 'GET' && url === '/api/workspace')
          return send(200, {
            transferOnly: true,
            separatePreviousPolicy: previousTransferPolicy !== undefined,
            ...(editionSamples && { editionSamples }),
          })
        if (req.method === 'POST' && url === '/api/editions') {
          if (
            req.headers.origin !== 'http://' + host ||
            req.headers['content-type'] !== 'application/octet-stream'
          )
            return send(403, { error: 'Same-origin binary request required' })
          if (reviewing) return send(429, { error: 'Another review is in progress. Try again shortly.' })
          reviewing = true
          try {
            return send(200, await editionRequest(req, { transferPolicy, previousTransferPolicy }))
          } finally {
            reviewing = false
          }
        }
        if (req.method === 'GET' && (await asset(url, res))) return
        return send(404, { error: 'Unknown route' })
      }
      if (req.method === 'GET' && url === '/api/workspace') {
        const catalog = await openCatalog(policy)
        const lock = await optional(resolve(state, 'studio-lock.json'), null)
        return send(200, {
          root: initial,
          lock,
          authoring:
            !lock &&
            !Object.keys(catalog.policy.providers).length &&
            !existsSync(resolve(state, 'state.json')),
          packages: publicCatalog(catalog),
          sources: Object.keys(catalog.policy.sources),
          hasIndexes: !!indexes,
          canRecommend: true,
          canSelectOutputs: true,
          canModel: true,
          canPrepare: true,
          canDesign: true,
          canDesignPart: true,
          canPlanChecks: true,
          canFindHarnesses: true,
          canReviewUpdate: true,
          canPinUpdate: true,
          canDraftAdapter: true,
        })
      }
      if (
        req.method === 'POST' &&
        [
          '/api/plan',
          '/api/apply',
          '/api/status',
          '/api/check',
          '/api/discover',
          '/api/search',
          '/api/recommend',
          '/api/model',
          '/api/prepare',
          '/api/design',
          '/api/reviewupdate',
          '/api/draftadapter',
        ].includes(url)
      ) {
        if (
          req.headers.origin !== 'http://' + host ||
          req.headers['content-type'] !== 'application/json'
        )
          return send(403, { error: 'Same-origin JSON required' })
        const data = await body(req)
        if (url === '/api/search') return send(200, await browse(indexes, data))
        if (url === '/api/discover') return send(200, inspectDirectory(data.profiles, data.query))
        if (url === '/api/check') {
          ensure(data.root?.kind === 'Blueprint', 'Choose a Blueprint')
          return send(200, validateManifest(data.root))
        }
        if (url === '/api/reviewupdate') return send(200, await reviewDraftUpdate(policy, data))
        const catalog = await openCatalog(policy)
        if (url === '/api/design') {
          const { designBlueprint } = await import('./closure.js')
          return send(200, designBlueprint(catalog, data))
        }
        if (url === '/api/draftadapter') {
          const { draftAdapter } = await import('./adapter-starter.js')
          return send(200, await draftAdapter(catalog, data))
        }
        const engine = runtime(catalog, state)
        if (url === '/api/status') return send(200, await engine.status())
        const saved = resolve(state, 'studio-lock.json')
        if (url === '/api/recommend')
          return send(
            200,
            await recommend(catalog, data, {
              preferred: await optional(saved, null),
              check: (plan) => ensure(!plan.workflows.length, 'Deploy workflows through Hub'),
            }),
          )
        const plan = await compose(
          catalog,
          data.root,
          data.inputs || {},
          data.lock,
          data.upgrade ? undefined : await optional(saved, null),
        )
        if (url === '/api/prepare') {
          const { prepareRelease } = await import('./pins.js')
          return send(200, prepareRelease(catalog, data.root, plan))
        }
        if (url === '/api/model') {
          const { operatingModel } = await import('./semantics.js')
          return send(200, await operatingModel(catalog, data.root, plan))
        }
        if (url === '/api/plan') return send(200, await engine.plan(plan))
        ensure(typeof data.review === 'string' && data.review, 'A reviewed plan is required')
        const report = await engine.apply(plan, { review: data.review, prune: data.prune === true })
        await write(saved, plan.lock)
        return send(200, report)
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
