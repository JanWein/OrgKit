import jsonld from 'jsonld'
import { ensure, digest, MAX_BYTES } from './io.js'

// Keep the publisher's graph separate from facts derived from the resolved plan.
const context = {
  '@vocab': 'https://github.com/JanWein/OrgKit/blob/main/docs/semantics.md#',
  prov: 'http://www.w3.org/ns/prov#',
  schema: 'https://schema.org/',
  title: 'http://purl.org/dc/terms/title',
  ref: 'http://purl.org/dc/terms/identifier',
  systems: 'schema:hasPart',
  package: { '@type': '@id' },
  standard: { '@type': '@id' },
  source: { '@type': '@id' },
  target: { '@type': '@id' },
  predicate: { '@type': '@id' },
  meaning: { '@type': '@id' },
  assertion: { '@type': '@id' },
}
const offline = {
  safe: true,
  documentLoader: async () => {
    throw Error('External context disabled')
  },
}
const plain = (v) => v && typeof v === 'object' && !Array.isArray(v)
const absolute = (value) =>
  typeof value === 'string' &&
  /^(?:https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[\/#?]|$)|urn:[a-zA-Z0-9-]+:)[a-zA-Z0-9_.!~:/?#%+&=-]{0,400}$/.test(
    value,
  ) &&
  !/^urn:orgkit:/i.test(value)
const term = /^[A-Za-z][\w-]{0,63}$/
const iri = (value, ctx) =>
  absolute(value) ||
  (typeof value === 'string' &&
    /^[A-Za-z][\w-]{0,63}:[A-Za-z][\w-]{0,96}$/.test(value) &&
    absolute(ctx[value.split(':')[0]]))

async function domain(input, properties, scope, standard) {
  ensure(
    plain(input) && Buffer.byteLength(JSON.stringify(input)) <= 8192,
    'Expected one small domain node',
  )
  const ctx = input['@context']
  ensure(
    plain(ctx) &&
      Object.keys(ctx).length <= 48 &&
      Object.entries(ctx).every(
        ([k, v]) => term.test(k) && !['http', 'https', 'urn'].includes(k) && iri(v, ctx),
      ),
    'Expected a local context with simple terms',
  )
  ensure(
    absolute(input['@id']) && iri(input['@type'], ctx),
    'Expected an absolute object identifier and type',
  )
  for (const [k, v] of Object.entries(input)) {
    if (['@id', '@context', '@type'].includes(k)) continue
    ensure(
      iri(k, ctx) && plain(v) && Object.keys(v).length === 1 && absolute(v['@id']),
      'Relations must point at explicit identifiers',
    )
  }
  const expanded = await jsonld.expand(input, offline)
  const [node] = expanded
  ensure(
    expanded.length === 1 &&
      node['@id'] === input['@id'] &&
      absolute(node['@type']?.[0]) &&
      Object.keys(node).every((k) => ['@id', '@type'].includes(k) || absolute(k)),
    'Unsupported domain terms',
  )
  const id = 'urn:orgkit:assertion:' + digest([scope, standard, input])
  const fields = []
  for (const name of Object.keys(properties)) {
    if (!Object.hasOwn(ctx, name)) continue
    const [probe] = await jsonld.expand({ '@context': ctx, [name]: 'field' }, offline)
    const [predicate] = Object.keys(probe)
    ensure(absolute(predicate), 'Expected an absolute field predicate')
    fields.push({ name, predicate })
  }
  return {
    '@id': id,
    '@type': 'prov:Entity',
    scope,
    standard,
    meaning: node['@id'],
    fields,
    '@graph': expanded,
  }
}

const release = (sha) => 'urn:orgkit:release:' + sha
export async function operatingModel(catalog, root, plan) {
  const resolved = new Map()
  for (const [ref, pin] of Object.entries(plan.lock.selections)) {
    const key = ref.split('@')[0] + '@' + pin.version
    resolved.set(key, catalog.packages.get(key))
  }
  const packages = [...resolved].map(([ref, { manifest, sha256, signer }]) => ({
    '@id': release(sha256),
    '@type': 'prov:Entity',
    ref,
    kind: manifest.kind,
    title: manifest.title,
    sha256,
    signer,
  }))
  const id =
    'urn:orgkit:design:' +
    digest([
      root.name,
      root.version,
      packages.map((p) => p.sha256),
      plan.steps.map((s) => [s.id, s.package, s.version, s.bindings]),
      plan.workflows.map((w) => [w.on, w.invoke, !!w.approval]),
    ])
  const system = (key) => id + ':' + encodeURIComponent(key)
  const reference = (ref) => release(resolved.get(ref).sha256)
  const flows = []
  const systems = plan.steps.map((step) => {
    const ref = step.package + '@' + step.version
    for (const [input, b] of Object.entries(step.bindings)) {
      flows.push({
        source: system(b.id),
        output: b.port,
        target: system(step.id),
        input,
        standard: reference(b.contract),
      })
    }
    const grant = catalog.policy.providers[step.provider]
    return {
      '@id': system(step.id),
      '@type': 'schema:SoftwareApplication',
      path: step.id,
      package: reference(ref),
      runner: grant.container ? 'container' : grant.runner,
      ports: Object.entries(step.provides).map(([name, contract]) => ({
        name,
        standard: reference(contract),
      })),
    }
  })
  const workflows = plan.workflows.map(({ name, on, invoke, approval, map, endpoints }) => ({
    name,
    on,
    invoke,
    approval: !!approval,
    eventContract: { '@id': reference(endpoints[0].contract) },
    actionContract: { '@id': reference(endpoints[1].contract) },
    fields: Object.entries(map || {}).map(([to, from]) => ({ from, to })),
  }))
  const assertions = [],
    warnings = [],
    contracts = [],
    terms = new Map()
  const overlays = root.metadata?.['orgkit.domains']
  if (overlays !== undefined && !plain(overlays)) warnings.push('Ignored invalid blueprint domains')
  const used = new Set()
  let budget = 0
  for (const [ref, { manifest: m, sha256 }] of resolved) {
    if (m.kind !== 'Capability') continue
    used.add(ref)
    const standard = release(sha256)
    const row = m.schema.type === 'array' ? m.schema.items : m.schema
    const properties = row?.properties || {}
    contracts.push({
      standard,
      cardinality: m.schema.type,
      fields: Object.entries(properties).map(([name, value]) => ({
        name,
        datatype: value.type,
        required: !!row.required?.includes(name),
      })),
      actions: Object.entries(m.actions || {}).map(([name, a]) => ({
        name,
        effect: a.effect || 'unspecified',
      })),
      events: Object.keys(m.events || {}),
    })
    for (const [scope, input] of [
      ['publisher', m.metadata?.['orgkit.domain']],
      ['blueprint', overlays?.[ref]],
    ]) {
      if (input === undefined) continue
      budget += Buffer.byteLength(JSON.stringify(input))
      ensure(budget <= 131072, 'Too much domain metadata. Inspect a smaller blueprint.')
      try {
        const claim = await domain(input, properties, scope, standard)
        assertions.push(claim)
        for (const field of claim.fields) {
          if (!terms.has(field.predicate)) terms.set(field.predicate, [])
          terms
            .get(field.predicate)
            .push({
              standard,
              name: field.name,
              assertion: claim['@id'],
              datatype: properties[field.name].type,
            })
        }
      } catch {
        warnings.push('Ignored unsupported ' + scope + ' domain for ' + ref)
      }
    }
  }
  if (plain(overlays) && Object.keys(overlays).some((ref) => !used.has(ref)))
    warnings.push('Some blueprint domains refer to absent contract versions')
  const matches = []
  for (const [predicate, fields] of terms) {
    if (new Set(fields.map((f) => f.standard)).size < 2) continue
    matches.push({ predicate, fields, sameType: new Set(fields.map((f) => f.datatype)).size === 1 })
  }
  const result = {
    '@context': context,
    '@id': id,
    '@type': 'prov:Plan',
    title: root.title,
    ref: root.name + '@' + root.version,
    packages,
    systems,
    flows,
    contracts,
    workflows,
    assertions,
    matches,
    warnings,
  }
  ensure(
    Buffer.byteLength(JSON.stringify(result)) <= 2 * MAX_BYTES,
    'Model too large. Inspect a smaller blueprint.',
  )
  return result
}
