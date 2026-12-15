import { isDeepStrictEqual as equal } from 'node:util'
import semver from 'semver'
import { updateGraph } from './closure.js'
import { digest, ensure, inspect, MAX_BYTES, pretty, sha } from './io.js'
import { pinDraft } from './pins.js'
import { validateManifest } from './schema.js'

const exact = /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$/
const hash = /^[a-f0-9]{64}$/
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const union = (a, b) => [...new Set([...a.keys(), ...b.keys()])].sort()
const reference = (m) => m.name + '@' + m.version
const refOf = (item) => item.package + '@' + item.version

function signed(catalog, ref) {
  const record = catalog.packages.get(ref)
  ensure(
    record && reference(record.manifest) === ref && hash.test(record.signer) && hash.test(record.sha256),
    'Expected an exact release in the verified catalog',
  )
  return { ref, kind: record.manifest.kind, signer: record.signer, sha256: record.sha256 }
}

function resolveDesign(catalog, root, label, preferred) {
  ensure(!catalog.packages.has(reference(root)), 'Use a local draft with an unpublished name or version')
  let graph
  try {
    graph = updateGraph(catalog, root, preferred)
  } catch {
    // Schema diagnostics can include private literal values or field names.
    throw Error(
      label + ' design is invalid. Check releases, pins, inputs, bindings, exports and workflows.',
    )
  }
  return indexGraph(
    catalog,
    graph,
    [...graph.refs].filter((ref) => ref !== reference(root)),
  )
}

// Drafts omit the unpublished root. An archive includes its signed root,
// any parent contracts and every explicitly selected adapter.
export function indexGraph(catalog, graph, refs) {
  const packages = new Map()
  for (const ref of [...refs].sort()) packages.set(ref, signed(catalog, ref))
  return {
    instances: graph.instances,
    requests: graph.requests,
    selections: graph.selections,
    packages,
    resources: new Map(graph.resources.map((item) => [item.id, item])),
    workflows: new Map(graph.workflows.map((item) => [item.name, item])),
    exports: new Map(Object.entries(graph.outputs).map(([port, b]) => [port, b.id + '.' + b.port])),
    count: { resources: graph.resources.length, workflows: graph.workflows.length },
  }
}

// The same exact release must retain both its digest and signer across
// catalogs. New versions may use a newly trusted key and receive a warning.
function comparePackages(left, right, warnings) {
  const result = []
  const retained = []
  const signers = new Map()
  for (const [ref, item] of left) {
    const publisher = ref.split('/')[0]
    if (!signers.has(publisher)) signers.set(publisher, new Set())
    signers.get(publisher).add(item.signer)
  }
  for (const ref of union(left, right)) {
    const a = left.get(ref),
      b = right.get(ref)
    if (a && b) {
      ensure(equal(a, b), 'Release identity conflict between verified catalogs')
      retained.push(a)
      continue
    }
    const previous = signers.get(ref.split('/')[0])
    if (b && previous && !previous.has(b.signer)) warnings.add('signer-changed')
    const entry = a || b
    if (entry.kind === 'Capability') warnings.add('contract-changed')
    result.push({ ...entry, operation: a ? 'remove' : 'add' })
  }
  return { releases: result, retained }
}

function differences(left, right, key, select, fields) {
  const result = []
  for (const id of union(left, right)) {
    const a = left.get(id),
      b = right.get(id)
    const changed =
      a && b ? fields.filter(([_, read]) => !equal(read(a), read(b))).map(([name]) => name) : []
    if (a && b && !changed.length) continue
    result.push({
      [key]: id,
      operation: !a ? 'add' : !b ? 'remove' : 'change',
      ...(a ? { before: select(a) } : {}),
      ...(b ? { after: select(b) } : {}),
      fields: changed,
    })
  }
  return result
}

