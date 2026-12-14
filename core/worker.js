import { resolve, dirname } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { storageLease } from './artifacts.js'
import { authorize, checkCheckpointSource, checkComponent, compatible } from './compose.js'
import { digest, ensure, exclusive, optional, read, write, MAX_BYTES } from './io.js'
import { listen, bearer, secret, matches, jsonBody } from './http.js'
import { workerCatalog, executionPin } from './registry.js'
import { configure, conform, conformSnapshot } from './schema.js'
import { loadPolicy, separateBaseline } from './baseline.js'
import { executeLocal } from './execute.js'
import { workerSchema } from './config.js'
import { accessTokens } from './access.js'
import { workerMigration } from './migration-routes.js'
import { workerBinding } from './connections.js'
import { checkpointed, sourceGrant, validSourceOperation } from './checkpoints.js'

const empty = (obj) =>
  obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length === 0

async function checkRequest(base, policy, grant, message) {
  const { request: r, provider, packageDigest, contracts } = message
  checkComponent(policy, grant, r.package, r.version, packageDigest)
  if (r.op === 'destroy' || r.op === 'check-destroy' || r.op === 'status') return
  const selections = Object.fromEntries(
    Object.entries({ ...contracts, [r.package + '@' + r.version]: packageDigest }).map(
      ([ref, sha256]) => [ref, { version: ref.split('@')[1], sha256 }],
    ),
  )
  const catalog = await workerCatalog(base, policy, selections)
  const record = catalog.packages.get(r.package + '@' + r.version)
  ensure(
    record?.sha256 === packageDigest && record?.manifest.provider === provider,
    'Worker package mismatch',
  )
  const m = record.manifest
  const contract = (ref) => {
    const cap = catalog.packages.get(ref)
    ensure(
      cap && cap.manifest.kind === 'Capability' && cap.sha256 === contracts?.[ref],
      'Worker contract mismatch',
    )
    return cap.manifest
  }
  if (checkpointed(grant, r.package)) {
    for (const ref of Object.values(m.provides || {})) contract(ref)
    checkCheckpointSource(catalog, grant, {
      id: r.id,
      package: r.package,
      bindings: m.requires || {},
      provides: m.provides,
    })
  }
  if (r.op === 'snapshot' || r.op === 'check-migration' || Object.hasOwn(r, 'migration')) {
    const data = r.migration || r
    ensure(
      typeof data.port === 'string' &&
        typeof data.contract === 'string' &&
        m.provides?.[data.port] === data.contract &&
        grant.migrate?.includes(data.contract),
      'Worker migration denied',
    )
    const cap = contract(data.contract)
    if (r.op !== 'apply') return cap
    ensure(
      Object.keys(data).every((k) => ['port', 'contract', 'snapshot'].includes(k)),
      'Unexpected migration field',
    )
    conformSnapshot(cap, data.snapshot)
  }
  if (r.op === 'invoke') {
    const cap = contract(m.provides?.[r.port])
    const action = cap.actions?.[r.action]
    ensure(action && grant.actions?.includes(cap.name + '#' + r.action), 'Worker action denied')
    conform(action.input, r.input, 'Worker action input')
    return
  }
  ensure(r.op === 'apply' && r.inputs && r.dependencies, 'Invalid worker operation')
  configure(m, r.inputs, r.id)
  ensure(
    Object.keys(m.requires || {}).length === Object.keys(r.dependencies).length,
    'Unexpected dependency',
  )
  for (const [slot, ref] of Object.entries(m.requires || {})) {
    const bound = message.bindings?.[slot]
    ensure(bound && compatible(ref, bound), 'Worker incompatible dependency ' + slot)
    if (grant.flows)
      ensure(
        grant.flows.some((ref) => compatible(ref, bound)),
        'Worker data flow denied',
      )
    conform(contract(bound).schema, r.dependencies[slot], slot)
  }
}

