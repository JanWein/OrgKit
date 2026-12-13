import { compatible, validateWorkflowMapping } from './compose.js'
import { ensure } from './io.js'
import { dependencies, scopedSelection } from './pins.js'
import { resolver } from './registry.js'
import { configure } from './schema.js'

const refOf = (manifest) => manifest.name + '@' + manifest.version

// Check literal values, missing slots and the shape of forwarded inputs.
// The recipient supplies the actual values for those slots at plan time.
function checkInputs(parent, child, values = {}) {
  const properties = { ...child.inputs?.properties }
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
    if (Object.hasOwn(properties, key)) properties[key] = {}
  }
  const inputs = child.inputs && { ...child.inputs, properties }
  configure({ inputs }, values, refOf(child))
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
  ensure(Object.keys(root.exports || {}).length, 'Export at least one port for reuse')
  const refs = new Set([rootRef])
  const { select: resolve } = resolver(catalog)
  const selected = new Map()
  let count = 1

  function expand(m, bindings, ancestors, inherited) {
    const ref = refOf(m)
    ensure(ancestors.length <= 24, 'Composition exceeds limits')
    ensure(!ancestors.includes(ref), 'Recursive package cycle at ' + ref)
    const pins = dependencies(m)
    ensure(pins || inherited.length, 'Choose a prepared Blueprint with dependency pins')
    const scopes = pins ? [...inherited, pins] : inherited

    function select(request) {
      // The root pins every request. Recheck all scopes on every occurrence,
      // including when a sibling already resolved this same request.
      const pin = scopedSelection(scopes, request)
      if (!selected.has(request)) {
        const child = resolve(request, pin)
        const exact = request.split('@')[0] + '@' + pin.version
        ensure(refOf(child) === exact, 'Mislabeled package ' + exact)
        refs.add(exact)
        selected.set(request, child)
      }
      return selected.get(request)
    }

    for (const slot of Object.keys(bindings))
      ensure(Object.hasOwn(m.requires || {}, slot), ref + ': unexpected binding ' + slot)
    for (const [slot, expected] of Object.entries(m.requires || {}))
      ensure(
        bindings[slot] && compatible(expected, bindings[slot]),
        ref + ': missing or incompatible binding ' + slot,
      )
    const provides = m.provides || {}
    for (const offer of Object.values(provides))
      ensure(select(offer).kind === 'Capability', offer + ' is not a Capability')
    if (m.kind === 'Component') return provides
    ensure(m.kind === 'Blueprint', ref + ' cannot be instantiated')
    ensure(!Object.keys(m.moves || {}).length, 'Remove one-time moves before sharing')
    const nodes = Object.keys(m.nodes)
    count += nodes.length
    ensure(count <= 256, 'Composition exceeds limits')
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
      const child = select(node.use)
      checkInputs(m, child, node.inputs)
      const links = {}
      for (const [slot, link] of Object.entries(node.bindings || {})) links[slot] = lookup(link)
      const outputs = expand(child, links, [...ancestors, ref], scopes)
      visited.set(key, outputs)
      return outputs
    }
    for (const key of nodes.sort()) visit(key)
    for (const rule of Object.values(m.workflows || {})) {
      function operation(route, kind) {
        const [node, port, op] = route.split('.')
        const cap = select(lookup(node + '.' + port))
        ensure(Object.hasOwn(cap[kind] || {}, op), 'Unknown workflow port operation ' + route)
        return cap[kind][op]
      }
      validateWorkflowMapping(
        rule,
        operation(rule.on, 'events'),
        operation(rule.invoke, 'actions').input,
      )
    }
    for (const [port, link] of Object.entries(m.exports || {}))
      ensure(lookup(link) === provides[port], ref + ': incompatible export ' + port)
    if (pins)
      ensure(
        pins.used.size === Object.keys(pins.selections).length,
        'Unused blueprint dependency pin in ' + ref,
      )
    return provides
  }
  expand(root, {}, [], [])
  return refs
}
