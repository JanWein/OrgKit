import { designChecks } from './check-requirements.js'
import { compatible, validateWorkflowMapping } from './compose.js'
import { harnessPage, validOffset } from './harness-candidates.js'
import { digest, ensure, MAX_BYTES } from './io.js'
import { dependencies, scopedSelection, pinDraft, pinRelease } from './pins.js'
import { resolver } from './registry.js'
import { configure, conform, validateManifest } from './schema.js'

const refOf = (manifest) => manifest.name + '@' + manifest.version

// Gather restrictions on the same unresolved root input across all branches.
// Only the design report applies these additional authoring checks. The v1
// transfer verifier keeps its original rules for previously signed packages.
function variables(root) {
  const fields = root.inputs?.properties || {}
  const used = new Map()
  const origins = new Map()
  function use(name) {
    ensure(Object.hasOwn(fields, name), 'Undeclared blueprint input ' + name)
    if (!used.has(name)) {
      used.set(name, new Set([fields[name]]))
      // The receiving component can see a different default even if every
      // forwarded input name stays the same. Keep this fingerprint private.
      origins.set(used.get(name), [name, digest({ default: fields[name].default })])
    }
    return used.get(name)
  }
  for (const key of root.inputs?.required || []) use(key)
  function review() {
    const required = []
    for (const [name, schemas] of used) {
      const field = fields[name]
      const numeric = (type) => type === 'integer' || type === 'number'
      const all = [...schemas]
      const possible = all.every(
        (s) => s.type === field.type || (numeric(s.type) && numeric(field.type)),
      )
      ensure(possible, 'Incompatible forwarded input ' + name)
      const allowed = all.find((s) => s.enum)?.enum
      if (allowed)
        ensure(
          allowed.some((value) =>
            all.every((s) => {
              try {
                conform(s, value, name)
                return true
              } catch {
                return false
              }
            }),
          ),
          'No common allowed value for ' + name,
        )
      const [min, max] =
        field.type === 'string'
          ? ['minLength', 'maxLength']
          : field.type === 'array'
            ? ['minItems', 'maxItems']
            : ['minimum', 'maximum']
      let low = -Infinity,
        high = Infinity
      for (const s of schemas) {
        low = Math.max(low, s[min] ?? -Infinity)
        high = Math.min(high, s[max] ?? Infinity)
      }
      ensure(
        (all.some((s) => s.type === 'integer') ? Math.ceil(low) : low) <= high,
        'No common range for ' + name,
      )
      if (Object.hasOwn(field, 'default')) {
        for (const s of schemas) conform(s, field.default, 'Forwarded default for ' + name)
      } else required.push(name)
    }
    return required.sort()
  }
  // The same constraint set follows a root input through any number of
  // renamings. An update can change that origin without changing the last hop.
  const origin = (constraints) => origins.get(constraints)
  return { use, review, origin }
}

// Forward known literals and nested defaults in a design. A root variable
// remains symbolic until the recipient supplies values at deployment time.
function checkInputs(parent, child, values = {}, inherited, parameters) {
  const properties = { ...child.inputs?.properties }
  const known = { ...values }
  const pending = new Map()
  for (const [key, value] of Object.entries(values)) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, '$input')) continue
    const field = value.$input
    ensure(
      Object.keys(value).length === 1 &&
        typeof field === 'string' &&
        parent.inputs &&
        (Object.hasOwn(parent.inputs.properties || {}, field) ||
          parent.inputs.additionalProperties !== false),
      'Unknown or invalid parent input ' + field,
    )
    if (parameters) {
      if (inherited && !inherited.pending.has(field)) {
        ensure(Object.hasOwn(inherited.known, field), 'Missing forwarded input ' + field)
        known[key] = inherited.known[field]
        continue
      }
      const restrictions = inherited ? inherited.pending.get(field) : parameters.use(field)
      if (Object.hasOwn(properties, key)) restrictions.add(properties[key])
      pending.set(key, restrictions)
    }
    if (Object.hasOwn(properties, key)) properties[key] = {}
  }
  const inputs = child.inputs && { ...child.inputs, properties }
  return { known: configure({ inputs }, known, refOf(child)), pending }
}

// Read only verified catalog records. Follow the same package and port links as
// compose without requiring operator inputs, grants or installed provider files.
export function blueprintClosure(catalog, rootRef) {
  const record = catalog.packages.get(rootRef)
  const root = record?.manifest
  ensure(
    root?.kind === 'Blueprint' &&
      refOf(root) === rootRef &&
      /^[a-f0-9]{64}$/.test(record.signer) &&
      /^[a-f0-9]{64}$/.test(record.sha256),
    'Choose an exact signed Blueprint release',
  )
  ensure(dependencies(root), 'Choose a prepared Blueprint with dependency pins')
  return graph(catalog, root).refs
}

