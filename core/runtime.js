import { randomUUID } from 'node:crypto'
import { executeLocal } from './execute.js'
import { request } from './http.js'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, ensure, exclusive, optional, write } from './io.js'
import { authorize, checkComponent, workerCredential } from './compose.js'
import { conform, conformSnapshot } from './schema.js'
import { PendingDelivery, routeBindings } from './delivery.js'
import { migrationRoute } from './migration-routes.js'
import { workerBinding } from './connections.js'
import { blockedSources } from './workflows.js'
import {
  checkObservation,
  checkStoredCheckpoint,
  sourceGrant,
  holdPendingInputs,
  checkpointed,
  reviewCheckpoint,
  sourcePin,
} from './checkpoints.js'

// Use the very same aliases and effective read/write classification for a
// projected Hub plan and for actions on the resulting stored deployment.
function* grantedActions(catalog, grant, resource, stored) {
  for (const [port, contract] of Object.entries(resource.provides)) {
    const record = catalog.packages.get(contract)
    ensure(
      record && (!stored || record.sha256 === resource.contracts[contract]),
      'Unknown or changed contract',
    )
    for (const [action, spec] of Object.entries(record.manifest.actions || {})) {
      const rule = record.manifest.name + '#' + action
      if (!grant.actions?.includes(rule)) continue
      const read = spec.effect !== 'write' && grant.readOnly?.includes(rule)
      const operation = { contract, action, ...spec, effect: read ? 'read' : 'write' }
      yield { id: resource.id, port, ...operation }
      for (const a of resource.aliases || [])
        if (a.target === port) yield { id: a.id, port: a.port, ...operation }
    }
  }
}

export function plannedActions(catalog, steps) {
  const actions = new Map()
  for (const step of steps) {
    const grant = catalog.policy.providers[step.provider]
    for (const { id, port, action, effect } of grantedActions(catalog, grant, step, false)) {
      actions.set([id, port, action].join('.'), effect)
    }
  }
  return actions
}

// Check the selected connection again for every stored resource, including
// offline status, migration, pruning and destruction. Removing the map is
// a binding change too, even if a global credential would now be available.
async function authorizeResource(catalog, r) {
  const grant = await authorize(catalog, r.provider, r.package, r.id)
  ensure(
    grant.connection === r.connection && !(grant.connection && r.storageId),
    'Connection changed for ' + r.id,
  )
  return grant
}

const remoteAddress = (grant) =>
  grant?.runner === 'remote'
    ? digest(grant.workerClient ? [grant.endpoint, grant.workerClient] : grant.endpoint)
    : null
const resourceKey = (s) => digest([s.id, s.package, s.provider])
const storageKey = (s) => s.localInstance || resourceKey({ ...s, id: s.storageId || s.id })
function storedDigest(r) {
  const remote = r.remote?.packageDigest
  ensure(
    r.packageDigest === undefined || remote === undefined || r.packageDigest === remote,
    'Conflicting component digests',
  )
  return r.packageDigest ?? remote
}
function checkStoredComponent(policy, grant, r) {
  const hash = storedDigest(r)
  checkComponent(policy, grant, r.package, r.version, hash)
  return hash
}
function matchResource(plan, resources, s) {
  const current = resources.find((r) => r.key === resourceKey(s))
  const prior = plan.moves?.[s.id]
  const from = prior && resources.find((r) => r.id === prior)
  if (from)
    ensure(
      !current && from.provider === s.provider && from.package === s.package,
      'Ambiguous or incompatible resource move',
    )
  return from || current
}
function transferSource(catalog, resources, s) {
  if (!s.transfer) return
  const old = resources.filter((r) => r.id === s.id && r.key !== resourceKey(s))
  if (!old.length) return
  const ref = s.provides[s.transfer]
  ensure(
    old.length === 1 &&
      old[0].phase === 'ready' &&
      old[0].provides[s.transfer] === ref &&
      old[0].contracts[ref] === catalog.packages.get(ref).sha256,
    'Incompatible migration source',
  )
  for (const r of [s, old[0]])
    ensure(
      catalog.policy.providers[r.provider]?.migrate?.includes(ref),
      'Migration permission required for ' + ref,
    )
  return old[0]
}
const revision = (catalog, s) =>
  digest([
    s,
    catalog.packages.get(s.package + '@' + s.version).sha256,
    catalog.policy.providers[s.provider].sha256,
    catalog.policy.providers[s.provider].inventory,
    catalog.policy.providers[s.provider].container,
    ...(catalog.policy.providers[s.provider].destination ||
    catalog.policy.providers[s.provider].workerPin
      ? [
          catalog.policy.providers[s.provider].destination,
          catalog.policy.providers[s.provider].workerPin,
        ]
      : []),
    remoteAddress(catalog.policy.providers[s.provider]),
    Object.values(s.provides).map((ref) => catalog.packages.get(ref).sha256),
  ])
