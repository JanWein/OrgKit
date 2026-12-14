import { resolve } from 'node:path'
import { separateBaseline } from './baseline.js'
import { updateGraph } from './closure.js'
import { intakeCatalog } from './intake-catalog.js'
import { adapterMappings, intakeSources, intakePolicy } from './intake-sources.js'
import { checkedDocument, digest, ensure, MAX_BYTES } from './io.js'
import { intakeIndexes } from './market.js'
import { dependencies, pinDraft, scopedSelection } from './pins.js'
import { releaseBindings } from './release-bindings.js'
import { validateManifest } from './schema.js'
import { materialize, transferSchema } from './transfer.js'

const refOf = (m) => m.name + '@' + m.version

// Follow references in verified manifests only. Keep walking independent
// branches after a refusal. A missing parent's own children remain unknown.
async function collect(root, load, issue) {
  let nodes = 1
  const selections = new Map()
  const providers = new Set()
  const links = new Map()
  async function visit(request, kinds, parents = [], scopes = []) {
    const parent = parents.at(-1)
    let pin
    try {
      pin = scopedSelection(scopes, request)
    } catch {
      return issue('invalid-pin', { ref: request, parent })
    }
    const manifest = await load(request, pin, kinds, parent)
    if (!manifest) return
    const ref = refOf(manifest)
    if (parents.includes(ref)) return issue('cycle', { ref, parent })
    if (parent) {
      if (selections.has(request) && selections.get(request) !== ref)
        return issue('selection-conflict', { ref: request, parent })
      selections.set(request, ref)
      ensure(selections.size <= 1024, 'Too many intake selections')
      links.set(parent + ' ' + request, { parent, request, selected: ref })
    }
    if (manifest.kind === 'Capability') return
    if (manifest.kind === 'Component') providers.add(manifest.provider)
    let own
    try {
      own = dependencies(manifest)
    } catch {
      return issue('invalid-pins', { ref })
    }
    const inherited = own ? [...scopes, own] : scopes
    const ancestors = [...parents, ref]
    nodes += Object.keys(manifest.nodes || {}).length
    ensure(nodes <= 256 && parents.length <= 24, 'Composition exceeds limits')
    for (const contract of new Set(Object.values(manifest.provides || {})))
      await visit(contract, ['Capability'], ancestors, inherited)
    for (const node of Object.values(manifest.nodes || {}))
      await visit(node.use, ['Component', 'Blueprint'], ancestors, inherited)
  }
  await visit(root, ['Blueprint'])
  return { providers, selections, links: [...links.values()] }
}

// Make a locally named parent instead of editing the publisher's manifest.
// Only root fields actually used by the child (or required by its input
// schema) need forwarding. An absent optional field must stay optional.
function makeDraft(catalog, root, identity) {
  const child = catalog.packages.get(root).manifest
  const [name, version] = identity.split('@')
  const fields = new Set(child.inputs?.required || [])
  for (const node of Object.values(child.nodes))
    for (const value of Object.values(node.inputs || {}))
      if (value && typeof value === 'object' && Object.hasOwn(value, '$input')) fields.add(value.$input)
  const inputs = Object.fromEntries([...fields].map((field) => [field, { $input: field }]))
  const provides = child.provides || {}
  const parent = validateManifest({
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name,
    version,
    title: name,
    ...(child.inputs && { inputs: child.inputs }),
    nodes: { imported: { use: root, ...(fields.size && { inputs }) } },
    provides,
    exports: Object.fromEntries(Object.keys(provides).map((port) => [port, 'imported.' + port])),
  })
  const graph = updateGraph(catalog, parent)
  const draft = pinDraft(catalog, parent, graph.selections)
  updateGraph(catalog, draft.manifest)
  return draft
}

async function readOperator({ anchors, policy, releases }) {
  ensure(!!anchors !== !!policy, 'Choose one intake configuration or operator policy')
  const config = anchors ? await intakeSources(anchors) : await intakePolicy(policy)
  if (releases !== undefined) {
    ensure(!Object.keys(config.adapters).length, 'Supply adapter mappings in one place')
    const parsed = adapterMappings.safeParse(await checkedDocument(releases, 'Adapter mappings'))
    ensure(parsed.success, 'Invalid adapter mappings')
    config.adapters = parsed.data
  }
  return config
}