async function workerClients(config, base) {
  const clients = new Map()
  const identities = new Map()
  const verify = config.jwt && (await accessTokens(config.jwt, base, '15m'))
  const revoked = config.jwt?.revoked && resolve(base, config.jwt.revoked)
  for (const [id, c] of Object.entries(config.clients)) {
    if (c.subject) {
      const key = JSON.stringify([c.subject, c.clientId])
      ensure(verify && !identities.has(key), 'Missing worker JWT configuration or duplicate workload')
      identities.set(key, { id, policy: resolve(base, c.policy), workload: true })
      continue
    }
    const token = secret(c.tokenEnv)
    ensure(/^[a-z][a-z0-9-]{0,47}$/.test(id) && !clients.has(digest(token)), 'Invalid worker client')
    clients.set(digest(token), { id, token, policy: resolve(base, c.policy) })
  }
  return async (req) => {
    const token = bearer(req)
    if (!token) return
    const local = clients.get(digest(token))
    if (local && matches(local.token, token)) return local
    if (!verify) return
    try {
      const p = await verify(token)
      if (
        p.aud !== config.jwt.audience ||
        typeof p.jti !== 'string' ||
        !p.jti ||
        typeof p.scope !== 'string' ||
        !p.scope.split(' ').includes('orgkit:execute') ||
        p.exp <= p.iat ||
        p.exp - p.iat > 900
      )
        return
      const client = identities.get(JSON.stringify([p.sub, p.client_id]))
      if (!client) return
      if (revoked) {
        const ids = await read(revoked)
        if (
          !Array.isArray(ids) ||
          !ids.every((id) => typeof id === 'string' && id.length > 0) ||
          ids.includes(p.jti)
        )
          return
      }
      return client
    } catch {
      return
    }
  }
}

export async function worker(file) {
  const config = workerSchema.parse(await read(file)),
    base = dirname(resolve(file))
  ensure(config.apiVersion === 'orgkit/worker-v1', 'Expected worker-v1 configuration')
  const authenticate = await workerClients(config, base)
  const workspace = resolve(base, config.storage)
  await separateBaseline([workspace], true)
  await mkdir(workspace, { recursive: true, mode: 0o700 })
  const lease = await storageLease(resolve(workspace, '.orgkit-worker.sqlite'))
  try {
    const server = await listen({ ...config, base }, async (req, res, send) => {
      if (req.url !== '/v1/execute' || req.method !== 'POST')
        return send(404, { error: 'Unknown route' })
      const client = await authenticate(req)
      if (!client) return send(401, { error: 'Worker authentication required' })
      const message = await jsonBody(req, 2 * MAX_BYTES)
      if (client.workload ? message.workerClient !== client.id : message.workerClient !== undefined)
        return send(403, { error: 'Worker identity mismatch' })
      const { provider, request: r, instance, sha256 } = message
      ensure(
        r?.apiVersion === 'orgkit/provider-v1' &&
          typeof r.id === 'string' &&
          /^[a-z][a-z0-9-]{0,47}(\/[a-z][a-z0-9-]{0,47}){0,23}$/.test(r.id) &&
          typeof r.package === 'string' &&
          /^[a-f0-9-]{36}$/.test(instance),
        'Invalid worker request',
      )
      const fields = {
        apply: [
          'previousVersion',
          'inputs',
          'dependencies',
          'migration',
          'operationId',
          'priorOperationId',
          'migrationPin',
        ],
        snapshot: ['port', 'contract', 'migrationPin'],
        'check-migration': ['port', 'contract', 'migrationPin'],
        invoke: ['port', 'action', 'input', 'delivery'],
        destroy: [],
        'check-destroy': [],
        status: [],
      }
      ensure(
        Object.hasOwn(fields, r.op) &&
          Object.keys(r).every((k) =>
            ['apiVersion', 'id', 'package', 'version', 'op', ...fields[r.op]].includes(k),
          ),
        'Unexpected operation or request field',
      )
      const policy = await loadPolicy(client.policy)
      const grant = await authorize({ base: dirname(client.policy), policy }, provider, r.package, r.id)
      const checkpoint = checkpointed(grant, r.package)
      if (r.op === 'apply') {
        ensure(checkpoint === Object.hasOwn(r, 'priorOperationId'), 'Worker checkpoint grant mismatch')
        if (checkpoint)
          ensure(
            validSourceOperation(r) &&
              empty(r.dependencies) &&
              (message.bindings === undefined || empty(message.bindings)),
            'Invalid worker checkpoint request',
          )
      }
      if (r.operationId !== undefined)
        ensure(
          typeof r.operationId === 'string' &&
            /^[a-f0-9-]{36}$/.test(r.operationId) &&
            grant.durableApply?.includes(r.package),
          'Worker durable apply denied',
        )
      ensure(grant.runner !== 'remote' && grant.sha256 === sha256, 'Worker provider mismatch')
      ensure(message.destination === grant.destination, 'Worker destination mismatch')
      ensure(message.connection === grant.connection, 'Worker connection mismatch')
      if (grant.inventory || message.workerPin || grant.connection || checkpoint)
        ensure(
          message.workerPin ===
            workerBinding(executionPin(policy.providers[provider]), grant.connection),
          'Worker execution pin mismatch',
        )
      const migrating =
        r.op === 'check-migration' || r.op === 'snapshot' || Object.hasOwn(r, 'migration')
      ensure(!checkpoint || !migrating, 'Worker checkpoint source cannot migrate')
      ensure(
        migrating || (!Object.hasOwn(message, 'migrationRoute') && !Object.hasOwn(r, 'migrationPin')),
        'Unexpected migration route',
      )
      const side = migrating && workerMigration(grant, message)
      const snapshotContract = await checkRequest(dirname(client.policy), policy, grant, message)
      // Old workers reject this field. Keep it outside the provider protocol.
      delete r.migrationPin
      const key = digest([client.id, instance, provider, r.package, r.id])
      const dir = resolve(workspace, key)
      const file = resolve(workspace, '.orgkit-component-' + key + '.json')
      if (r.op === 'check-migration') {
        await bindComponent(file, dirname(client.policy), policy, message, side)
        return send(200, { ok: true, checked: 'migration', route: digest(message.migrationRoute) })
      }
      const result = await exclusive(resolve(dir, '.operation.lock'), async () => {
        const pending = await bindComponent(
          file,
          dirname(client.policy),
          policy,
          message,
          side,
          checkpoint && sourceGrant(grant),
        )
        if (r.op === 'check-destroy') return { ok: true, checked: 'destroy' }
        const result = await executeLocal(grant, r, dir)
        if (pending) {
          pending.checkpoint.pending = false
          await write(file, pending)
        }
        return result
      })
      if (r.op === 'snapshot') {
        conformSnapshot(snapshotContract, result.snapshot)
        if (side === 'target') return send(200, { ok: true, snapshotDigest: digest(result.snapshot) })
        return send(200, { ok: true, snapshot: result.snapshot })
      }
      return send(200, result)
    })
    server.once('close', () => lease.close())
    return server
  } catch (e) {
    lease.close()
    throw e
  }
}

