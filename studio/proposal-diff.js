import semver from 'semver'

const slug = '[a-z][a-z0-9-]{0,47}'
const version = Array(3).fill('(?:0|[1-9][0-9]{0,8})').join('\\.')
const exact = new RegExp('^' + slug + '/' + slug + '@' + version + '$')
const requested = new RegExp('^(' + slug + '/' + slug + ')@([~^]?' + version + ')$')
const port = new RegExp('^' + slug + '$')
const link = new RegExp('^(?:' + slug + '|\\$parent)\\.' + slug + '$')
const record = (value) => value && typeof value === 'object' && !Array.isArray(value)

// A lock records requests, not instances. An exact request and a range can
// select the same release, even in unrelated branches of a nested blueprint.
function releases(lock) {
  if (lock?.apiVersion !== 'orgkit/lock-v1' || !record(lock.selections)) return
  const result = new Map()
  for (const [request, pin] of Object.entries(lock.selections)) {
    const match = requested.exec(request)
    if (!match || typeof pin?.version !== 'string') return
    const [, name, range] = match
    const ref = name + '@' + pin.version
    if (
      !exact.test(ref) ||
      !semver.satisfies(pin.version, range) ||
      typeof pin.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(pin.sha256) ||
      (result.has(ref) && result.get(ref) !== pin.sha256)
    )
      return
    result.set(ref, pin.sha256)
  }
  if (result.size) return result
}

function outputs(root) {
  if (root?.kind !== 'Blueprint') return
  const { provides = {}, exports = {} } = root
  if (
    !record(provides) ||
    !record(exports) ||
    Object.keys(provides).length !== Object.keys(exports).length
  )
    return
  const result = new Map()
  for (const [name, target] of Object.entries(exports)) {
    const contract = provides[name]
    if (
      !port.test(name) ||
      typeof target !== 'string' ||
      !link.test(target) ||
      typeof contract !== 'string' ||
      !exact.test(contract)
    )
      return
    result.set(name, target + ' · ' + contract)
  }
  return result
}

function changes(before, after) {
  if (!before || !after) return
  const names = new Set([...before.keys(), ...after.keys()])
  return [...names].sort().flatMap((name) => {
    const from = before.get(name)
    const to = after.get(name)
    if (from === to) return []
    const change = !from ? 'added' : !to ? 'removed' : 'changed'
    return [{ name, change, from, to }]
  })
}

// Only compare the two Hub snapshots. The local canvas, deployment inputs,
// provider pins and runtime output values have no place in this report.
export function compareProposal(workspace, proposal) {
  const revision = workspace?.revision
  if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(proposal?.revision))
    return { unavailable: 'missing' }
  if (revision !== proposal.revision) return { unavailable: 'stale' }
  if (!revision) return { unavailable: 'initial' }
  const selected = changes(releases(workspace.lock), releases(proposal.lock))
  const exposed = changes(outputs(workspace.root), outputs(proposal.root))
  if (!selected || !exposed) return { unavailable: 'missing' }
  return { revision, releases: selected, outputs: exposed }
}
