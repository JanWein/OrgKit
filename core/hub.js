import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { digest, ensure, exclusive, read } from './io.js'
import { hubSchema, identityVerifier } from './identity.js'
import { ledger } from './ledger.js'
import { listen, jsonBody } from './http.js'
import { openCatalog } from './registry.js'
import { validatePolicy, validateManifest } from './schema.js'
import { compose } from './compose.js'
import { runtime } from './runtime.js'
import { asset } from './studio.js'

const permissions = {
  workspace: 'catalog',
  check: 'plan',
  plan: 'plan',
  apply: 'deploy',
  proposals: 'deploy',
  status: 'status',
  events: 'events',
  audit: 'audit',
  metrics: 'metrics',
  history: 'history',
  reconcile: 'reconcile',
  actions: 'actions',
  invoke: 'actions',
  reject: 'deploy',
}
const actionKey = ({ id, port, action }) => [id, port, action].join('.')
const allowed = (scope, role) =>
  role === 'actions' ? scope.actions.length > 0 : scope.permissions.includes(role)
const publicCatalog = (catalog) =>
  [...catalog.packages.values()].map(({ manifest, sha256 }) => {
    const { content, ...descriptor } = manifest
    return { manifest: descriptor, sha256 }
  })

function projectService(project, options, base, storage, log) {
  const policy = resolve(base, options.policy),
    initial = resolve(base, options.root)
  const state = resolve(storage, 'project-' + project)
  const tickets = new Map()
  const current = () => log.latest(project)
  const serial = (fn) => exclusive(resolve(state, 'control.lock'), fn)
  async function load(offline = false) {
    const catalog = offline
      ? { base: dirname(policy), policy: validatePolicy(await read(policy)) }
      : await openCatalog(policy)
    if (!options.trustedLocal)
      for (const grant of Object.values(catalog.policy.providers))
        ensure(
          ['remote', 'wasm'].includes(grant.runner),
          'This project prohibits native adapters. Use remote workers or Wasm.',
        )
    return { catalog, engine: runtime(catalog, state) }
  }
  async function audit(actor, op, target, fn) {
    const started = Date.now()
    log.audit(project, actor, op, 'started', 0, target)
    try {
      const result = await fn()
      log.audit(project, actor, op, 'succeeded', Date.now() - started, target)
      return result
    } catch (e) {
      log.audit(project, actor, op, 'failed', Date.now() - started, target)
      throw e
    }
  }
  function reconcile(actor) {
    return serial(() =>
      audit(actor, 'reconcile', '', async () => {
        ensure(!log.paused(project), 'Automatic reconciliation paused. Review and apply a revision.')
        const desired = current()?.body
        ensure(desired, 'No active deployment')
        const { catalog, engine } = await load()
        const plan = await compose(catalog, desired.root, desired.inputs, desired.lock)
        const result = await engine.apply(plan)
        return { resources: result.resources.map(({ id, status }) => ({ id, status })) }
      }),
    )
  }
  function expire() {
    for (const [id, ticket] of tickets) if (ticket.expires <= Date.now()) tickets.delete(id)
  }
  async function review(actor, scope, data) {
    expire()
    const previous = current()
    const revision = previous?.n || 0
    const destroy = data.destroy === true
    const { catalog, engine } = await load(destroy)
    let desired, preview
    if (destroy) {
      ensure(allowed(scope, 'destroy'), 'Destroy permission required')
      const resources = await engine.status()
      preview = {
        changes: resources.map((r) => ({ id: r.id, operation: 'remove', version: r.version })),
        review: digest(resources),
      }
    } else {
      let { root, inputs = {}, lock } = data
      if (data.revision !== undefined) {
        ensure(
          allowed(scope, 'history') && Number.isSafeInteger(data.revision),
          'History permission and revision number required',
        )
        const historic = log.latest(project, data.revision)?.body
        ensure(historic, 'Unknown or retired revision')
        ;({ root, inputs, lock } = historic)
      }
      const plan = await compose(catalog, root, inputs, lock)
      preview = await engine.plan(plan)
      desired = { root, inputs, lock: plan.lock }
    }
    const token = randomUUID(),
      expires = Date.now() + 5 * 60000
    const ticket = {
      actor,
      revision,
      review: preview.review,
      destroy,
      expires,
      desired,
      proposed: data.propose === true,
      changes: preview.changes,
      policy: digest(catalog.policy),
    }
    const mine = [...tickets].filter(([, t]) => !t.proposed && t.actor === actor)
    if (mine.length >= 8) tickets.delete(mine[0][0])
    ensure(tickets.size < 256, 'Too many pending proposals')
    if (ticket.proposed) log.audit(project, actor, 'propose', 'succeeded', 0, token)
    tickets.set(token, ticket)
    return {
      ...preview,
      review: token,
      expires,
      revision,
      proposed: ticket.proposed,
      dualControl: options.dualControl,
    }
  }
  function apply(actor, scope, data) {
    return serial(async () => {
      expire()
      const ticket = tickets.get(data.review)
      ensure(ticket, 'Unknown, expired or consumed review')
      const { desired, destroy, revision } = ticket
      ensure(ticket.actor === actor || ticket.proposed, 'Review belongs to another identity')
      if (options.dualControl)
        ensure(
          ticket.proposed && ticket.actor !== actor,
          'A different operator must approve this proposal',
        )
      ensure((current()?.n || 0) === revision, 'Deployment revision changed')
      if (data.root !== undefined)
        ensure(digest(data.root) === digest(desired?.root), 'Blueprint changed after review')
      if (data.inputs !== undefined)
        ensure(digest(data.inputs) === digest(desired?.inputs), 'Inputs changed after review')
      const { catalog, engine } = await load(destroy)
      ensure(ticket.policy === digest(catalog.policy), 'Project policy changed after review')
      const prune = data.prune === true
      if (destroy) {
        ensure(
          allowed(scope, 'destroy') && data.confirm === project,
          'Destroy permission and project confirmation required',
        )
        ensure(digest(await engine.status()) === ticket.review, 'Deployment changed. Review again.')
      } else if (ticket.changes.some((c) => c.operation === 'remove'))
        ensure(prune && allowed(scope, 'prune'), 'Prune permission and explicit approval required')
      const plan = destroy ? null : await compose(catalog, desired.root, desired.inputs, desired.lock)
      if (plan)
        ensure((await engine.plan(plan)).review === ticket.review, 'Deployment changed. Review again.')
      ensure(
        tickets.get(data.review) === ticket && ticket.expires > Date.now(),
        'Proposal expired or was rejected',
      )
      tickets.delete(data.review)
      return audit(actor, destroy ? 'destroy' : 'apply', ticket.actor + '@' + data.review, async () => {
        // A crash cannot reactivate the last desired revision over a partially applied one.
        log.pause(project, 'Deployment interrupted or incomplete')
        const result = destroy
          ? { removed: await engine.destroy() }
          : await engine.apply(plan, { review: ticket.review, prune })
        if (result.resources) result.resources = result.resources.map(({ directory, ...r }) => r)
        return { ...result, revision: log.save(project, actor, desired || null) }
      })
    })
  }
  async function handle(actor, scope, route, data) {
    switch (route) {
      case 'workspace': {
        const { catalog } = await load()
        const previous = current()
        const root = previous?.body?.root || validateManifest(await read(initial))
        return {
          root,
          packages: publicCatalog(catalog),
          sources: Object.keys(catalog.policy.sources),
          project,
          actor,
          permissions: scope.permissions,
          dualControl: options.dualControl,
          revision: previous?.n || 0,
          inputs: previous?.body?.inputs || {},
          canInvoke: scope.actions.length > 0,
        }
      }
      case 'check': {
        ensure(data.root?.kind === 'Blueprint', 'Choose a Blueprint')
        return validateManifest(data.root)
      }
      case 'history':
        return { paused: log.paused(project), revisions: log.history(project) }
      case 'audit':
        return log.trail(project, data.after)
      case 'metrics':
        return {
          operations: log.metrics(project),
          revision: current()?.n || 0,
          paused: !!log.paused(project),
        }
      case 'proposals':
        expire()
        return [...tickets]
          .filter(([, t]) => t.proposed)
          .map(([review, t]) => ({
            review,
            actor: t.actor,
            destroy: t.destroy,
            revision: t.revision,
            expires: t.expires,
            changes: t.changes,
            ...t.desired,
          }))
      case 'reject': {
        ensure(tickets.get(data.review)?.proposed, 'Proposal not found')
        tickets.delete(data.review)
        log.audit(project, actor, 'reject', 'succeeded', 0, data.review)
        return { rejected: true }
      }
      case 'plan':
        return review(actor, scope, data)
      case 'apply':
        return apply(actor, scope, data)
      case 'reconcile':
        return reconcile(actor)
      case 'events':
        return (await load(true)).engine.events(data.after)
      case 'status':
        return (await load(true)).engine.status()
      case 'actions':
        return (await (await load()).engine.actions()).filter((op) =>
          scope.actions.includes(actionKey(op)),
        )
      case 'invoke': {
        ensure(
          [data.id, data.port, data.action].every((k) => typeof k === 'string' && !k.includes('.')) &&
            scope.actions.includes(actionKey(data)),
          'Action denied',
        )
        return audit(actor, 'invoke', actionKey(data), async () => ({
          output: await (await load()).engine.invoke(data.id, data.port, data.action, data.input),
        }))
      }
    }
  }
  let timer,
    stopped = false,
    failures = 0
  function schedule() {
    if (!options.reconcileSeconds || stopped) return
    timer = setTimeout(
      async () => {
        try {
          if (current()?.body && !log.paused(project)) await reconcile('controller')
          failures = 0
        } catch {
          failures = Math.min(failures + 1, 5)
        }
        schedule()
      },
      options.reconcileSeconds * 1000 * 2 ** failures,
    )
    timer.unref()
  }
  schedule()
  return {
    handle,
    stop() {
      stopped = true
      clearTimeout(timer)
    },
  }
}

