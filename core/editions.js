// SPDX-License-Identifier: MIT
import { isDeepStrictEqual as equal } from 'node:util'
import { updateGraph } from './closure.js'
import { ensure } from './io.js'
import { compareDesigns, exposedRoute, indexGraph } from './update.js'

// Each side has already passed inspectEdition against its own recipient policy.
// Resolve only inside that archive. Merging catalogs could change the version
// of a parent contract selected from a compatible range.
function describe({ catalog, summary }) {
  const { root, adapters, sha256, policyDigest, bytes } = summary
  const part = summary.part === true
  const manifest = catalog.packages.get(root).manifest
  let graph
  try {
    graph = updateGraph(catalog, manifest, undefined, part)
  } catch {
    // Rechecking symbolic inputs can reveal private values in diagnostics.
    throw Error('Cannot resolve the signed design. Check inputs, ports, pins and workflows.')
  }
  const parentPorts = graph.parentPorts || {}
  ensure(equal(parentPorts, summary.parentPorts || {}), 'Parent contract selection changed')
  const refs = new Set([...graph.refs, ...adapters])
  for (const { ref } of Object.values(parentPorts)) refs.add(ref)
  const index = indexGraph(catalog, graph, refs)
  const releases = [...index.packages.values()]
  ensure(equal(releases, summary.releases), 'Transfer release selection changed')

  // Select fields explicitly. Internal traces contain fingerprints of values
  // and filters. No import destination or approval belongs in this report.
  const edition = {
    root,
    part,
    parentPorts,
    releases,
    adapters,
    sha256,
    policyDigest,
    bytes,
    parameters: graph.parameters.review(),
    provides: manifest.provides || {},
    exports: Object.fromEntries(index.exports),
    // An inner port can be called by path even when it is not exported
    // by the root. Follow it to its component or symbolic parent slot.
    aliases: Object.fromEntries(
      [...graph.aliases].flatMap(([leaf, names]) => names.map((name) => [name, leaf])),
    ),
    resources: graph.resources.map(
      ({ id, package: name, version, provider, bindings, requires, provides }) => ({
        id,
        ref: name + '@' + version,
        provider,
        bindings,
        requires,
        provides,
      }),
    ),
    workflows: graph.workflows.map((rule) => ({ name: rule.name, ...exposedRoute(rule) })),
    instances: [...index.instances].map(([id, ref]) => ({ id, ref })),
  }
  return { edition, index, manifest }
}

// Input contracts and defaults are compared privately. Even a field whose
// default is never overridden can affect the receiver's resulting design.
function surface({ edition, manifest }) {
  const supplied = new Set(edition.parameters)
  const required = new Set(manifest.inputs?.required)
  const inputs = new Map()
  for (const [key, schema] of Object.entries(manifest.inputs?.properties || {}))
    inputs.set(key, { schema, required: required.has(key), supplied: supplied.has(key) })
  return {
    inputs,
    parentPorts: new Map(Object.entries(edition.parentPorts)),
    provides: new Map(Object.entries(edition.provides)),
    // Compare the published alias as well as its resolved component port.
    exports: new Map(
      Object.entries(edition.exports).map(([key, target]) => [
        key,
        { alias: manifest.exports[key], target },
      ]),
    ),
  }
}

function delta(left, right, row) {
  const result = []
  for (const key of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    if (equal(left.get(key), right.get(key))) continue
    const operation = !left.has(key) ? 'add' : !right.has(key) ? 'remove' : 'change'
    result.push(row(key, operation, left.get(key), right.get(key)))
  }
  return result
}

function changes(left, right) {
  const diff = compareDesigns(left.index, right.index)
  const warnings = new Set(diff.warnings)
  const aliases = delta(
    new Map(Object.entries(left.edition.aliases)),
    new Map(Object.entries(right.edition.aliases)),
    (port, _, from, to) => ({
      port,
      ...(from && { before: from }),
      ...(to && { after: to }),
    }),
  )
  if (aliases.length) warnings.add('export-changed')
  if (aliases.some((entry) => entry.before)) warnings.add('route-changed')
  const before = surface(left)
  const after = surface(right)
  const fields = Object.keys(before).flatMap((section) =>
    delta(before[section], after[section], (key, operation) => ({ section, key, operation })),
  )
  if (fields.length) warnings.add('interface-changed')
  if (fields.some(({ section }) => section === 'parentPorts' || section === 'provides'))
    warnings.add('contract-changed')
  if (fields.some(({ section }) => section === 'exports')) warnings.add('export-changed')

  const signer = ({ index, edition }) => index.packages.get(edition.root).signer
  if (signer(left) !== signer(right)) warnings.add('signer-changed')
  const adapters = diff.releases
    .filter(({ kind }) => kind === 'Adapter')
    .map(({ ref, operation }) => ({ ref, operation }))
  if (adapters.length) warnings.add('adapter-changed')
  // An adapter may be replaced by a release under a different namespace.
  // The graph itself has no instance ID for these separate executables.
  const adapterKeys = ({ index, edition }) =>
    new Set(edition.adapters.map((ref) => index.packages.get(ref).signer))
  if (
    left.edition.adapters.length &&
    right.edition.adapters.length &&
    !equal(adapterKeys(left), adapterKeys(right))
  )
    warnings.add('signer-changed')
  const instances = delta(left.index.instances, right.index.instances, (id, operation, from, to) => ({
    id,
    operation,
    ...(from && { before: from }),
    ...(to && { after: to }),
  }))
  return { ...diff, aliases, interface: fields, adapters, instances, warnings: [...warnings].sort() }
}

export function describeEditions(candidate, previous) {
  const current = describe(candidate)
  if (previous === undefined) return { candidate: current.edition }
  const prior = describe(previous)
  ensure(
    prior.edition.part === current.edition.part,
    'Compare two full blueprints or two blueprint parts',
  )
  return { candidate: current.edition, previous: prior.edition, changes: changes(prior, current) }
}