export async function intake(options) {
  const { root, destination, indexes, review } = options
  const identity = options.as
  if (identity !== undefined)
    ensure(
      transferSchema.shape.root.safeParse(identity).success,
      'Choose an exact local draft name and version',
    )
  ensure(
    transferSchema.shape.root.safeParse(root).success && destination && indexes,
    'Choose an exact blueprint release, indexes and a new destination',
  )
  const target = resolve(destination)
  await separateBaseline([target])
  const config = await readOperator(options)
  const { snapshots, errors } = await intakeIndexes(indexes)
  const issues = []
  const issue = (code, fields = {}) => {
    ensure(issues.length < 1024, 'Too many intake issues')
    issues.push({ code, ...fields })
  }
  const { catalog, load, decisions } = intakeCatalog(config, snapshots, issue)
  const { providers: required, selections, links } = await collect(root, load, issue)
  // The discovery traversal cannot authorize a composition. The shared
  // graph checker must agree on every selection, input, binding and workflow.
  let graph
  if (!issues.length) {
    try {
      graph = updateGraph(catalog, catalog.packages.get(root).manifest)
      ensure(
        Object.keys(graph.selections).length === selections.size &&
          Object.entries(graph.selections).every(
            ([request, pin]) => selections.get(request) === request.split('@')[0] + '@' + pin.version,
          ),
        'Selection mismatch',
      )
    } catch {
      graph = undefined
      issue('invalid-composition', { ref: root })
    }
  }
  const providers = []
  const { adapters } = config
  for (const provider of [...required].sort()) {
    const release = adapters[provider]
    if (!release) {
      providers.push({ provider })
      issue('adapter-required', { provider })
      continue
    }
    // An adapter is a separate approval. Don't reach out to its registry
    // until the package graph is both fully trusted and structurally usable.
    const adapter = graph && (await load(release, undefined, ['Adapter']))
    providers.push({ provider, release, ...(adapter && { runner: adapter.runner }) })
  }
  if (graph)
    for (const provider of Object.keys(adapters).sort())
      if (!required.has(provider)) issue('adapter-unused', { provider })
  if (!issues.length && graph.resources.length) {
    try {
      releaseBindings(catalog, graph.selections, graph.resources, adapters, false)
    } catch {
      issue('invalid-adapter', { ref: root })
    }
  }
  let draft
  if (identity && !issues.length) {
    try {
      draft = makeDraft(catalog, root, identity)
    } catch {
      issue('draft-unavailable', { ref: identity })
    }
  }
  const releases = [...catalog.packages.keys()].sort().map((name) => {
    const { manifest, sha256, signer } = catalog.packages.get(name)
    return { name, kind: manifest.kind, sha256, signer }
  })
  for (const { namespace, expires } of decisions) {
    if (expires && Date.parse(expires) <= Date.now()) issue('publisher-expired', { namespace })
  }
  const summary = {
    scope: 'intake',
    root,
    destination: target,
    operatorDigest: digest(config),
    publishers: decisions,
    releases,
    links,
    resources:
      graph?.resources.map(({ id, package: pkg, version, provider }) => ({
        id,
        release: pkg + '@' + version,
        provider,
      })) || [],
    providers,
    ...(draft && { draft: { name: identity, sha256: draft.sha256, dependencies: draft.dependencies } }),
    issues,
    indexErrors: errors,
    providerGrantsAdded: 0,
    executed: false,
    ready: !issues.length,
  }
  ensure(Buffer.byteLength(JSON.stringify(summary)) <= 2 * MAX_BYTES, 'Intake report too large')
  if (!summary.ready) {
    ensure(review === undefined, 'Cannot approve an incomplete intake review')
    return summary
  }
  const result = { ...summary, review: digest(summary) }
  if (review === undefined) return result
  ensure(review === result.review, 'Intake review changed')
  // Recheck local trust and withdrawals after network reads. Write exactly
  // the bytes just verified, without any further downloads or grants.
  ensure(digest(await readOperator(options)) === summary.operatorDigest, 'Operator review changed')
  ensure(
    decisions.every((d) => Date.parse(d.expires) > Date.now()),
    'Expired intake review',
  )
  const output = await materialize(catalog, target, adapters, draft?.manifest)
  return { ...result, output }
}