async function preview(catalog, plan, resources) {
  // An operation may replay saved events even after its dependencies change.
  // Bind the journal to the concrete endpoints behind the same workflow rules.
  const routeDigest = plan.workflows?.length ? digest([...routeBindings(plan, catalog)]) : undefined
  const checkpointPlan = plan.steps.some((step) => step.checkpointSource)
    ? digest([plan.lock, plan.steps, plan.workflows, plan.moves, plan.outputs])
    : undefined
  const current = new Map(resources.map((r) => [r.key, r]))
  const changed = new Set()
  const changes = []
  for (const s of plan.steps) {
    // Recheck even a previously composed plan before journaling a pending
    // resource or invoking a provider for an earlier step.
    const record = catalog.packages.get(s.package + '@' + s.version)
    ensure(record?.manifest.provider === s.provider, 'Unavailable component or provider ' + s.package)
    const grant = await authorizeResource(catalog, s)
    ensure(plan.lock.connections?.[s.id] === s.connection, 'Connection changed for ' + s.id)
    checkComponent(catalog.policy, grant, s.package, s.version, record.sha256)
    const before = matchResource(plan, resources, s)
    const checkpoint = reviewCheckpoint(catalog, grant, s, before, plan.moves, checkpointPlan)
    if (before) {
      storedDigest(before)
      ensure(
        before.connection === s.connection &&
          !(s.connection && (before.id !== s.id || before.storageId)),
        'Connection changed for ' + s.id + '. Restore the previous connection or migrate explicitly.',
      )
    }
    if (before?.operationId) {
      ensure(
        s.durableApply &&
          before.revision === revision(catalog, s) &&
          before.workflowDigest === digest(plan.workflows),
        'Finish interrupted delivery with the previous plan before changing it',
      )
      ensure(
        !routeDigest || before.routeDigest !== undefined,
        'Legacy workflow journal lacks route bindings. Finish with the previous version and plan before upgrading.',
      )
      ensure(
        before.routeDigest === routeDigest,
        'Finish interrupted delivery with the previous plan before changing its routes',
      )
    }
    const source = transferSource(catalog, resources, s)
    let route
    if (source) {
      // The snapshot may use an adapter that is absent from the new composition.
      const prior = await authorizeResource(catalog, source)
      checkStoredCheckpoint(source, prior)
      ensure(!source.checkpoint, 'Cannot transfer a checkpoint source')
      const sourceDigest = checkStoredComponent(catalog.policy, prior, source)
      route = migrationRoute(catalog, source, s, sourceDigest)
      current.delete(source.key)
    }
    // Check consent before any earlier step runs or the source is exported.
    // Pending legacy transfers must also finish under their original terms.
    if (before?.transferDigest)
      ensure(
        before.migrationPin === (route && digest(route)),
        'Migration route changed during recovery. Restore the reviewed route before retrying.',
      )
    if (before) current.delete(before.key)
    if (before?.storageId || before?.id !== s.id) {
      const storage = before ? storageKey(before) : resourceKey(s)
      ensure(
        !resources.some((r) => r !== before && storageKey(r) === storage),
        'Storage identity collision',
      )
      ensure(!plan.steps.some((p) => p !== s && resourceKey(p) === storage), 'Move would reuse storage')
    }
    const changedInput = Object.values(s.bindings).some((link) => changed.has(link.id))
    const update = before?.phase !== 'ready' || before.revision !== revision(catalog, s) || changedInput
    if (update) changed.add(s.id)
    changes.push({
      id: s.id,
      package: s.package,
      version: s.version,
      ...(catalog.policy.providers[s.provider].connections?.[s.id]?.destination
        ? { destination: grant.destination }
        : {}),
      ...(checkpoint && { checkpoint }),
      ...(source
        ? {
            from: source.package,
            ...(route && { migrationRoute: route }),
            retained: true,
            port: s.transfer,
            contract: s.provides[s.transfer],
            separateSnapshot: !!catalog.packages.get(s.provides[s.transfer]).manifest.metadata?.[
              'orgkit.snapshot'
            ],
          }
        : before && before.id !== s.id
          ? { from: before.id }
          : {}),
      operation: source
        ? 'transfer'
        : before && before.id !== s.id
          ? 'move'
          : !before
            ? 'create'
            : update
              ? 'update'
              : 'check',
    })
  }
  const removed = [...current.values()].reverse()
  for (const r of removed) {
    ensure(!r.checkpointPlan, 'Finish the previous plan before removing an unfinished checkpoint source')
    changes.push({
      id: r.id,
      package: r.package,
      version: r.version,
      operation: 'remove',
      retained: !!catalog.policy.providers[r.provider]?.retainOnPrune?.includes(r.package),
    })
  }
  const reviewed = [plan, resources, changes]
  if (routeDigest) reviewed.push(routeDigest)
  return { changes, removed, routeDigest, checkpointPlan, review: digest(reviewed) }
}

