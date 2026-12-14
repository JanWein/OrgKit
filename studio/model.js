import semver from 'semver'

let connection
export async function connectAccount(token) {
  const res = await fetch('/v1/projects', {
    headers: { authorization: 'Bearer ' + token },
    redirect: 'error',
  })
  if (!res.ok) throw new Error('Access denied. Check your workspace token.')
  const data = await res.json()
  connection = { token, account: data }
  return data
}
export function selectProject(project) {
  connection.project = project
}
export async function api(route, body) {
  const headers = connection ? { authorization: 'Bearer ' + connection.token } : {}
  const res = await fetch(
    connection ? '/v1/projects/' + connection.project + '/' + route : '/api/' + route,
    body
      ? {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
        }
      : { headers, redirect: 'error' },
  )
  const data = await res.json()
  if (res.status === 401 && connection) location.reload()
  if (!res.ok) throw new Error(data.error || 'Request failed')
  return data
}
export function lookup(catalog, ref) {
  const [name, range] = ref.split('@')
  const pinned = catalog.pins?.[ref]
  const manifest = catalog.find(
    (m) =>
      m.name === name && (!pinned || pinned.version === m.version) && semver.satisfies(m.version, range),
  )
  if (pinned && catalog.identities) {
    const record = catalog.identities.get(manifest)
    if (!record || record.sha256 !== pinned.sha256 || record.signer !== pinned.signer) return
  }
  return manifest
}
export function optionsFor(catalog, root, key, ref) {
  const [name, range] = ref.split('@')
  const options = []
  for (const [id, n] of Object.entries(root.nodes)) {
    if (id === key) continue
    const m = lookup(catalog, n.use)
    for (const [port, offer] of Object.entries(m?.provides || {})) {
      const [type, version] = offer.split('@')
      if (name === type && semver.satisfies(version, range))
        options.push({ value: id + '.' + port, label: m.title + ' · ' + id + '.' + port })
    }
  }
  return options
}

// Offer parent bindings only for an explicit choice in the inspector. The
// preview uses the latest approved capability, independent of deployment pins.
export function parentOptionsFor(catalog, root, ref) {
  const [name, range] = ref.split('@')
  const options = []
  for (const [port, request] of Object.entries(root.requires || {})) {
    if (!request.startsWith(name + '@')) continue
    const preview = lookup(catalog.pins ? catalog.slice() : catalog, request)
    if (preview?.kind !== 'Capability' || !semver.satisfies(preview.version, range)) continue
    const value = '$parent.' + port
    options.push({ value, label: 'Parent · ' + value })
  }
  return options
}

export function layout(root, catalog = [], narrow = false) {
  const layers = new Map()
  function depth(id, ancestors = []) {
    if (layers.has(id)) return layers.get(id)
    if (ancestors.includes(id) || !Object.hasOwn(root.nodes, id)) return -1
    const links = Object.values(root.nodes[id].bindings || {})
    const d = Math.max(0, ...links.map((link) => depth(link.split('.')[0], [...ancestors, id]) + 1))
    layers.set(id, d)
    return d
  }
  const columns = []
  for (const id of Object.keys(root.nodes)) (columns[depth(id)] ??= []).push(id)
  // Each additional port row makes a card taller. Reserve that space even
  // before React Flow measures it, including when a phone stacks the columns.
  const heights = new Map()
  for (const [id, node] of Object.entries(root.nodes)) {
    const item = lookup(catalog, node.use)
    const rows = Math.max(
      1,
      Object.keys(item?.requires || {}).length,
      Object.keys(item?.provides || {}).length,
    )
    heights.set(id, 76 + 39 * rows)
  }
  let distance = 0
  for (const column of columns) {
    if (!column) continue
    const tallest = Math.max(...column.map((id) => heights.get(id)))
    const stride = narrow ? 260 : Math.max(220, tallest + 64)
    column.forEach((id, index) => {
      const offset = (index - (column.length - 1) / 2) * stride
      root.nodes[id].position = narrow ? { x: offset, y: distance } : { x: distance, y: offset }
    })
    distance += narrow ? tallest + 82 : 285
  }
  return root
}
export function remove(root, key) {
  delete root.nodes[key]
  for (const [name, rule] of Object.entries(root.workflows || {}))
    if ([rule.on, rule.invoke].some((route) => route.startsWith(key + '.'))) delete root.workflows[name]
  for (const n of Object.values(root.nodes))
    for (const [slot, link] of Object.entries(n.bindings || {})) {
      if (link.startsWith(key + '.')) delete n.bindings[slot]
    }
  for (const [port, link] of Object.entries(root.exports || {})) {
    if (link.startsWith(key + '.')) {
      delete root.exports[port]
      delete root.provides[port]
    }
  }
}
export function makeGraph(root, catalog, selected) {
  const nodes = [],
    edges = []
  const automatic =
    Object.values(root.nodes).some((n) => !n.position) && layout(structuredClone(root), catalog)
  for (const [id, n] of Object.entries(root.nodes)) {
    const m = lookup(catalog, n.use)
    nodes.push({
      id,
      type: 'card',
      position: n.position || automatic.nodes[id].position,
      selected: id === selected,
      data: { m, n },
    })
    for (const [slot, link] of Object.entries(n.bindings || {})) {
      const [source, port] = link.split('.')
      if (!Object.hasOwn(root.nodes, source)) continue
      edges.push({
        id: id + '.' + slot,
        source,
        sourceHandle: 'out-' + port,
        target: id,
        targetHandle: 'in-' + slot,
        type: 'wire',
        data: { slot },
      })
    }
  }
  return { nodes, edges }
}
export const formattedJson = (data) => JSON.stringify(data, null, 2) + '\n'
export function download(data, filename) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([formattedJson(data)], {
      type: filename.endsWith('.jsonld') ? 'application/ld+json' : 'application/json',
    }),
  )
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