export async function hub(file) {
  const config = hubSchema.parse(await read(file))
  const base = dirname(resolve(file))
  const authenticate = await identityVerifier(config, base)
  const storage = resolve(base, config.storage)
  await mkdir(storage, { recursive: true, mode: 0o700 })
  const log = ledger(resolve(storage, 'control.sqlite'))
  const projects = new Map(
    Object.entries(config.projects).map(([id, options]) => [
      id,
      projectService(id, options, base, storage, log),
    ]),
  )
  const shutdown = () => {
    for (const p of projects.values()) p.stop()
    log.close()
  }
  try {
    const server = await listen({ ...config, base }, async (req, res, send) => {
      if (req.method === 'GET' && req.url === '/api/workspace') return send(200, { hub: true })
      if (req.method === 'GET' && (await asset(req.url, res))) return
      const account = await authenticate(req)
      if (!account) return send(401, { error: 'Valid access token required' })
      if (req.url === '/v1/projects' && req.method === 'GET')
        return send(200, {
          actor: account.id,
          projects: Object.keys(account.projects),
          grants: account.projects,
        })
      const match = /^\/v1\/projects\/([a-z][a-z0-9-]{0,47})\/([a-z]+)$/.exec(req.url)
      if (!match || !Object.hasOwn(permissions, match[2])) return send(404, { error: 'Unknown route' })
      const [, id, route] = match
      const scope = account.projects[id]
      if (!scope || !allowed(scope, permissions[route])) {
        if (projects.has(id)) log.audit(id, account.id, route, 'denied')
        return send(403, { error: 'Insufficient permission' })
      }
      if (
        req.method === 'GET' &&
        ![
          'workspace',
          'actions',
          'history',
          'status',
          'proposals',
          'metrics',
          'audit',
          'events',
        ].includes(route)
      )
        return send(405, { error: 'POST required' })
      const payload = req.method === 'POST' ? await jsonBody(req) : {}
      ensure(payload && typeof payload === 'object' && !Array.isArray(payload), 'Object body required')
      const result = await projects.get(id).handle(account.id, scope, route, payload)
      send(200, result)
    })
    server.once('close', shutdown)
    return server
  } catch (e) {
    shutdown()
    throw e
  }
}
