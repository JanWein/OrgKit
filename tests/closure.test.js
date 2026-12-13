import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { blueprintClosure } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { pretty, read, sha } from '../core/io.js'
import { prepareRelease } from '../core/pins.js'
import { openCatalog, publish } from '../core/registry.js'
import { fixture } from './support.js'

const ref = 'relay/follow-up@1.0.0'
const selections = (m) => m.metadata['orgkit.dependencies'].selections

async function prepared(t) {
  const { base, catalog, policy } = await fixture(t)
  const root = await read('examples/follow-up.json')
  root.name = 'relay/follow-up'
  const plan = await compose(catalog, root)
  const { manifest } = prepareRelease(catalog, root, plan)
  const sign = (m) => publish(m, resolve(base, 'registries/relay'), resolve(base, 'keys/relay.key'))
  await sign(manifest)
  return { sign, policy, catalog: await openCatalog(policy) }
}

test('verified nested workflow closure matches composition with no grants or runtime configuration', async (t) => {
  const { sign, catalog, policy } = await prepared(t)
  const outer = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'relay/teams',
    version: '1.0.0',
    title: 'Teams',
    nodes: { first: { use: ref }, second: { use: ref } },
    provides: { drafts: 'relay/drafts@1.0.0' },
    exports: { drafts: 'first.drafts' },
  }
  const plan = await compose(catalog, outer)
  await sign(prepareRelease(catalog, outer, plan).manifest)
  const { packages } = await openCatalog(policy)
  const key = 'relay/teams@1.0.0'
  const expected = new Set([key])
  for (const [request, pin] of Object.entries(plan.lock.selections))
    expected.add(request.split('@')[0] + '@' + pin.version)
  assert.deepEqual(blueprintClosure({ packages }, key), expected)
  assert.ok(expected.has('north/queue@1.0.0'))
  assert.ok(!expected.has('atlas/sqlite-crm@1.0.0'))
  // A scoped selection must still match when an outer export already selected it.
  const inner = selections(packages.get(ref).manifest)
  inner['relay/drafts@1.0.0'].signer = 'f'.repeat(64)
  assert.throws(() => blueprintClosure({ packages }, key), /Conflicting blueprint pins/)
})

test('the graph rejects extra or missing pins, incompatible releases and invalid links', async (t) => {
  const { catalog } = await prepared(t)
  const crm = 'atlas/sqlite-crm@^1.0.0'
  const run = (change, error) => {
    const packages = structuredClone(catalog.packages)
    const m = packages.get(ref).manifest
    change(m, selections(m), packages)
    assert.throws(() => blueprintClosure({ packages }, ref), error)
  }
  assert.throws(() => blueprintClosure(catalog, 'relay/follow-up@^1.0.0'), /exact signed/)
  assert.throws(() => blueprintClosure(catalog, 'north/sales-hub@1.0.0'), /prepared Blueprint/)
  run((m) => {
    m.exports = {}
  }, /Export at least one/)
  run((m, p) => {
    delete p[crm]
  }, /Missing blueprint dependency/)
  run((m, p) => {
    p['other/hidden@1.0.0'] = p[crm]
  }, /Unused blueprint dependency/)
  run((m, p) => {
    p[crm].version = '2.0.0'
  }, /No compatible release/)
  for (const key of ['sha256', 'signer'])
    run((m, p) => {
      p[crm][key] = '0'.repeat(64)
    }, /reviewed version, digest or signer/)
  run((m, p, packages) => packages.delete('atlas/sqlite-crm@1.1.0'), /No compatible release/)
  run((m) => {
    m.nodes.inbox.use = 'relay/drafts@1.0.0'
  }, /cannot be instantiated/)
  run((m) => {
    m.provides.drafts = 'north/inbox@1.0.0'
  }, /not a Capability/)
  run((m) => {
    m.nodes.welcome.bindings.source = 'inbox.queue'
  }, /incompatible binding/)
  run((m) => {
    m.nodes.welcome.bindings.source = 'welcome.drafts'
  }, /dependency cycle/)
  run((m) => {
    m.exports.file = 'welcome.drafts'
  }, /incompatible export/)
  run((m) => {
    m.workflows.followup.invoke = 'inbox.queue.missing'
  }, /Unknown workflow port operation/)
  run((m) => {
    m.workflows.followup.map = { file: 'rows', rows: 'file' }
  }, /Incompatible workflow mapping/)
  run((m) => {
    m.workflows.followup.when = { unknown: 1 }
  }, /Unknown workflow condition/)
  run((m) => {
    m.nodes.audience.inputs = { ...m.nodes.audience.inputs, unexpected: { $input: 'missing' } }
  }, /Unknown or invalid parent input/)
  run((m) => {
    m.nodes.audience.inputs.limit = 'twenty'
  }, /limit must be/)
  run((m) => {
    m.nodes.inbox.transfer = 'queue'
  }, /one-time transfers/)
  run((m, p, packages) => {
    packages.get('north/sales-hub@1.0.0').manifest.moves = { crm: 'old' }
  }, /one-time moves/)
  run((m, p, packages) => {
    packages.get('north/sales-hub@1.0.0').manifest.nodes.crm.use = m.nodes.sales.use
  }, /Recursive package cycle/)
})

test('expansion limits count depth and repeated instances even when references are shared', async (t) => {
  const { catalog } = await prepared(t)
  const m = catalog.packages.get(ref).manifest
  const sales = catalog.packages.get('north/sales-hub@1.0.0').manifest
  const saved = structuredClone(catalog.packages)
  for (let i = 0; i < 80; i++) {
    m.nodes['sales-' + i] = m.nodes.sales
    sales.nodes['crm-' + i] = sales.nodes.crm
  }
  assert.throws(() => blueprintClosure(catalog, ref), /Composition exceeds limits/)

  // The original sales branch has two levels beneath the root.
  const root = saved.get(ref).manifest
  const { signer } = saved.get('north/sales-hub@1.0.0')
  for (let i = 1; i <= 23; i++) {
    const manifest = { ...sales, name: 'north/group-' + i, nodes: { crm: root.nodes.sales } }
    const sha256 = sha(pretty(manifest))
    const key = manifest.name + '@' + manifest.version
    saved.set(key, { manifest, sha256, signer })
    selections(root)[key] = { version: manifest.version, sha256, signer }
    root.nodes.sales = { use: key }
    if (i === 22) assert.ok(blueprintClosure({ packages: saved }, ref).has(key))
  }
  assert.throws(() => blueprintClosure({ packages: saved }, ref), /Composition exceeds limits/)
})