// Make a locally named parent instead of editing the publisher's manifest.
// Only root fields actually used by the child (or required by its input
// schema) need forwarding. An absent optional field must stay optional.
export function makeDraft(catalog, root, identity, parentPorts) {
  const child = catalog.packages.get(root).manifest
  const [name, version] = identity.split('@')
  const fields = new Set(child.inputs?.required || [])
  for (const node of Object.values(child.nodes))
    for (const value of Object.values(node.inputs || {}))
      if (value && typeof value === 'object' && Object.hasOwn(value, '$input')) fields.add(value.$input)
  const inputs = Object.fromEntries([...fields].map((field) => [field, { $input: field }]))
  const provides = child.provides || {}
  // A transferred part keeps its reviewed contracts visible on the wrapper.
  // The receiving organization still has to supply the actual implementations.
  const requires =
    parentPorts &&
    Object.fromEntries(Object.entries(parentPorts).map(([slot, port]) => [slot, port.ref]))
  const bindings =
    requires && Object.fromEntries(Object.keys(requires).map((slot) => [slot, '$parent.' + slot]))
  const parent = validateManifest({
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name,
    version,
    title: name,
    ...(child.inputs && { inputs: child.inputs }),
    ...(requires && { requires }),
    nodes: { imported: { use: root, ...(fields.size && { inputs }), ...(bindings && { bindings }) } },
    provides,
    exports: Object.fromEntries(Object.keys(provides).map((port) => [port, 'imported.' + port])),
  })
  const inspect = parentPorts ? partGraph : updateGraph
  const graph = inspect(catalog, parent)
  const draft = pinDraft(catalog, parent, graph.selections)
  return { ...draft, graph: inspect(catalog, draft.manifest) }
}

export function designBlueprint(catalog, data) {
  ensure(
    data &&
      Object.hasOwn(data, 'root') &&
      Object.keys(data).every(
        (key) =>
          key === 'root' ||
          (key === 'part' && typeof data.part === 'boolean') ||
          (key === 'includeChecks' && typeof data.includeChecks === 'boolean') ||
          (key === 'harnessOffset' && data.includeChecks === true && validOffset(data.harnessOffset)),
      ),
    'Design accepts only a blueprint root with optional part, includeChecks and harnessOffset',
  )
  const root = validateManifest(data.root)
  ensure(root.kind === 'Blueprint', 'Root must be a Blueprint')
  ensure(!data.part || !data.includeChecks, 'Check outputs on a complete parent blueprint')
  const resolved = data.part ? partGraph(catalog, root) : graph(catalog, root, true)
  const release = pinRelease(catalog, root, resolved.selections)
  const checklist =
    data.includeChecks === true && designChecks(catalog, resolved, release.review, updateGraph)
  return {
    scope: 'design',
    ...release,
    ...(data.part && { parentPorts: resolved.parentPorts }),
    resources: resolved.resources,
    workflows: resolved.workflows,
    parameters: resolved.parameters.review(),
    ...(checklist && { checklist }),
    ...(data.harnessOffset !== undefined && {
      harnesses: harnessPage(catalog, checklist, data.harnessOffset, makeDraft),
    }),
  }
}

// Required interfaces belong to the enclosing blueprint. Resolve a concrete
// example for each slot without adding it to the child's dependency pins.
// The actual parent must supply compatible bindings at composition time.
export function portContracts(catalog, ports = {}) {
  const { select } = resolver(catalog)
  return Object.fromEntries(
    Object.entries(ports).map(([slot, request]) => {
      const contract = select(request)
      const ref = refOf(contract)
      const record = catalog.packages.get(ref)
      ensure(
        contract.kind === 'Capability' &&
          /^[a-f0-9]{64}$/.test(record?.sha256) &&
          /^[a-f0-9]{64}$/.test(record?.signer),
        'Expected a signed Capability for ' + slot,
      )
      return [slot, { request, ref, sha256: record.sha256, signer: record.signer }]
    }),
  )
}