export function runtime(catalog, directory, subscriptions) {
  const file = resolve(directory, 'state.json')
  async function load() {
    const state = await optional(file, { apiVersion: 'orgkit/state-v1', resources: [] })
    ensure(
      state.apiVersion === 'orgkit/state-v1' && Array.isArray(state.resources),
      'Invalid deployment state',
    )
    const seen = new Set()
    for (const r of state.resources) {
      ensure(
        r.key === resourceKey(r) && !seen.has(r.key),
        'Invalid or duplicate resource identity in state',
      )
      ensure(
        r.localInstance === undefined || /^[a-f0-9]{64}$/.test(r.localInstance),
        'Invalid local instance',
      )
      ensure(
        (r.remote?.address ?? null) === remoteAddress(catalog.policy.providers[r.provider]),
        'Provider location changed for ' +
          r.id +
          '. Restore the previous endpoint or migrate explicitly.',
      )
      seen.add(r.key)
    }
    return state.resources
  }
  const save = (resources) => write(file, { apiVersion: 'orgkit/state-v1', resources })
  const serialized = (fn) =>
    exclusive(resolve(directory, 'operation.lock'), async () => fn(await load()))

  async function run(r, op, body = {}, route) {
    try {
      const grant = await authorizeResource(catalog, r)
      const packageDigest = checkStoredComponent(catalog.policy, grant, r)
      if (op === 'apply' || op === 'invoke' || op === 'status') checkStoredCheckpoint(r, grant)
      if (op === 'snapshot') ensure(!checkpointed(grant, r.package), 'Checkpoint sources cannot migrate')
      const payload = {
        apiVersion: 'orgkit/provider-v1',
        op,
        id: r.storageId || r.id,
        package: r.package,
        version: r.version,
        ...body,
      }
      let result
      if (grant.runner === 'remote') {
        result = await request(
          grant.endpoint,
          await workerCredential(catalog.base, grant),
          {
            // Legacy workers reject migrationPin on the inner request.
            request: route ? { ...payload, migrationPin: digest(route) } : payload,
            ...(route && { migrationRoute: route }),
            workerClient: grant.workerClient,
            provider: r.provider,
            instance: r.remote.instance,
            sha256: grant.sha256,
            destination: grant.destination,
            workerPin: workerBinding(grant.workerPin, grant.connection),
            connection: grant.connection,
            packageDigest,
            contracts: { ...r.contracts, ...r.remote.dependencies },
            bindings: r.remote.bindings,
          },
          25000,
        )
        ensure(result?.ok === true, 'Remote provider failed')
        if (op === 'check-migration')
          ensure(
            result.checked === 'migration' && result.route === digest(route),
            'Worker migration preflight required',
          )
        if (op === 'check-destroy') ensure(result.checked === 'destroy', 'Worker preflight required')
      } else {
        ensure(
          op !== 'check-destroy' && op !== 'check-migration',
          'Remote worker required for preflight',
        )
        const dir = resolve(directory, 'resources', storageKey(r))
        await mkdir(dir, { recursive: true, mode: 0o700 })
        result = await executeLocal(grant, payload, dir)
      }
      return Object.hasOwn(result, 'pending') ? new PendingDelivery(payload, result) : result
    } catch (e) {
      throw new Error(r.id + ' ' + op + ': ' + e.message)
    }
  }
  // Check every scoped worker before any provider sees data or a pending
  // record can be written. The worker repeats its checks on the actual calls.
  async function preflightTransfers(plan, resources, changes) {
    const transfers = new Map()
    for (const [index, s] of plan.steps.entries()) {
      const route = changes[index].migrationRoute
      if (!route) continue
      const { port, contract } = route
      const source = transferSource(catalog, resources, s)
      if (source.remote) await run(source, 'check-migration', { port, contract }, route)
      let instance
      if (catalog.policy.providers[s.provider].runner === 'remote') {
        const before = matchResource(plan, resources, s)
        instance = before?.remote?.instance ?? randomUUID()
        const target = {
          ...s,
          packageDigest: route.toSha256,
          contracts: { [contract]: route.contractSha256 },
          remote: { instance },
        }
        await run(target, 'check-migration', { port, contract }, route)
      }
      transfers.set(s.id, { route, instance })
    }
    return transfers
  }
  async function checkRemovals(targets, prune = false) {
    const remote = []
    for (const r of targets) {
      const grant = await authorizeResource(catalog, r)
      // Protected pruning only archives the record. Explicit destroy still executes code.
      if (prune && grant.retainOnPrune?.includes(r.package)) continue
      checkStoredComponent(catalog.policy, grant, r)
      if (
        grant.runner === 'remote' &&
        (grant.connection || process.env.ORGKIT_REVOCATIONS !== undefined)
      )
        remote.push(r)
    }
    // Guarded deployments require a supporting worker. Never downgrade a
    // failed check to execution. The worker checks again on actual destroy.
    for (const r of remote) await run(r, 'check-destroy')
  }
  async function retain(r) {
    const file = resolve(directory, 'retained.json')
    const archive = await optional(file, [])
    if (!archive.some((entry) => digest(r) === digest(entry))) await write(file, [...archive, r])
  }
  async function remove(resources, targets, prune = false) {
    const removed = []
    for (const r of targets) {
      if (prune && catalog.policy.providers[r.provider]?.retainOnPrune?.includes(r.package))
        await retain(r)
      else await run(r, 'destroy')
      resources.splice(resources.indexOf(r), 1)
      await save(resources)
      removed.push(r.id)
    }
    return removed
  }
  function ready(r) {
    r.phase = 'ready'
    delete r.previousVersion
    delete r.operationId
    delete r.workflowDigest
    delete r.routeDigest
    delete r.transferDigest
    delete r.migrationPin
    delete r.priorOperationId
    delete r.observation
    delete r.nextReceipt
    delete r.checkpointPlan
  }
  function report(r, result) {
    return {
      id: r.id,
      status: 'ready',
      ...(r.remote
        ? { location: 'remote' }
        : { directory: resolve(directory, 'resources', storageKey(r)) }),
      summary: result.summary,
    }
  }
  async function verifyReceipts(resources) {
    if (resources.some((r) => r.checkpoint || r.checkpointPlan))
      (await import('./events.js')).checkSourceReceipts(directory, resources)
  }
  async function allowedActions(r) {
    const grant = await authorizeResource(catalog, r)
    checkStoredComponent(catalog.policy, grant, r)
    checkStoredCheckpoint(r, grant)
    const actions = [...grantedActions(catalog, grant, r, true)]
    if (r.checkpoint)
      ensure(
        actions.every((a) => a.effect === 'read'),
        'Checkpoint source cannot execute writes',
      )
    return actions
  }
  return {
    async plan(plan) {
      const resources = await load()
      await verifyReceipts(resources)
      const { changes, review, removed } = await preview(catalog, plan, resources)
      await checkRemovals(removed, true)
      return { ...plan, changes, review }
    },
    apply(plan, { prune = false, review, beforeApply, reconcile = false } = {}) {
      return serialized(async (resources) => {
        ensure(!plan.workflows?.length || subscriptions, 'Deploy workflows through an authorized Hub')
        await verifyReceipts(resources)
        const proposed = await preview(catalog, plan, resources)
        const deferred = []
        const blocked =
          reconcile && proposed.checkpointPlan
            ? blockedSources(directory, plan.steps, plan.workflows || [])
            : new Set()
        if (reconcile && proposed.checkpointPlan) {
          holdPendingInputs(blocked, plan.steps, resources)
          ensure(
            !proposed.changes.some((c) => c.checkpoint === 'start'),
            'Missing active source checkpoint. Restore paired stores.',
          )
          ensure(
            !review &&
              !prune &&
              !beforeApply &&
              !proposed.changes.some((c) => ['remove', 'move', 'transfer'].includes(c.operation)),
            'Reconcile only an active checkpoint plan',
          )
        }
        if (proposed.changes.some((c) => ['move', 'transfer'].includes(c.operation)))
          ensure(review, 'Migration requires reviewed approval')
        if (review) ensure(review === proposed.review, 'Deployment changed. Review the plan again.')
        ensure(prune || !proposed.removed.length, 'Removals require --prune after reviewing plan')
        await checkRemovals(proposed.removed, prune)
        const transfers = await preflightTransfers(plan, resources, proposed.changes)
        // The Hub must keep the original workflow routes live on refusal.
        if (beforeApply) await beforeApply()
        const outputs = new Map(),
          reports = [],
          ordered = []
        const retired = await optional(resolve(directory, 'retained.json'), [])
        for (const s of plan.steps) {
          const key = resourceKey(s)
          const existing = matchResource(plan, resources, s)
          const source = transferSource(catalog, resources, s)
          const scoped = transfers.get(s.id)
          const held = s.checkpointSource && existing?.checkpoint && (!reconcile || blocked.has(s.id))
          if (held) {
            // Reviewed changes, recovery and unfinished subscriptions must all
            // see the last confirmed input. Its event batch is already committed.
            const { operationId, priorOperationId, previousVersion } = existing.checkpoint
            const result = await run(existing, 'apply', {
              previousVersion,
              operationId,
              priorOperationId,
              inputs: s.inputs,
              dependencies: {},
            })
            checkObservation(s.id, existing.checkpoint, result)
            const item = { ...existing }
            if (s.aliases) item.aliases = s.aliases
            else delete item.aliases
            item.revision = revision(catalog, s)
            resources[resources.indexOf(existing)] = item
            outputs.set(s.id, result.outputs)
            ordered.push(item)
            reports.push(report(item, result))
            continue
          }
          let migration
          if (source) {
            const port = s.transfer,
              contract = s.provides[port]
            const { snapshot } = await run(source, 'snapshot', { port, contract }, scoped?.route)
            conformSnapshot(catalog.packages.get(contract).manifest, snapshot)
            migration = { port, contract, snapshot }
          }
          // A retry must import the same source data. Keep only a fingerprint
          // in the deployment journal, never the private snapshot itself.
          const transferDigest =
            migration && digest([source.key, migration, ...(scoped ? [scoped.route] : [])])
          if (existing?.transferDigest)
            ensure(
              existing.transferDigest === transferDigest,
              'Migration source changed during recovery. Restore the reviewed source before retrying.',
            )
          const deps = Object.fromEntries(
            Object.entries(s.bindings).map(([k, b]) => [k, outputs.get(b.id)[b.port]]),
          )
          const previousVersion =
            existing?.phase === 'pending' ? existing.previousVersion : (existing?.version ?? null)
          const r = {
            key,
            id: s.id,
            ...(s.aliases ? { aliases: s.aliases } : {}),
            ...(existing && (existing.storageId || existing.id !== s.id)
              ? { storageId: existing.storageId || existing.id }
              : {}),
            package: s.package,
            packageDigest: catalog.packages.get(s.package + '@' + s.version).sha256,
            provider: s.provider,
            ...(s.connection ? { connection: s.connection } : {}),
            version: s.version,
            previousVersion,
            revision: revision(catalog, s),
            phase: 'pending',
            provides: s.provides,
            contracts: Object.fromEntries(
              Object.values(s.provides).map((ref) => [ref, catalog.packages.get(ref).sha256]),
            ),
          }
          const address = remoteAddress(catalog.policy.providers[s.provider])
          if (transferDigest) r.transferDigest = transferDigest
          if (scoped) r.migrationPin = digest(scoped.route)
          if (s.durableApply) {
            r.operationId = existing?.operationId || randomUUID()
            r.workflowDigest = digest(plan.workflows)
            if (proposed.routeDigest) r.routeDigest = proposed.routeDigest
          }
          if (s.checkpointSource) {
            const grant = await authorizeResource(catalog, s)
            r.sourcePin = sourcePin(catalog, grant, s)
            r.sourceGrant = sourceGrant(grant)
            r.sourceStream = existing?.sourceStream ?? randomUUID()
            if (existing?.sourceReceipt) r.sourceReceipt = existing.sourceReceipt
            r.checkpointPlan = proposed.checkpointPlan
            r.priorOperationId = existing?.operationId
              ? existing.priorOperationId
              : (existing?.checkpoint?.operationId ?? null)
            if (existing?.observation) r.observation = existing.observation
            if (existing?.nextReceipt) r.nextReceipt = existing.nextReceipt
          }
          if (!address && existing?.localInstance) r.localInstance = existing.localInstance
          if (!address && !existing && retired.some((old) => storageKey(old) === key))
            r.localInstance = digest([key, randomUUID()])
          if (address) {
            const bindings = Object.fromEntries(
              Object.entries(s.bindings).map(([k, b]) => [k, b.contract]),
            )
            r.remote = {
              address,
              instance: scoped?.instance ?? existing?.remote?.instance ?? randomUUID(),
              bindings,
              packageDigest: catalog.packages.get(s.package + '@' + s.version).sha256,
              dependencies: Object.fromEntries(
                Object.values(bindings).map((ref) => [ref, catalog.packages.get(ref).sha256]),
              ),
            }
          }
          if (existing) resources.splice(resources.indexOf(existing), 1, r)
          else resources.push(r)
          // Journal before side effects so interrupted creates can be retried or destroyed.
          await save(resources)
          const result = await run(
            r,
            'apply',
            {
              previousVersion,
              ...(r.operationId ? { operationId: r.operationId } : {}),
              ...(s.checkpointSource ? { priorOperationId: r.priorOperationId } : {}),
              inputs: s.inputs,
              dependencies: deps,
              ...(migration ? { migration } : {}),
            },
            scoped?.route,
          )
          const values = result.outputs
          ensure(
            values && typeof values === 'object' && !Array.isArray(values),
            s.id + ' must return outputs',
          )
          for (const k of Object.keys(values))
            ensure(Object.hasOwn(s.provides, k), s.id + ': undeclared output ' + k)
          for (const [port, contract] of Object.entries(s.provides)) {
            ensure(Object.hasOwn(values, port), s.id + ': missing output ' + port)
            conform(catalog.packages.get(contract).manifest.schema, values[port], s.id + '.' + port)
          }
          // Do not publish an event or queue work from an unverified copy.
          if (source) {
            const copied = await run(
              r,
              'snapshot',
              {
                port: migration.port,
                contract: migration.contract,
              },
              scoped?.route,
            )
            // A scoped receiving worker validates the local readback and
            // returns its digest. It need not export the target's private data.
            const remoteDigest = !!(scoped && r.remote)
            if (!remoteDigest)
              conformSnapshot(catalog.packages.get(migration.contract).manifest, copied.snapshot)
            const actual = remoteDigest ? copied.snapshotDigest : digest(copied.snapshot)
            ensure(actual === digest(migration.snapshot), 'Migration verification failed')
          }
          if (s.checkpointSource) {
            // Hold the ID across failures in *later* components. Its event
            // becomes actionable only when all consumers observed this value.
            r.observation = checkObservation(s.id, r, result)
            const events = result.events === undefined ? [] : result.events
            const { validateBatch, eventFingerprint } = await import('./events.js')
            validateBatch(catalog, r, events)
            r.nextReceipt = eventFingerprint(r, events, plan.workflows)
            await save(resources)
            deferred.push({ r, events })
          } else {
            if (result.events !== undefined || r.operationId)
              (await import('./events.js')).emit(
                directory,
                catalog,
                r,
                result.events === undefined ? [] : result.events,
                plan.workflows,
                r.operationId,
              )
            if (source) {
              await retain(source)
              resources.splice(resources.indexOf(source), 1)
            }
            ready(r)
            await save(resources)
          }
          ordered.push(r)
          outputs.set(s.id, values)
          reports.push(report(r, result))
        }
        await remove(resources, proposed.removed, true)
        for (const { r, events } of deferred) {
          const { previousVersion, operationId, priorOperationId, observation } = r
          ;(await import('./events.js')).emit(directory, catalog, r, events, plan.workflows, operationId)
          r.sourceReceipt = r.nextReceipt
          r.checkpoint = { previousVersion, operationId, priorOperationId, observation }
          ready(r)
        }
        // One atomic file replacement confirms all outstanding source IDs.
        if (proposed.checkpointPlan || ordered.some((r, i) => r !== resources[i])) await save(ordered)
        return {
          resources: reports,
          changes: proposed.changes,
          outputs: Object.fromEntries(
            Object.entries(plan.outputs).map(([name, b]) => [name, outputs.get(b.id)[b.port]]),
          ),
        }
      })
    },
    status() {
      return serialized(async (resources) => {
        const results = []
        for (const r of resources) {
          const { id, version, phase } = r
          try {
            const result = await run(r, 'status')
            results.push({
              id,
              version,
              phase,
              healthy: result.healthy === true && phase === 'ready',
              summary: result.summary,
            })
          } catch (e) {
            results.push({ id, version, phase, healthy: false, error: e.message })
          }
        }
        return results
      })
    },
    destroy({ beforeRemove } = {}) {
      return serialized(async (resources) => {
        await checkRemovals(resources)
        // Keep the same resource set locked from authorization through the first side effect.
        if (beforeRemove) await beforeRemove()
        return remove(resources, [...resources].reverse())
      })
    },
    events(after = 0) {
      return serialized(async () => (await import('./events.js')).events(directory, after))
    },
    actions() {
      return serialized(async (resources) => {
        const available = []
        for (const r of resources) {
          if (r.phase === 'ready' && resources.filter((other) => other.id === r.id).length === 1)
            available.push(...(await allowedActions(r)))
        }
        return available
      })
    },
    invoke(id, port, action, input, delivery) {
      return serialized(async (resources) => {
        const matches = resources.filter(
          (r) => r.id === id || r.aliases?.some((a) => a.id === id && a.port === port),
        )
        const r = matches[0]
        ensure(matches.length === 1 && r.phase === 'ready', 'Expected one ready resource at ' + id)
        if (r.checkpoint) await verifyReceipts([r])
        const spec = (await allowedActions(r)).find(
          (op) => op.id === id && op.action === action && op.port === port,
        )
        ensure(spec, 'Action denied: ' + port + '.' + action)
        conform(spec.input, input, 'Action input')
        const target = r.aliases?.find((a) => a.id === id && a.port === port)?.target || port
        const result = await run(r, 'invoke', {
          port: target,
          action,
          input,
          ...(delivery ? { delivery } : {}),
        })
        if (result instanceof PendingDelivery) return result
        ensure(Object.hasOwn(result, 'output'), 'Missing action output')
        conform(spec.output, result.output, 'Action output')
        if (r.checkpoint)
          ensure(
            result.events === undefined || (Array.isArray(result.events) && !result.events.length),
            'Checkpoint reads cannot emit events',
          )
        if (result.events !== undefined)
          (await import('./events.js')).emit(
            directory,
            catalog,
            r,
            result.events,
            delivery ? [] : subscriptions,
          )
        return result.output
      })
    },
  }
}
