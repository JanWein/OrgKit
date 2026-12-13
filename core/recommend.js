import semver from 'semver'
import { z } from 'zod'
import { compose, compatible } from './compose.js'
import { configure } from './schema.js'
import { ensure, inspect, digest, MAX_BYTES } from './io.js'

const name = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const pkg = z.string().regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/)
const capability = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@[~^]?(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})$/,
  )
export const requirementsSchema = z.strictObject({
  apiVersion: z.literal('orgkit/requirements-v1'),
  title: z.string().min(1).max(80),
  needs: z.record(name, capability),
  outputSources: z.record(name, z.strictObject({ package: pkg, port: name })).optional(),
  allowedPublishers: z.array(name).min(1).max(100).optional(),
  allowedExecution: z
    .array(z.enum(['native', 'container', 'wasm', 'remote']))
    .min(1)
    .max(4)
    .optional(),
  exclude: z.array(pkg).max(64).default([]),
  prefer: z.array(pkg).max(32).default([]),
  requiredTraits: z
    .array(z.string().regex(/^[a-z][a-z0-9.-]{0,63}$/))
    .max(16)
    .default([]),
  maxResources: z.number().int().min(1).max(256).default(32),
  allowWorkflows: z.boolean().default(false),
  inputs: z.record(pkg, z.record(z.string(), z.unknown())).default({}),
})
const cmp = (a, b) => (a === b ? 0 : a < b ? -1 : 1)
const ref = (m) => m.name + '@' + m.version
const runner = (g) =>
  g.container ? 'container' : g.runner === 'remote' || g.runner === 'wasm' ? g.runner : 'native'
function permitted(r, name) {
  return (
    !r.exclude.includes(name) &&
    (!r.allowedPublishers || r.allowedPublishers.includes(name.split('/')[0]))
  )
}