export function partGraph(catalog, root, trace) {
  const parentPorts = portContracts(catalog, root.requires)
  ensure(Object.keys(parentPorts).length, 'A blueprint part needs at least one required parent port')
  const bindings = Object.fromEntries(
    Object.entries(parentPorts).map(([port, { ref }]) => [port, { id: '$parent', port, contract: ref }]),
  )
  const result = graph(catalog, root, true, trace, undefined, bindings)
  result.parameters.review()
  // Keep the published order of direct dependencies in existing project
  // parts. The shared traversal above also verifies and pins nested releases.
  const direct = [...Object.values(root.provides || {}), ...Object.values(root.nodes).map((n) => n.use)]
  const selections = Object.fromEntries(
    [...new Set([...direct, ...Object.keys(result.selections)])].map((r) => [r, result.selections[r]]),
  )
  return { ...result, selections, parentPorts }
}

// Compare every occurrence, including nested copies, against the contracts the
// recipient reviewed. A compatible range alone cannot change that decision.
export function designBoundPart(catalog, parent, part, ports) {
  const root = validateManifest(parent)
  ensure(root.kind === 'Blueprint', 'Expected a parent blueprint')
  const bindings = []
  function observe(id, ref, links) {
    if (!id || ref !== part) return
    for (const [port, expected] of Object.entries(ports)) {
      const bound = links[port]
      ensure(bound?.contract === expected.ref, 'Parent contract changed at ' + id + '.' + port)
      bindings.push({ id, port, source: bound.id + '.' + bound.port, contract: expected.ref })
    }
  }
  const plan = graph(catalog, root, true, { observe })
  ensure(bindings.length, 'The parent must use the transferred part')
  ensure(Buffer.byteLength(JSON.stringify(bindings)) <= MAX_BYTES, 'Parent binding report too large')
  const parameters = plan.parameters.review()
  const release = pinRelease(catalog, root, plan.selections)
  return {
    ...release,
    bindings,
    parameters,
    refs: plan.refs,
    resources: plan.resources.length,
    workflows: plan.workflows,
  }
}

// Extra comparison fields are internal. In particular, never put digests of
// literal inputs or workflow filters in the public design or update report.
export function updateGraph(catalog, root, preferred, part = false) {
  const instances = new Map()
  const requests = new Map()
  const aliases = new Map()
  const trace = { instances, requests, aliases, preferred }
  // Only an explicitly detached comparison may use symbolic parent links.
  const result = part ? partGraph(catalog, root, trace) : graph(catalog, root, true, trace)
  if (!part) result.parameters.review()
  return { ...result, instances, requests, aliases }
}

// Behavior vectors supply concrete inputs. Check forwarded values against
// every nested schema, even on a reviewer machine with no installed code.
export function harnessGraph(catalog, root, inputs) {
  const known = configure(root, inputs, 'Test harness')
  return graph(catalog, root, true, undefined, { known, pending: new Map() })
}