const resourceFields = [
  ['release', refOf],
  ['provider', (r) => r.provider],
  ['bindings', (r) => r.bindings],
  ['inputs', (r) => r.inputs],
  ['ports', (r) => [r.requires, r.provides]],
]
const workflowFields = ['on', 'invoke', 'source', 'target', 'approval', 'attempts', 'mapping', 'effect']
const routeFields = workflowFields.filter((f) => f !== 'mapping')
export const exposedRoute = (r) => Object.fromEntries(routeFields.map((key) => [key, r[key]]))

export function compareDesigns(left, right, updates) {
  const warnings = new Set()
  const { releases, retained } = comparePackages(left.packages, right.packages, warnings)
  const bindings = []
  const resources = differences(
    left.resources,
    right.resources,
    'id',
    (r) => ({ ref: refOf(r), provider: r.provider }),
    resourceFields,
  )
  const workflows = differences(
    left.workflows,
    right.workflows,
    'name',
    exposedRoute,
    workflowFields.map((key) => [key, (r) => r[key]]),
  )
  const affected = new Set(resources.map((r) => r.id))
  // A pair of complete releases has no unselected siblings to preserve.
  const indirect = (id) => updates !== undefined && !Object.hasOwn(updates, id.split('/')[0])
  for (const id of union(left.instances, right.instances)) {
    const from = left.instances.get(id),
      to = right.instances.get(id)
    if (from === to) continue
    if (indirect(id)) warnings.add('indirect-change')
    if (from && to && left.packages.get(from).signer !== right.packages.get(to).signer)
      warnings.add('signer-changed')
  }
  for (const { id, operation, fields } of resources) {
    if (operation === 'remove') warnings.add('resource-removed')
    if (fields.includes('provider')) warnings.add('provider-changed')
    if (fields.includes('ports')) warnings.add('contract-changed')
    if (fields.includes('bindings')) {
      const current = new Map(Object.entries(left.resources.get(id).bindings))
      const proposed = new Map(Object.entries(right.resources.get(id).bindings))
      const endpoint = (b) => b && b.id + '.' + b.port
      for (const slot of union(current, proposed)) {
        const before = endpoint(current.get(slot)),
          after = endpoint(proposed.get(slot))
        if (before !== after) {
          warnings.add('route-changed')
          bindings.push({ id, slot, ...(before ? { before } : {}), ...(after ? { after } : {}) })
        } else if (current.get(slot).contract !== proposed.get(slot).contract) {
          warnings.add('contract-changed')
        }
      }
    }
    if (indirect(id)) warnings.add('indirect-change')
  }
  const touched = new Set()
  for (const { name, before, after, fields } of workflows) {
    touched.add(name)
    if (before?.approval && !after?.approval) warnings.add('approval-removed')
    if (fields.some((f) => ['on', 'invoke', 'source', 'target', 'mapping'].includes(f)))
      warnings.add('route-changed')
  }
  for (const [name, flow] of right.workflows) {
    // An automatic workflow can be affected even if its route strings remain
    // identical, e.g. when a new release changes the implementation behind it.
    if (
      !flow.approval &&
      (touched.has(name) ||
        [flow.source, flow.target].some((route) => affected.has(route.split('.')[0])))
    )
      warnings.add('automatic-action')
  }
  const exports = []
  for (const port of union(left.exports, right.exports)) {
    const before = left.exports.get(port),
      after = right.exports.get(port)
    if (before !== after) exports.push({ port, ...(before && { before }), ...(after && { after }) })
  }
  if (exports.length) warnings.add('export-changed')
  return { releases, retained, resources, bindings, workflows, exports, warnings: [...warnings].sort() }
}

// A request can occur in more than one subtree, including in the branch being
// upgraded. The original selection wins if any unselected branch still uses it.
// The resolver rejects incompatible child pins. comparePackages also checks
// the original signer, which an operator lock alone would not capture.
function preserveSiblings(left, updates) {
  const selections = {}
  for (const [path, request] of left.requests)
    if (!Object.hasOwn(updates, path.split('/')[0])) selections[request] = left.selections[request]
  return { selections }
}

