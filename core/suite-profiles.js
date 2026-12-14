import { z } from 'zod'
import { behaviorSchema, id, readSuite, transformFixtures } from './behavior-suite.js'
import { digest, ensure } from './io.js'
import { dependencies } from './pins.js'
import { conform } from './schema.js'

// Optional metadata on a signed test Blueprint. Each key identifies the
// Blueprint export that a recipient can review and exercise.
export const suitesSchema = z.strictObject({
  apiVersion: z.literal('orgkit/suites-v1'),
  ports: z
    .record(id, behaviorSchema)
    .refine((ports) => Object.keys(ports).length >= 1 && Object.keys(ports).length <= 256)
    .meta({ minProperties: 1, maxProperties: 256 }),
})

const hex = /^[a-f0-9]{64}$/

function testBlueprint(catalog, ref) {
  const record = catalog.packages.get(ref)
  const root = record?.manifest
  ensure(
    root?.kind === 'Blueprint' &&
      root.name + '@' + root.version === ref &&
      hex.test(record.sha256) &&
      hex.test(record.signer) &&
      !Object.keys(root.requires || {}).length &&
      !Object.keys(root.workflows || {}).length,
    'Choose a signed test Blueprint without parent ports or workflows',
  )
  const pins = dependencies(root)
  ensure(pins, 'Pin the dependencies of the signed test Blueprint')
  const profile = root.metadata?.['orgkit.suites']
  ensure(
    profile &&
      Buffer.byteLength(JSON.stringify(profile)) <= 256 * 1024 &&
      suitesSchema.safeParse(profile).success,
    'Invalid or oversized test Blueprint suites',
  )
  return { record, pins, ports: profile.ports }
}

function boundSuite(catalog, test, port, contract) {
  const { record, pins, ports } = test
  const pin = pins.selections[contract]
  const cap = catalog.packages.get(contract)
  ensure(
    Object.hasOwn(ports, port) &&
      record.manifest.provides?.[port] === contract &&
      cap?.manifest.kind === 'Capability' &&
      pin &&
      pin.sha256 === cap.sha256 &&
      pin.signer === cap.signer &&
      pin.version === cap.manifest.version &&
      contract === cap.manifest.name + '@' + cap.manifest.version,
    'Test Blueprint must export the reviewed signed capability',
  )
  ensure(
    !Object.hasOwn(cap.manifest.metadata || {}, 'orgkit.behavior'),
    'Cannot replace an embedded behavior suite',
  )
  return ports[port]
}

// Follow an alias to the exact unit of coverage used for installation.
export function suiteTarget(graph, port, contract) {
  const leaf = graph.outputs[port]
  const component = leaf && graph.resources.find((r) => r.id === leaf.id)
  ensure(
    leaf?.contract === contract && component?.provides[leaf.port] === contract,
    'Unexpected test output',
  )
  return component.package + '@' + component.version + '#' + leaf.port
}

// Only intake's explicit operator selection can propose new assignments.
export function suiteBindings(catalog, refs, graphs, byOutput = false) {
  const result = {}
  let count = 0
  for (const harness of refs) {
    const test = testBlueprint(catalog, harness)
    const { signer, sha256, manifest } = test.record
    for (const port of Object.keys(test.ports).sort()) {
      ensure(++count <= 256, 'Too many approved behavior suites')
      const contract = manifest.provides?.[port]
      const spec = boundSuite(catalog, test, port, contract)
      const row = suiteInfo(catalog.packages.get(contract).manifest, spec)
      ensure(row.status === 'pending', 'Unusable signed test suite')
      const binding = { harness, port, sha256, signer }
      const target = graphs && suiteTarget(graphs.get(harness), port, contract)
      if (byOutput) {
        ensure(target, 'Missing test graph')
        const group = (result[contract] ??= { suite: row.suite, outputs: {} })
        ensure(row.suite === group.suite, 'Use identical vectors for one contract')
        ensure(!Object.hasOwn(group.outputs, target), 'Choose one test per component output')
        group.outputs[target] = binding
      } else {
        ensure(!Object.hasOwn(result, contract), 'Choose one test suite for each capability')
        result[contract] = binding
      }
    }
  }
  return result
}

// Never discover or select a default from third-party metadata. A stale
// approval must fail even when a different suite could satisfy the contract.
export function resolveSuite(catalog, contract, { profiles, target, trace } = {}) {
  const approval = catalog.policy?.behaviorSuites?.[contract]
  const cap = catalog.packages.get(contract)?.manifest
  if (!approval) return { spec: cap?.metadata?.['orgkit.behavior'] }
  const grouped = approval.outputs !== undefined
  const binding = grouped ? approval.outputs[target] : approval
  if (!binding) {
    ensure(
      !Object.hasOwn(cap.metadata || {}, 'orgkit.behavior'),
      'Cannot replace an embedded behavior suite',
    )
    return {}
  }
  const { harness, port, sha256, signer } = binding
  // Reuse a validated profile and graph only within this read of a catalog.
  const test = profiles?.get(harness) ?? testBlueprint(catalog, harness)
  profiles?.set(harness, test)
  ensure(
    test.record.sha256 === sha256 && test.record.signer === signer,
    'Approved test Blueprint changed',
  )
  const spec = boundSuite(catalog, test, port, contract)
  if (grouped) {
    ensure(digest(spec) === approval.suite, 'Approved test vectors changed')
    test.graph ??= trace(catalog, test.record.manifest)
    ensure(
      !test.graph.workflows.length && suiteTarget(test.graph, port, contract) === target,
      'Test output changed',
    )
    return { spec, suiteSource: { ...binding, target } }
  }
  return { spec, suiteSource: binding }
}

// Keep only assignments for test Blueprints and components on this host.
export function installedSuites(assignments, selected) {
  const result = {}
  for (const [contract, source] of Object.entries(assignments || {})) {
    if (!selected.has(contract)) continue
    if (!source.outputs) {
      if (selected.has(source.harness)) result[contract] = source
      continue
    }
    const outputs = Object.fromEntries(
      Object.entries(source.outputs).filter(
        ([target, binding]) => selected.has(target.split('#')[0]) && selected.has(binding.harness),
      ),
    )
    if (Object.keys(outputs).length) result[contract] = { suite: source.suite, outputs }
  }
  return result
}

export function suiteInfo(cap, spec, broken = false) {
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
  if (broken) return { ...blank, status: 'invalid-suite' }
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
