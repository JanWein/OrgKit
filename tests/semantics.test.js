import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import jsonld from 'jsonld'
import { fixture } from './support.js'
import { compose } from '../core/compose.js'
import { operatingModel } from '../core/semantics.js'
import { read, write } from '../core/io.js'
import { publish, openCatalog } from '../core/registry.js'

test('model projects a pinned design to JSON-LD with separate named graphs and no runtime values', async (t) => {
  const { root, policy, base, catalog, state } = await fixture(t)
  const plan = await compose(catalog, root)
  const m = await operatingModel(catalog, root, plan)
  assert.equal(m.systems.length, 4)
  assert.equal(m.flows.length, 3)
  assert.deepEqual(m.warnings, [])
  assert.equal(m.assertions.length, 2)
  assert.equal(m.matches.length, 1)
  assert.deepEqual(m.matches[0].fields.map((f) => f.name).sort(), ['email', 'to'])
  assert.equal(m.matches[0].predicate, 'https://schema.org/email')
  assert.ok(m.packages.every((p) => p.signer && p.sha256))
  assert.ok(
    m.flows.every(
      (f) =>
        m.systems.some((s) => s['@id'] === f.source) && m.systems.some((s) => s['@id'] === f.target),
    ),
  )
  const rdf = await jsonld.toRDF(m, { format: 'application/n-quads', safe: true })
  assert.match(
    rdf,
    /<urn:example:sales:contact> <http:\/\/www.w3.org\/ns\/prov#wasAttributedTo> <urn:example:roles:account-owner> <urn:orgkit:assertion:/,
  )
  assert.match(rdf, /<https:\/\/schema.org\/hasPart> <urn:orgkit:design:/)
  assert.doesNotMatch(JSON.stringify(m), /sqlite3|deployment\/|\.mjs|\.key|127\.0\.0|inputs|review":/)
  const lock = resolve(base, 'plan.lock.json')
  await write(lock, plan.lock)
  const blueprint = resolve(base, 'design.json')
  await write(blueprint, root)
  const cli = () =>
    promisify(execFile)(process.execPath, [
      'bin/orgkit.js',
      'model',
      blueprint,
      '--locked',
      lock,
      '--policy',
      policy,
      '--state',
      state,
    ])
  assert.deepEqual(JSON.parse((await cli()).stdout), m)
  assert.ok(!existsSync(resolve(state, 'state.json')))
  root.nodes.audience.inputs.limit = 1
  await write(blueprint, root)
  await assert.rejects(cli(), /differ from lock/)
})

test('incompatible community assertions coexist and unsafe contexts are skipped without changing composition', async (t) => {
  const { root, base, catalog, policy } = await fixture(t)
  const original = catalog.packages.get('atlas/contacts@1.0.0').manifest
  const domain = root.metadata['orgkit.domains']['atlas/contacts@1.0.0']
  const next = structuredClone(original)
  next.version = '1.0.1'
  next.metadata['orgkit.domain'] = {
    ...domain,
    '@context': { ...domain['@context'], email: 'urn:example:contact:mailbox' },
  }
  const key = resolve(base, 'keys/atlas.key')
  await publish(next, resolve(base, 'registries/atlas'), key)
  root.provides.directory = 'atlas/contacts@1.0.1'
  root.exports.directory = 'another.contacts'
  root.nodes.another = { use: 'atlas/sqlite-crm@1.0.2' }
  const component = structuredClone(catalog.packages.get('atlas/sqlite-crm@1.0.0').manifest)
  component.version = '1.0.2'
  component.provides.contacts = root.provides.directory
  await publish(component, resolve(base, 'registries/atlas'), key)
  root.metadata['orgkit.domains'][root.provides.directory] = domain
  const cat = await openCatalog(policy)
  const plan = await compose(cat, root)
  const m = await operatingModel(cat, root, plan)
  const claims = m.assertions.filter((c) => c.meaning === domain['@id'])
  assert.equal(claims.length, 3)
  assert.equal(new Set(claims.map((c) => c['@id'])).size, 3)
  assert.ok(
    claims
      .find((c) => c.scope === 'publisher')
      .fields.some((f) => f.predicate === 'urn:example:contact:mailbox'),
  )
  for (const unsafe of [
    { '@context': 'https://example.org/context' },
    { '@context': { '@import': 'https://example.org/context' } },
    { '@context': { email: { '@id': 'https://example.org/', '@context': 'https://example.org' } } },
    { '@id': 'urn:orgkit:design:fake' },
    { '@graph': [] },
    { 'prov:wasAttributedTo': { '@id': 'urn:example:foo', '@context': 'https://example.org' } },
  ]) {
    root.metadata['orgkit.domains'][root.provides.directory] = { ...domain, ...unsafe }
    const changed = await compose(cat, root)
    const result = await operatingModel(cat, root, changed)
    assert.equal(result.warnings.length, 1)
    assert.equal(result.assertions.length, m.assertions.length - 1)
    assert.deepEqual(changed.steps, plan.steps)
    assert.doesNotMatch(JSON.stringify(result), /example.org\/context|design:fake/)
  }
})
