import { isDeepStrictEqual } from 'node:util'
import { readSuite, transformFixtures } from './behavior-suite.js'
import { digest, ensure, MAX_BYTES } from './io.js'
import { conform } from './schema.js'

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

function suiteInfo(cap) {
  const actions = cap.actions || {}
  const blank = {
    suite: null,
    caseCount: 0,
    fixtures: [],
    readActions: [],
    writeActions: Object.keys(actions)
      .filter((key) => actions[key].effect !== 'read')
      .sort(),
  }
  const spec = cap.metadata?.['orgkit.behavior']
  if (spec === undefined) return { ...blank, status: 'missing-suite' }
  try {
    const { cases } = readSuite(spec)
    const fixtures = new Set(),
      reads = new Set()
    function inspect(value, schema) {
      let deferred = false
      transformFixtures(value, (name) => {
        fixtures.add(name)
        deferred = true
      })
      // Fixture values and the test harness are available only at verification.
      if (schema && !deferred) conform(schema, value, 'Test vector')
    }
    for (const item of cases) {
      inspect(item.inputs)
      inspect(item.expected, cap.schema)
      for (const example of item.reads || []) {
        const action = actions[example.action]
        ensure(action?.effect === 'read', 'Expected read action')
        reads.add(example.action)
        inspect(example.input, action.input)
        inspect(example.expected, action.output)
      }
      for (const e of item.events || []) {
        ensure(Object.hasOwn(cap.events || {}, e.event), 'Unknown event')
        inspect(e.data, cap.events[e.event])
      }
    }
    return {
      ...blank,
      suite: digest(spec),
      caseCount: cases.length,
      fixtures: [...fixtures].sort(),
      readActions: [...reads].sort(),
      status: 'pending',
    }
  } catch {
    return { ...blank, status: 'invalid-suite' }
  }
}

export function checkedSize(report) {
  withinBudget(Buffer.byteLength(JSON.stringify(report)))
  return report
}

export function checkRequirements(catalog, graph, blueprint, mapping) {
  const { expected, untestable } = requiredOutputs(graph.resources)
  const instances = new Map(graph.resources.map((r) => [r.id, ref(r)]))
  for (const [name, leaf] of Object.entries(graph.outputs)) {
    const row = expected.get(instances.get(leaf.id) + '#' + leaf.port)
    ensure(row?.contract === leaf.contract, 'Inconsistent root export')
    row.exports.push(name)
  }
  const suites = new Map()
  let bytes = 0
  const outputs = [...expected.keys()].sort().map((key) => {
    const row = expected.get(key)
    const { contract } = row
    if (!suites.has(contract)) suites.set(contract, suiteInfo(catalog.packages.get(contract).manifest))
    row.instances.sort()
    row.exports.sort()
    if (mapping) row.adapter = mapping[row.provider]
    Object.assign(row, suites.get(contract))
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

export function designChecks(catalog, graph, blueprint) {
  try {
    return checkRequirements(catalog, graph, blueprint)
  } catch (error) {
    // The optional projection must not prevent a previously valid export.
    if (error instanceof ChecklistLimit) return { unavailable: true }
    throw error
  }
}
