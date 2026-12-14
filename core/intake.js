import { resolve } from 'node:path'
import { separateBaseline } from './baseline.js'
import { makeDraft, partGraph, portContracts, updateGraph } from './closure.js'
import { intakeCatalog } from './intake-catalog.js'
import { adapterMappings, intakeSources, intakePolicy } from './intake-sources.js'
import { checkedDocument, digest, ensure, MAX_BYTES } from './io.js'
import { intakeIndexes } from './market.js'
import { dependencies, scopedSelection } from './pins.js'
import { releaseBindings } from './release-bindings.js'
import { suiteBindings } from './suite-profiles.js'
import { materialize, transferSchema } from './transfer.js'

const refOf = (m) => m.name + '@' + m.version

// Follow references in verified manifests only. Keep walking independent
// branches after a refusal. A missing parent's own children remain unknown.
async function collect(root, load, issue, mode) {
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
    if (mode === 'suite' && !parent && !own) return issue('invalid-suite', { ref })
    const inherited = own ? [...scopes, own] : scopes
    const ancestors = [...parents, ref]
    nodes += Object.keys(manifest.nodes || {}).length
    ensure(nodes <= 256 && parents.length <= 24, 'Composition exceeds limits')
    for (const contract of new Set(Object.values(manifest.provides || {})))
      await visit(contract, ['Capability'], ancestors, inherited)
    for (const node of Object.values(manifest.nodes || {}))
      await visit(node.use, ['Component', 'Blueprint'], ancestors, inherited)
  }
  await visit(root, mode === 'authoring' ? ['Capability', 'Component', 'Blueprint'] : ['Blueprint'])
  return { providers, selections, links: [...links.values()] }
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

// A contributor can request several independent starting releases. Resolve
// the signed edges in each blueprint's own scope. Recheck every graph against
// the final union so an added release cannot change an earlier selection.
async function authoring(roots, catalog, load, issues, issue) {
  const links = []
  const plans = []
  for (const root of roots) {
    const { selections, links: edges } = await collect(root, load, issue, 'authoring')
    const source = catalog.packages.get(root)?.manifest
    if (!source) continue
    // The same nested request may have two different enclosing pins.
    // Preserve each root's resolution in the reviewed statement.
    const scoped = new Map(edges.map((edge) => [edge.parent + ' ' + edge.request, edge]))
    // An open part has no parent to supply these contracts yet. They are
    // selected independently of the dependency pins inside the part.
    for (const request of new Set(Object.values(source.requires || {}))) {
      const offer = await load(request, undefined, ['Capability'], root)
      if (offer) scoped.set(root + ' ' + request, { parent: root, request, selected: refOf(offer) })
    }
    ensure(links.length + scoped.size <= 4096, 'Too many authoring links')
    for (const edge of scoped.values()) links.push({ root, ...edge })
    plans.push({ root, source, selections, scoped })
  }
  function verify() {
    const interfaces = []
    for (const { root, source, selections, scoped } of plans) {
      try {
        const { kind } = source
        const requires = portContracts(catalog, source.requires)
        const provides = portContracts(catalog, source.provides)
        for (const { request, ref } of [...Object.values(requires), ...Object.values(provides)])
          ensure(scoped.get(root + ' ' + request)?.selected === ref, 'Contract selection changed')
        if (kind === 'Blueprint') {
          const graph = Object.keys(requires).length
            ? partGraph(catalog, source)
            : updateGraph(catalog, source)
          checkSelections(graph, selections)
        }
        interfaces.push({ ref: root, kind, requires, provides })
      } catch {
        issue('invalid-composition', { ref: root })
      }
    }
    return interfaces
  }
  return { links, interfaces: issues.length ? [] : verify(), verify }
}

function checkSelections(graph, selections) {
  ensure(
    Object.keys(graph.selections).length === selections.size &&
      Object.entries(graph.selections).every(
        ([request, pin]) => selections.get(request) === request.split('@')[0] + '@' + pin.version,
      ),
    'Selection mismatch',
  )
}

