import { randomUUID } from 'node:crypto'
import { executeLocal } from './execute.js'
import { request, secret } from './http.js'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest, ensure, exclusive, optional, write } from './io.js'
import { authorize } from './compose.js'
import { conform } from './schema.js'

const remoteAddress = (grant) => (grant?.runner === 'remote' ? digest(grant.endpoint) : null)
const resourceKey = (s) => digest([s.id, s.package, s.provider])
const revision = (catalog, s) =>
  digest([
    s,
    catalog.packages.get(s.package + '@' + s.version).sha256,
    catalog.policy.providers[s.provider].sha256,
    remoteAddress(catalog.policy.providers[s.provider]),
    Object.values(s.provides).map((ref) => catalog.packages.get(ref).sha256),
  ])
function preview(catalog, plan, resources) {
  const current = new Map(resources.map((r) => [r.key, r]))
  const changed = new Set()
  const changes = plan.steps.map((s) => {
    const before = current.get(resourceKey(s))
    current.delete(resourceKey(s))
    const changedInput = Object.values(s.bindings).some((link) => changed.has(link.id))
    const update = before?.phase !== 'ready' || before.revision !== revision(catalog, s) || changedInput
    if (update) changed.add(s.id)
    return {
      id: s.id,
      package: s.package,
      version: s.version,
      operation: !before ? 'create' : update ? 'update' : 'check',
    }
  })
  const removed = [...current.values()].reverse()
  for (const r of removed)
    changes.push({ id: r.id, package: r.package, version: r.version, operation: 'remove' })
  return { changes, removed, review: digest([plan, resources]) }
}

export function runtime(catalog, directory) {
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

  async function run(r, op, body = {}) {
    try {
      const grant = await authorize(catalog, r.provider, r.package)
      const payload = {
        apiVersion: 'orgkit/provider-v1',
        op,
        id: r.id,
        package: r.package,
        version: r.version,
        ...body,
      }
      if (grant.runner === 'remote') {
        const result = await request(
          grant.endpoint,
          secret(grant.tokenEnv),
          {
            request: payload,
            provider: r.provider,
            instance: r.remote.instance,
            sha256: grant.sha256,
            packageDigest: r.remote.packageDigest,
            contracts: { ...r.contracts, ...r.remote.dependencies },
            bindings: r.remote.bindings,
          },
          25000,
        )
        ensure(result?.ok === true, 'Remote provider failed')
        return result
      }
      const dir = resolve(directory, 'resources', r.key)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      return await executeLocal(grant, payload, dir)
    } catch (e) {
      throw new Error(r.id + ' ' + op + ': ' + e.message)
    }
  }
  async function checkRemovals(targets) {
    for (const r of targets) await authorize(catalog, r.provider, r.package)
  }
  async function remove(resources, targets) {
    const removed = []
    for (const r of targets) {
      await run(r, 'destroy')
      resources.splice(resources.indexOf(r), 1)
      await save(resources)
      removed.push(r.id)
    }
    return removed
  }
  async function allowedActions(r) {
    const grant = await authorize(catalog, r.provider, r.package)
    const allowed = []
    for (const [port, contract] of Object.entries(r.provides)) {
      const record = catalog.packages.get(contract)
      ensure(record && record.sha256 === r.contracts[contract], 'Unknown or changed contract')
      for (const [action, spec] of Object.entries(record.manifest.actions || {})) {
        if (grant.actions?.includes(record.manifest.name + '#' + action)) {
          allowed.push({ id: r.id, port, contract, action, ...spec })
        }
      }
    }
    return allowed
  }
  return {
    async plan(plan) {
      const { changes, review, removed } = preview(catalog, plan, await load())
      await checkRemovals(removed)
      return { ...plan, changes, review }
    },
    apply(plan, { prune = false, review } = {}) {
      return serialized(async (resources) => {
        const proposed = preview(catalog, plan, resources)
        if (review) ensure(review === proposed.review, 'Deployment changed. Review the plan again.')
        ensure(prune || !proposed.removed.length, 'Removals require --prune after reviewing plan')
        await checkRemovals(proposed.removed)
        const outputs = new Map(),
          reports = [],
          ordered = []
        for (const s of plan.steps) {
          const key = resourceKey(s)
          const existing = resources.find((r) => r.key === key)
          const deps = Object.fromEntries(
            Object.entries(s.bindings).map(([k, b]) => [k, outputs.get(b.id)[b.port]]),
          )
          const previousVersion =
            existing?.phase === 'pending' ? existing.previousVersion : (existing?.version ?? null)
          const r = {
            key,
            id: s.id,
            package: s.package,
            provider: s.provider,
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
          if (address) {
            const bindings = Object.fromEntries(
              Object.entries(s.bindings).map(([k, b]) => [k, b.contract]),
            )
            r.remote = {
              address,
              instance: existing?.remote?.instance ?? randomUUID(),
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
          const result = await run(r, 'apply', { previousVersion, inputs: s.inputs, dependencies: deps })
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
          if (result.events !== undefined && (!Array.isArray(result.events) || result.events.length))
            (await import('./events.js')).emit(directory, catalog, r, result.events)
          r.phase = 'ready'
          delete r.previousVersion
          await save(resources)
          ordered.push(r)
          outputs.set(s.id, values)
          reports.push({
            id: s.id,
            status: r.phase,
            ...(r.remote
              ? { location: 'remote' }
              : { directory: resolve(directory, 'resources', r.key) }),
            summary: result.summary,
          })
        }
        await remove(resources, proposed.removed)
        if (ordered.some((r, i) => r !== resources[i])) await save(ordered)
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
    destroy() {
      return serialized(async (resources) => {
        await checkRemovals(resources)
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
    invoke(id, port, action, input) {
      return serialized(async (resources) => {
        const matches = resources.filter((r) => r.id === id)
        const r = matches[0]
        ensure(matches.length === 1 && r.phase === 'ready', 'Expected one ready resource at ' + id)
        const spec = (await allowedActions(r)).find((op) => op.action === action && op.port === port)
        ensure(spec, 'Action denied: ' + port + '.' + action)
        conform(spec.input, input, 'Action input')
        const result = await run(r, 'invoke', { port, action, input })
        ensure(Object.hasOwn(result, 'output'), 'Missing action output')
        conform(spec.output, result.output, 'Action output')
        if (result.events !== undefined)
          (await import('./events.js')).emit(directory, catalog, r, result.events)
        return result.output
      })
    },
  }
}