// Use only with a fresh review from this process. No catalog or credentials
// are serialized alongside the selected dependency identities.
export function stagedUpdate(root, { changes, pinned }) {
  const candidate = structuredClone(root)
  for (const { node, from, to } of changes) {
    ensure(candidate.nodes[node]?.use === from, 'Update selection changed')
    candidate.nodes[node].use = to
  }
  if (pinned) {
    candidate.metadata = {
      ...candidate.metadata,
      'orgkit.dependencies': structuredClone(pinned.dependencies),
    }
    ensure(sha(pretty(candidate)) === pinned.sha256, 'Pinned blueprint changed')
  }
  return candidate
}

// Compare the caller's draft under approved catalogs. Never consult a worker,
// local deployment, provider grant or installed adapter. A running lock may
// differ from the versions selected by this authoring operation.
export function reviewUpdate(catalog, data, prior = catalog) {
  const pin = data?.pin === true
  ensure(
    object(data) &&
      equal(Object.keys(data).sort(), pin ? ['pin', 'root', 'updates'] : ['root', 'updates']) &&
      object(data.updates) &&
      Object.keys(data.updates).length &&
      Object.keys(data.updates).length <= 100,
    'Expected a blueprint draft and a nonempty selection of updates',
  )
  ensure(Buffer.byteLength(JSON.stringify(inspect(data))) <= MAX_BYTES, 'Update request exceeds 1 MiB')
  const { root, updates } = data
  try {
    validateManifest(root)
  } catch {
    throw Error('Invalid blueprint draft')
  }
  ensure(
    root.kind === 'Blueprint' && (pin || !Object.hasOwn(root.metadata || {}, 'orgkit.dependencies')),
    'Use a local blueprint draft without release pins',
  )
  const changes = []
  for (const node of Object.keys(updates).sort()) {
    ensure(Object.hasOwn(root.nodes, node), 'Choose an existing top-level node')
    const from = root.nodes[node].use,
      to = updates[node]
    ensure(
      typeof to === 'string' && exact.test(from) && exact.test(to),
      'Choose exact current and candidate releases',
    )
    const [name, version] = from.split('@'),
      [next, upgrade] = to.split('@')
    ensure(
      name === next && semver.valid(upgrade) && semver.gt(upgrade, version),
      'Choose a newer version of the same package',
    )
    const { kind } = signed(prior, from)
    ensure(
      ['Component', 'Blueprint'].includes(kind) && signed(catalog, to).kind === kind,
      'Expected the same package kind',
    )
    changes.push({ node, from, to, kind })
  }
  const candidate = stagedUpdate(root, { changes })
  ensure(Buffer.byteLength(pretty(candidate)) <= MAX_BYTES, 'Updated draft exceeds 1 MiB')
  const left = resolveDesign(prior, root, 'Current')
  // Verify a previously pinned draft in full before replacing its root pins.
  // Pins inside a signed dependency are never removed or rewritten.
  const next = { ...candidate, metadata: { ...candidate.metadata } }
  delete next.metadata['orgkit.dependencies']
  const right = resolveDesign(
    catalog,
    next,
    'Candidate',
    pin ? preserveSiblings(left, updates) : undefined,
  )
  const report = {
    scope: 'update',
    executed: false,
    published: false,
    changes,
    before: left.count,
    after: right.count,
    ...compareDesigns(left, right, updates),
  }
  let reviewed = candidate
  if (pin) {
    const { manifest, sha256 } = pinDraft(catalog, candidate, right.selections)
    report.pinned = { sha256, dependencies: manifest.metadata['orgkit.dependencies'] }
    reviewed = manifest
  }
  ensure(Buffer.byteLength(JSON.stringify(report)) <= 2 * MAX_BYTES, 'Update report too large')
  // Include unchanged dependencies as well as both complete drafts. A stale
  // review must fail even when the visible structural differences look alike.
  const review = digest([root, reviewed, report])
  return { ...report, review }
}