async function deployment(root, identity, config, catalog, load, issues, issue) {
  const { providers: required, selections, links } = await collect(root, load, issue)
  // The discovery traversal cannot authorize a composition. The shared
  // graph checker must agree on every selection, input, binding and workflow.
  function verify() {
    const selected = updateGraph(catalog, catalog.packages.get(root).manifest)
    checkSelections(selected, selections)
    return selected
  }
  let graph
  if (!issues.length) {
    try {
      graph = verify()
    } catch {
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
  return { links, graph, providers, draft, verify }
}

// Only components in the already verified intake are eligible. A test cannot
// introduce a new implementation, even behind an approved provider name.
async function profiles(refs, catalog, load, issues, issue, selection) {
  const intended = new Map()
  for (const [ref, { manifest }] of catalog.packages)
    if (manifest.kind === 'Component') intended.set(ref, manifest)
  const plans = []
  const suiteLinks = []
  for (const root of refs) {
    const { selections, links } = await collect(root, load, issue, 'suite')
    ensure(selection.links.length + suiteLinks.length + links.length <= 4096, 'Too many suite links')
    for (const link of links) suiteLinks.push({ root, ...link })
    plans.push({ root, selections })
  }
  if (issues.length) return

  // Repeat the original graph and interface checks on the final catalog.
  // A test blueprint must not displace a release selected by a range or
  // occupy the requested name of a local draft.
  try {
    selection.verify()
    if (selection.draft)
      ensure(!catalog.packages.has(refOf(selection.draft.manifest)), 'Draft identity conflict')
  } catch {
    return issue('invalid-composition')
  }
  if (issues.length) return

  let behaviorSuites
  try {
    behaviorSuites = suiteBindings(catalog, refs)
  } catch {
    return issue('invalid-suite')
  }
  for (const { root, selections } of plans) {
    try {
      const graph = updateGraph(catalog, catalog.packages.get(root).manifest)
      checkSelections(graph, selections)
      ensure(!graph.workflows.length, 'Expected a workflow-free test blueprint')
      const leaves = new Map()
      for (const resource of graph.resources) {
        const component = intended.get(resource.package + '@' + resource.version)
        ensure(component?.provider === resource.provider, 'Unexpected test component')
        leaves.set(resource.id, component)
      }
      let matched = false
      for (const [contract, { harness, port }] of Object.entries(behaviorSuites)) {
        if (harness !== root) continue
        const leaf = graph.outputs[port]
        ensure(
          leaf?.contract === contract && leaves.get(leaf.id)?.provides?.[leaf.port] === contract,
          'Unexpected test output',
        )
        matched = true
      }
      ensure(matched, 'Expected at least one matching test output')
    } catch {
      issue('invalid-suite', { ref: root })
    }
  }
  if (!issues.length) return { behaviorSuites, suiteLinks }
}

export async function intake(options) {
  const { root, destination, indexes, review, catalogOnly = false } = options
  const identity = options.as
  const exact = (ref) => transferSchema.shape.root.safeParse(ref).success
  ensure(typeof catalogOnly === 'boolean', 'Invalid catalog-only mode')
  let roots
  if (catalogOnly) {
    ensure(
      root === undefined &&
        identity === undefined &&
        options.releases === undefined &&
        Array.isArray(options.roots) &&
        options.roots.length >= 1 &&
        options.roots.length <= 32 &&
        new Set(options.roots).size === options.roots.length &&
        [...options.roots].every(exact) &&
        destination &&
        indexes,
      'Choose 1 to 32 distinct exact authoring releases, indexes and a new destination',
    )
    roots = [...options.roots]
  } else {
    ensure(options.roots === undefined, 'Use multiple roots only with catalog-only intake')
    if (identity !== undefined) ensure(exact(identity), 'Choose an exact local draft name and version')
    ensure(
      exact(root) && destination && indexes,
      'Choose an exact blueprint release, indexes and a new destination',
    )
  }
  let suites
  if (options.suites !== undefined) {
    const selected = new Set(roots || [root])
    ensure(
      Array.isArray(options.suites) &&
        options.suites.length >= 1 &&
        options.suites.length <= 8 &&
        new Set(options.suites).size === options.suites.length &&
        [...options.suites].every((ref) => exact(ref) && !selected.has(ref)),
      'Choose 1 to 8 distinct exact test blueprints separate from the intake roots',
    )
    suites = [...options.suites]
  }
  const target = resolve(destination)
  await separateBaseline([target])
  const config = await readOperator(options)
  if (catalogOnly)
    ensure(!Object.keys(config.adapters).length, 'Omit adapter mappings for catalog-only intake')
  const { snapshots, errors } = await intakeIndexes(indexes)
  const issues = []
  const issue = (code, fields = {}) => {
    ensure(issues.length < 1024, 'Too many intake issues')
    issues.push({ code, ...fields })
  }
  const { catalog, load, decisions } = intakeCatalog(config, snapshots, issue)
  const selection = catalogOnly
    ? await authoring(roots, catalog, load, issues, issue)
    : await deployment(root, identity, config, catalog, load, issues, issue)
  const { links, graph, providers, draft, interfaces } = selection
  const tests =
    suites && !issues.length
      ? await profiles(suites, catalog, load, issues, issue, selection)
      : undefined
  const releases = [...catalog.packages.keys()].sort().map((name) => {
    const { manifest, sha256, signer } = catalog.packages.get(name)
    return { name, kind: manifest.kind, sha256, signer }
  })
  for (const { namespace, expires } of decisions) {
    if (expires && Date.parse(expires) <= Date.now()) issue('publisher-expired', { namespace })
  }
  const summary = {
    ...(catalogOnly ? { scope: 'authoring', roots, interfaces } : { scope: 'intake', root }),
    destination: target,
    operatorDigest: digest(config),
    publishers: decisions,
    releases,
    links,
    ...tests,
    ...(catalogOnly
      ? {}
      : {
          resources:
            graph?.resources.map(({ id, package: pkg, version, provider }) => ({
              id,
              release: pkg + '@' + version,
              provider,
            })) || [],
          providers,
        }),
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
  const output = await materialize(
    catalog,
    target,
    catalogOnly ? undefined : config.adapters,
    draft?.manifest,
    tests?.behaviorSuites,
  )
  return { ...result, output }
}