async function bindComponent(
  file,
  base,
  policy,
  { request: r, provider, packageDigest, connection },
  side,
  checkpointPin,
) {
  const prior = await optional(file).catch(() => {
    throw new Error('Unreadable worker component binding')
  })
  if (prior !== undefined && (checkpointPin || prior?.checkpoint !== undefined))
    ensure(
      checkpointPin &&
        prior?.checkpoint?.pin === checkpointPin &&
        prior.version === r.version &&
        prior.packageDigest === packageDigest,
      'Worker checkpoint binding mismatch',
    )
  if (side) {
    // Preflight is read-only. Repeat the check under the operation lock on use.
    const fresh = side === 'target' && r.op !== 'snapshot' && prior === undefined
    ensure(
      fresh ||
        (prior?.version === r.version &&
          prior?.packageDigest === packageDigest &&
          prior?.connection === connection),
      'Worker migration binding mismatch',
    )
    if (r.op !== 'apply') return
  }
  if (prior !== undefined || r.op !== 'apply')
    ensure(prior?.connection === connection, 'Worker connection binding mismatch')
  if (r.op === 'apply') {
    // Record the verified target before the first effect, including partial applies.
    ensure(typeof r.version === 'string', 'Invalid worker component version')
    const binding = { version: r.version, packageDigest, ...(connection ? { connection } : {}) }
    if (!checkpointPin) return write(file, binding)
    // Keep only the latest request fingerprint. A failed operation may be
    // retried verbatim but cannot become the predecessor of a new operation.
    const last = prior?.checkpoint
    const request = digest(r)
    if (last?.operationId === r.operationId) {
      ensure(last.request === request, 'Changed worker checkpoint retry')
      return last.pending ? prior : undefined
    }
    ensure(
      last
        ? last.pending === false && last.operationId === r.priorOperationId
        : r.priorOperationId === null,
      'Worker checkpoint predecessor mismatch',
    )
    binding.checkpoint = { pin: checkpointPin, operationId: r.operationId, request, pending: true }
    await write(file, binding)
    return binding
  }
  if (prior !== undefined) {
    ensure(
      typeof prior?.version === 'string' &&
        prior.version === r.version &&
        typeof prior.packageDigest === 'string' &&
        prior.packageDigest === packageDigest,
      'Worker component binding mismatch',
    )
    return
  }
  // Legacy resources have no binding. Invoke and snapshot already checked the catalog.
  const source = policy.sources[r.package.split('/')[0]]
  if (!source?.revoked?.length || r.op === 'invoke' || r.op === 'snapshot') return
  ensure(typeof r.version === 'string', 'Missing worker component version')
  const ref = r.package + '@' + r.version
  if (source.snapshot?.[ref] === packageDigest) return
  const catalog = await workerCatalog(base, policy, {
    [ref]: { version: r.version, sha256: packageDigest },
  })
  const record = catalog.packages.get(ref)
  ensure(
    record?.sha256 === packageDigest && record?.manifest.provider === provider,
    'Worker package mismatch',
  )
}