// A bounded search over explicit port choices. The existing resolver always
// makes the final decision about nested contracts, flow rules and executable pins.
export async function recommend(catalog, requested, { preferred: existing, check } = {}) {
  const r = requirementsSchema.parse(inspect(requested))
  const needs = Object.entries(r.needs).sort(([a], [b]) => cmp(a, b))
  ensure(needs.length >= 1 && needs.length <= 10, 'Choose one to ten capabilities')
  ensure(Buffer.byteLength(JSON.stringify(r)) <= 65536, 'Requirements exceed 64 KiB')
  for (const label of Object.keys(r.outputSources || {}))
    ensure(Object.hasOwn(r.needs, label), 'Unknown output in outputSources · ' + label)
  const problems = new Set(),
    reports = [],
    explored = new Set()
  let budget = 2500,
    truncated = false
  const note = (text) => {
    if (problems.size < 20) problems.add(text.slice(0, 240))
  }
  const priority = (m) => (r.prefer.includes(m.name) ? r.prefer.indexOf(m.name) : r.prefer.length)
  const candidates = [...catalog.packages.values()]
    .map((e) => e.manifest)
    .filter((m) => ['Component', 'Blueprint'].includes(m.kind) && permitted(r, m.name))
    .sort(
      (a, b) =>
        priority(a) - priority(b) || cmp(a.name, b.name) || semver.rcompare(a.version, b.version),
    )
  const byContract = new Map()
  const byOutput = new Map()
  for (const m of candidates) {
    for (const [port, contract] of Object.entries(m.provides || {})) {
      const key = contract.split('@')[0]
      const source = m.name + '#' + port
      const offer = { m, port, contract }
      if (!byContract.has(key)) byContract.set(key, [])
      if (!byOutput.has(source)) byOutput.set(source, [])
      byContract.get(key).push(offer)
      byOutput.get(source).push(offer)
    }
  }
  function* satisfy(wanted, graph, path, source) {
    if (path.length > 20) {
      truncated = true
      note('Dependency depth limit reached')
      return
    }
    const choices = (source ? byOutput.get(source) : byContract.get(wanted.split('@')[0])) || []
    // Reuse a completed node before adding a new one. Pending ancestors never
    // enter the graph so an automatically created binding cannot form a cycle.
    for (const [id, m] of graph.done)
      for (const [port, contract] of Object.entries(m.provides || {})) {
        if (source && source !== m.name + '#' + port) continue
        if (compatible(wanted, contract)) {
          if (--budget < 0) {
            truncated = true
            return
          }
          yield { graph, link: id + '.' + port, contract }
          return
        }
      }
    let eligible = 0
    for (const { m, port, contract } of choices) {
      if (--budget < 0) {
        truncated = true
        return
      }
      if (!compatible(wanted, contract)) continue
      if (path.includes(m.name)) {
        note('Dependency cycle through ' + m.name)
        continue
      }
      if (graph.done.length + path.length >= Math.min(32, r.maxResources)) {
        note('Resource limit reached for ' + wanted)
        continue
      }
      const inputs = r.inputs[m.name]
      try {
        configure(m, inputs || {}, m.name)
      } catch {
        note(ref(m) + ' requires different inputs')
        continue
      }
      eligible++
      const slots = Object.entries(m.requires || {}).sort(([a], [b]) => cmp(a, b))
      function* bind(i, state, bindings) {
        if (truncated) return
        if (i === slots.length) {
          const id = 'n' + (state.done.length + 1)
          const node = { use: ref(m), ...(inputs ? { inputs } : {}), ...(i ? { bindings } : {}) }
          yield {
            graph: { nodes: { ...state.nodes, [id]: node }, done: [...state.done, [id, m]] },
            link: id + '.' + port,
            contract,
          }
          return
        }
        const [slot, requirement] = slots[i]
        for (const sub of satisfy(requirement, state, [...path, m.name])) {
          yield* bind(i + 1, sub.graph, { ...bindings, [slot]: sub.link })
          if (truncated) return
        }
      }
      yield* bind(0, graph, {})
      if (truncated) return
    }
    if (!eligible) note('No eligible implementation for ' + wanted + (source ? ' from ' + source : ''))
  }
  function* fill(i, state, provides, exports) {
    if (i === needs.length) {
      yield {
        apiVersion: 'orgkit/v1',
        name: 'workspace/proposal',
        version: '1.0.0',
        kind: 'Blueprint',
        title: r.title,
        nodes: state.nodes,
        provides,
        exports,
      }
      return
    }
    const [label, wanted] = needs[i]
    const pick = r.outputSources?.[label]
    const source = pick && pick.package + '#' + pick.port
    for (const selected of satisfy(wanted, state, [], source)) {
      yield* fill(
        i + 1,
        selected.graph,
        { ...provides, [label]: selected.contract },
        { ...exports, [label]: selected.link },
      )
      if (truncated) return
    }
  }
  for (const root of fill(0, { nodes: {}, done: [] }, {}, {})) {
    const id = digest(root)
    if (explored.has(id)) continue
    if (explored.size >= 64) {
      truncated = true
      break
    }
    explored.add(id)
    try {
      const plan = await compose(catalog, root, {}, undefined, existing)
      ensure(plan.steps.length <= r.maxResources, 'Too many resources after expanding nested blueprints')
      ensure(r.allowWorkflows || !plan.workflows.length, 'Workflow requires explicit opt-in')
      if (check) check(plan)
      const names = new Set()
      for (const request of Object.keys(plan.lock.selections)) {
        const name = request.split('@')[0]
        ensure(permitted(r, name), 'Excluded dependency ' + name)
        names.add(name)
      }
      const resources = plan.steps.map((s) => {
        const grant = catalog.policy.providers[s.provider]
        const mode = runner(grant)
        ensure(
          !r.allowedExecution || r.allowedExecution.includes(mode),
          s.package + ' needs ' + mode + ' execution',
        )
        const record = catalog.packages.get(s.package + '@' + s.version)
        const evidence = catalog.policy.traits?.[record.sha256]
        const traits = evidence?.pin === plan.lock.providers[s.provider] ? evidence.labels : []
        if (r.allowedPublishers && grant.origin)
          ensure(
            r.allowedPublishers.includes(grant.origin.namespace),
            'Excluded dependency ' + grant.origin.namespace,
          )
        for (const trait of r.requiredTraits)
          ensure(traits.includes(trait), s.package + ' lacks operator evidence for ' + trait)
        return {
          id: s.id,
          package: s.package,
          version: s.version,
          execution: mode,
          traits,
          release: record.sha256,
          pin: plan.lock.providers[s.provider],
          bindings: Object.fromEntries(
            Object.entries(s.bindings).map(([k, b]) => [k, b.id + '.' + b.port]),
          ),
        }
      })
      const preferred = [...new Set(r.prefer)].filter((name) => names.has(name))
      const report = {
        root,
        lock: plan.lock,
        resources,
        preferred,
        unmetPreferences: r.prefer.filter((name) => !names.has(name)),
        workflows: plan.workflows.length,
      }
      reports.push(report)
    } catch (e) {
      // Never expose filesystem paths or secret names in catalog diagnostics.
      const detail =
        /^(Excluded dependency |Too many resources |Workflow requires |[a-z0-9-]+\/[a-z0-9-]+ (?:needs |lacks operator evidence ))/.test(
          e.message,
        )
          ? e.message
          : 'Rejected by the resolver or operator policy'
      note(
        detail +
          ' · ' +
          Object.values(root.nodes)
            .map((n) => n.use)
            .join(', '),
      )
    }
  }
  reports.sort(
    (a, b) =>
      b.preferred.length - a.preferred.length ||
      a.resources.length - b.resources.length ||
      Object.keys(a.root.nodes).length - Object.keys(b.root.nodes).length,
  )
  const solutions = reports.slice(0, 5)
  const result = {
    solutions,
    diagnostics: [...problems],
    checked: explored.size,
    valid: reports.length,
    truncated,
  }
  ensure(
    Buffer.byteLength(JSON.stringify(result)) <= 4 * MAX_BYTES,
    'Narrow the requirements to reduce the response size',
  )
  return result
}