// A draft may select new dependencies. A received release always starts
// with signed pins and must account for every selection in every scope.
function graph(catalog, root, report = false, trace, initialInputs, rootBindings = {}) {
  const instances = trace?.instances
  if (!instances) ensure(Object.keys(root.exports || {}).length, 'Export at least one port for reuse')
  const refs = new Set([refOf(root)])
  const { select: resolve, selections } = resolver(catalog, undefined, trace?.preferred)
  const selected = new Map()
  const resources = [],
    workflows = []
  const parameters = report ? variables(root) : undefined
  let bytes = 0
  function append(items, item) {
    if (!report) return
    bytes += Buffer.byteLength(JSON.stringify(item))
    ensure(bytes <= 2 * MAX_BYTES, 'Design report too large. Inspect a smaller blueprint.')
    items.push(item)
  }
  let count = 1

  function expand(m, id, bindings, ancestors, inherited, inputs) {
    const ref = refOf(m)
    if (id) instances?.set(id, ref)
    ensure(ancestors.length <= 24, 'Composition exceeds limits')
    ensure(!ancestors.includes(ref), 'Recursive package cycle at ' + ref)
    const pins = dependencies(m)
    const scopes = pins ? [...inherited, pins] : inherited

    function select(request) {
      // Recheck all enclosing pins on every occurrence. Two independent
      // subtrees may constrain the same version range differently.
      const pin = scopedSelection(scopes, request)
      const key = request + (pin ? ':' + pin.version + ':' + pin.sha256 + ':' + pin.signer : '')
      if (!selected.has(key)) {
        const child = resolve(request, pin)
        const exact = request.split('@')[0] + '@' + selections[request].version
        ensure(refOf(child) === exact, 'Mislabeled package ' + exact)
        refs.add(exact)
        selected.set(key, child)
      }
      return selected.get(key)
    }

    for (const slot of Object.keys(bindings))
      ensure(Object.hasOwn(m.requires || {}, slot), ref + ': unexpected binding ' + slot)
    for (const [slot, expected] of Object.entries(m.requires || {}))
      ensure(
        bindings[slot] && compatible(expected, bindings[slot].contract),
        ref + ': missing or incompatible binding ' + slot,
      )
    trace?.observe?.(id, ref, bindings)
    const provides = m.provides || {}
    for (const offer of Object.values(provides))
      ensure(select(offer).kind === 'Capability', offer + ' is not a Capability')
    if (m.kind === 'Component') {
      const details = {}
      if (instances) {
        const origins = [...inputs.pending].map(([key, set]) => [key, parameters.origin(set)])
        details.inputs = digest([inputs.known, origins])
        details.requires = m.requires || {}
      }
      append(resources, {
        id,
        package: m.name,
        version: m.version,
        provider: m.provider,
        bindings,
        provides,
        ...details,
      })
      return Object.fromEntries(
        Object.entries(provides).map(([port, contract]) => [port, { id, port, contract }]),
      )
    }
    ensure(m.kind === 'Blueprint', ref + ' cannot be instantiated')
    ensure(!Object.keys(m.moves || {}).length, 'Remove one-time moves before sharing')
    const nodes = Object.keys(m.nodes)
    count += nodes.length
    ensure(count <= 256, 'Composition exceeds limits')
    const prefix = id ? id + '/' : ''
    const visited = new Map()

    function lookup(link) {
      const [node, port] = link.split('.')
      const outputs = node === '$parent' ? bindings : visit(node)
      ensure(Object.hasOwn(outputs, port), ref + ': unknown port ' + link)
      return outputs[port]
    }
    function visit(key) {
      if (visited.has(key)) {
        ensure(visited.get(key), ref + ': dependency cycle through ' + key)
        return visited.get(key)
      }
      ensure(Object.hasOwn(m.nodes, key), ref + ': unknown node ' + key)
      visited.set(key, null)
      const node = m.nodes[key]
      ensure(!node.transfer, 'Remove one-time transfers before sharing')
      trace?.requests?.set(prefix + key, node.use)
      const child = select(node.use)
      const config = checkInputs(m, child, node.inputs, inputs, parameters)
      const links = {}
      for (const [slot, link] of Object.entries(node.bindings || {})) links[slot] = lookup(link)
      const outputs = expand(child, prefix + key, links, [...ancestors, ref], scopes, config)
      visited.set(key, outputs)
      return outputs
    }
    for (const key of nodes.sort()) visit(key)
    for (const [name, rule] of Object.entries(m.workflows || {})) {
      const details = {}
      function operation(route, kind) {
        const [node, port, op] = route.split('.')
        const bound = lookup(node + '.' + port)
        const cap = select(bound.contract)
        ensure(Object.hasOwn(cap[kind] || {}, op), 'Unknown workflow port operation ' + route)
        if (instances) {
          const endpoint = bound.id + '.' + bound.port + '.' + op
          if (kind === 'events') details.source = endpoint
          else {
            details.target = endpoint
            details.effect = cap.actions[op].effect || 'unclassified'
          }
        }
        return cap[kind][op]
      }
      validateWorkflowMapping(
        rule,
        operation(rule.on, 'events'),
        operation(rule.invoke, 'actions').input,
      )
      if (instances) {
        details.attempts = rule.attempts ?? 3
        details.mapping = digest([rule.map, rule.when])
      }
      append(workflows, {
        name: prefix + name,
        on: prefix + rule.on,
        invoke: prefix + rule.invoke,
        approval: !!rule.approval,
        ...details,
      })
    }
    const outputs = {}
    for (const [port, link] of Object.entries(m.exports || {})) {
      outputs[port] = lookup(link)
      ensure(outputs[port].contract === provides[port], ref + ': incompatible export ' + port)
      // Match the callable aliases of compose(). Root exports have no
      // resource ID. Keep this internal index out of the signed graph rows.
      if (id && trace?.aliases) {
        const bound = outputs[port]
        const leaf = bound.id + '.' + bound.port
        if (!trace.aliases.has(leaf)) trace.aliases.set(leaf, [])
        trace.aliases.get(leaf).push(id + '.' + port)
      }
    }
    if (pins)
      ensure(
        pins.used.size === Object.keys(pins.selections).length,
        'Unused blueprint dependency pin in ' + ref,
      )
    return outputs
  }
  const outputs = expand(root, '', rootBindings, [], [], initialInputs)
  return { refs, selections, resources, workflows, parameters, outputs }
}
