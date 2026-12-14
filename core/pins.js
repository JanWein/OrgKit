import { z } from 'zod'
import { ensure, pretty, sha, MAX_BYTES } from './io.js'
import { validateManifest } from './schema.js'

const part = '(0|[1-9][0-9]{0,8})'
const version = [part, part, part].join('\\.')
const name = '[a-z][a-z0-9-]{0,47}/[a-z][a-z0-9-]{0,47}'
const request = z.string().regex(new RegExp('^' + name + '@[~^]?' + version + '$'))
const hex = z.string().regex(/^[0-9a-f]{64}$/)
const pin = z.strictObject({
  version: z.string().regex(new RegExp('^' + version + '$')),
  sha256: hex,
  signer: hex,
})
export const dependencySchema = z.strictObject({
  apiVersion: z.literal('orgkit/dependencies-v1'),
  selections: z.record(request, pin),
})
const key = 'orgkit.dependencies'
export function dependencies(m) {
  if (m.kind !== 'Blueprint' || !Object.hasOwn(m.metadata || {}, key)) return
  const { selections } = dependencySchema.parse(m.metadata[key])
  ensure(Object.keys(selections).length <= 1024, 'Too many pinned dependencies')
  return { selections, used: new Set() }
}

// The outer package may constrain its own subtree only. A dependency never
// grants another source or replaces an existing lock or operator preference.
export function scopedSelection(scopes, ref) {
  let selected
  for (const { selections, used } of scopes) {
    const pin = selections[ref]
    ensure(pin, 'Missing blueprint dependency pin for ' + ref)
    ensure(
      !selected ||
        (selected.version === pin.version &&
          selected.sha256 === pin.sha256 &&
          selected.signer === pin.signer),
      'Conflicting blueprint pins for ' + ref,
    )
    selected = pin
    used.add(ref)
  }
  return selected
}

export function prepareRelease(catalog, root, plan) {
  ensure(
    !Object.keys(plan.moves).length && !plan.steps.some((s) => s.transfer),
    'Remove one-time moves and transfers before sharing',
  )
  return pinRelease(catalog, root, plan.lock.selections)
}

// Both review paths produce the same public manifest. Only the authorized
// path above consumes an execution plan. A design never constructs one.
export function pinRelease(catalog, root, resolved) {
  ensure(
    root.kind === 'Blueprint' && Object.keys(root.exports || {}).length,
    'Export at least one port for reuse',
  )
  const { manifest, sha256, dependencies: count } = pinDraft(catalog, root, resolved)
  const inspect = []
  for (const [name, schema] of Object.entries(root.inputs?.properties || {}))
    if (Object.hasOwn(schema, 'default')) inspect.push('inputs.properties.' + name + '.default')
  for (const [name, node] of Object.entries(root.nodes))
    for (const [k, v] of Object.entries(node.inputs || {}))
      if (!v || typeof v !== 'object' || !Object.hasOwn(v, '$input'))
        inspect.push('nodes.' + name + '.inputs.' + k)
  for (const [name, rule] of Object.entries(root.workflows || {}))
    if (rule.when) inspect.push('workflows.' + name + '.when')
  for (const name of Object.keys(root.metadata || {})) if (name !== key) inspect.push('metadata.' + name)
  return { manifest, review: sha256, inspect, dependencies: count, published: false }
}

// A local deployment root can have no public exports. Its dependency document
// uses the very same request keys, identities and byte limits as a release.
export function pinDraft(catalog, root, resolved) {
  ensure(root.kind === 'Blueprint', 'Root must be a Blueprint')
  ensure(
    !catalog.packages.has(root.name + '@' + root.version),
    'Choose a new release version or publisher name',
  )
  const selections = Object.fromEntries(
    Object.entries(resolved).map(([ref, p]) => {
      const signer = catalog.packages.get(ref.split('@')[0] + '@' + p.version).signer
      return [ref, { ...p, signer }]
    }),
  )
  const manifest = validateManifest({
    ...root,
    metadata: { ...root.metadata, [key]: { apiVersion: 'orgkit/dependencies-v1', selections } },
  })
  dependencies(manifest)
  const bytes = Buffer.from(pretty(manifest))
  ensure(bytes.length <= MAX_BYTES, 'Prepared blueprint exceeds 1 MiB')
  return { manifest, sha256: sha(bytes), dependencies: Object.keys(selections).length }
}

export function checkReview(manifest, review) {
  if (dependencies(manifest) || review !== undefined)
    ensure(
      review === sha(pretty(manifest)),
      'Review the exact release and supply its digest with --review',
    )
}
