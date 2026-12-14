import { isDeepStrictEqual } from 'node:util'
import { resolveSuite, suiteInfo } from './suite-profiles.js'
import { ensure, MAX_BYTES } from './io.js'

const ref = (resource) => resource.package + '@' + resource.version
class ChecklistLimit extends Error {}

function withinBudget(bytes) {
  if (bytes > 2 * MAX_BYTES) throw new ChecklistLimit('Checklist too large')
}

// This is the unit of coverage for both planning and installation. Instances
// of one release can share a proof. Two ports with the same contract cannot.
export function requiredOutputs(resources) {
  const expected = new Map(),
    untestable = new Set(),
    components = new Map()
  for (const resource of resources) {
    const component = ref(resource)
    const previous = components.get(component)
    if (previous) {
      ensure(
        previous.provider === resource.provider &&
          isDeepStrictEqual(previous.provides, resource.provides),
        'Inconsistent component release',
      )
    } else components.set(component, resource)
    const ports = Object.entries(resource.provides)
    if (!ports.length) untestable.add(component)
    for (const [port, contract] of ports) {
      const key = component + '#' + port
      if (!expected.has(key)) {
        if (expected.size >= 256) throw new ChecklistLimit('More than 256 required checks')
        expected.set(key, {
          component,
          port,
          contract,
          provider: resource.provider,
          instances: [],
          exports: [],
        })
      }
      expected.get(key).instances.push(resource.id)
    }
  }
  return { expected, untestable: [...untestable].sort() }
}

export function checkedSize(report) {
  withinBudget(Buffer.byteLength(JSON.stringify(report)))
  return report
}

export function checkRequirements(catalog, graph, blueprint, mapping, trace) {
  const { expected, untestable } = requiredOutputs(graph.resources)
  const instances = new Map(graph.resources.map((r) => [r.id, ref(r)]))
  for (const [name, leaf] of Object.entries(graph.outputs)) {
    const row = expected.get(instances.get(leaf.id) + '#' + leaf.port)
    ensure(row?.contract === leaf.contract, 'Inconsistent root export')
    row.exports.push(name)
  }
  const suites = new Map()
  const profiles = new Map()
  let bytes = 0
  const outputs = [...expected.keys()].sort().map((key) => {
    const row = expected.get(key)
    const { contract } = row
    const cacheKey = catalog.policy?.behaviorSuites?.[contract]?.outputs ? key : contract
    if (!suites.has(cacheKey)) {
      const cap = catalog.packages.get(contract).manifest
      try {
        const { spec, suiteSource } = resolveSuite(catalog, contract, { profiles, target: key, trace })
        const info = suiteInfo(cap, spec)
        if (suiteSource && info.status === 'pending') info.suiteSource = suiteSource
        suites.set(cacheKey, info)
      } catch {
        suites.set(cacheKey, suiteInfo(cap, undefined, true))
      }
    }
    row.instances.sort()
    row.exports.sort()
    if (mapping) row.adapter = mapping[row.provider]
    Object.assign(row, suites.get(cacheKey))
    bytes += Buffer.byteLength(JSON.stringify(row))
    withinBudget(bytes)
    return row
  })
  return checkedSize({
    scope: 'evidence-checklist',
    blueprint,
    resources: graph.resources.length,
    expected: outputs.length,
    matched: 0,
    complete: false,
    executed: false,
    untestable,
    outputs,
  })
}

export function designChecks(catalog, graph, blueprint, trace) {
  try {
    return checkRequirements(catalog, graph, blueprint, undefined, trace)
  } catch (error) {
    // The optional projection must not prevent a previously valid export.
    if (error instanceof ChecklistLimit) return { unavailable: true }
    throw error
  }
}
