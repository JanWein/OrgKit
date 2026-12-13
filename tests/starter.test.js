import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { install } from '../core/ecosystem.js'
import { read, write } from '../core/io.js'
import { prepareRelease } from '../core/pins.js'
import { keygen, openCatalog, publish, publicFingerprint } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { starter } from '../core/starter.js'
import { fixture, scratch } from './support.js'

test('three independent publishers contribute a typed value, local adapter and nested blueprint', async (t) => {
  const dir = await scratch(t)
  const policy = resolve(dir, 'policy.json')
  await write(policy, { sources: {}, providers: {} })
  async function release(path, manifest) {
    const namespace = manifest.name.split('/')[0]
    const { publicKey, privateKey } = await keygen(resolve(dir, 'keys', namespace))
    const location = resolve(dir, 'registries', namespace)
    await publish(manifest, location, privateKey)
    const p = await read(path)
    p.sources[namespace] = {
      publicKey,
      location,
      fingerprint: publicFingerprint(await readFile(publicKey)),
    }
    await write(path, p)
    return { location, privateKey }
  }
  const cap = await starter('capability', 'contracts/ticket', resolve(dir, 'contract'))
  assert.deepEqual((await readdir(cap.folder)).sort(), [
    '.gitattributes',
    '.gitignore',
    'README.md',
    'capability.json',
  ])
  const contract = await read(cap.manifest)
  contract.schema = {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1 }, open: { type: 'boolean' } },
    required: ['id', 'open'],
    additionalProperties: false,
  }
  await release(policy, contract)
  const contractRef = 'contracts/ticket@1.0.0'
  const component = await starter(
    'component',
    'tools/fixture',
    resolve(dir, 'component'),
    policy,
    contractRef,
  )
  const m = await read(component.manifest)
  assert.deepEqual(m.inputs.properties.value, contract.schema)
  assert.deepEqual(m.provides, { value: contractRef })
  const { location, privateKey } = await release(policy, m)
  await publishAdapter('tools/adapter', '1.0.0', component.adapter, location, privateKey)
  const source = 'tools/fixture@1.0.0'
  const project = await starter('blueprint', 'projects/triage', resolve(dir, 'project'), policy, source)
  const blueprint = await read(project.manifest)
  const unapproved = await openCatalog(policy)
  const guide = await readFile(resolve(project.folder, 'README.md'), 'utf8')
  assert.ok(guide.includes(unapproved.packages.get(source).sha256))
  assert.ok(guide.includes(unapproved.packages.get(source).signer))
  assert.ok(!guide.includes(dir))
  const inputs = { value: { id: 17, open: false } }
  assert.deepEqual(unapproved.policy.providers, {})
  await assert.rejects(compose(unapproved, blueprint, inputs), /Provider denied/)
  const args = [policy, source, 'tools/adapter@1.0.0', resolve(dir, 'stage')]
  const { review } = await install(...args)
  const { output } = await install(...args, review)
  const catalog = await openCatalog(output)
  await assert.rejects(compose(catalog, blueprint, { value: { id: 0, open: true } }), /minimum|>= 1/)
  const plan = await compose(catalog, blueprint, inputs)
  await release(output, prepareRelease(catalog, blueprint, plan).manifest)
  const nested = await starter(
    'blueprint',
    'client/department',
    resolve(dir, 'client'),
    output,
    'projects/triage@1.0.0',
  )
  const approved = await openCatalog(output)
  assert.equal(new Set([...approved.packages.values()].map((record) => record.signer)).size, 3)
  const root = await read(nested.manifest)
  const pinned = await compose(approved, root, inputs)
  const engine = runtime(approved, resolve(dir, 'deployment'))
  assert.deepEqual((await engine.apply(pinned)).outputs, inputs)
  assert.deepEqual(
    (await engine.apply(await compose(approved, root, inputs, pinned.lock))).outputs,
    inputs,
  )
  assert.deepEqual(
    (await engine.status()).map((r) => r.healthy),
    [true],
  )
  assert.deepEqual(await engine.destroy(), ['source/source'])
  assert.deepEqual(await engine.destroy(), [])
})

test('parent bindings, defaults and explicit inputs survive an additional composition level', async (t) => {
  const { base, policy, root, catalog: initial } = await fixture(t)
  const source = initial.packages.get('relay/segment@1.0.0').manifest
  source.version = '1.0.1'
  source.inputs.required = ['stage']
  delete source.inputs.properties.limit.default
  await publish(source, resolve(base, 'registries/relay'), resolve(base, 'keys/relay.key'))
  const segment = await starter(
    'blueprint',
    'relay/group',
    resolve(base, 'group'),
    policy,
    'relay/segment@1.0.1',
  )
  const wrapper = await read(segment.manifest)
  assert.deepEqual(wrapper.nodes.source.bindings, { source: '$parent.source' })
  assert.ok(wrapper.inputs.required.includes('limit'))
  assert.match(await readFile(resolve(segment.folder, 'README.md'), 'utf8'), /Required parent bindings/)
  await publish(wrapper, resolve(base, 'registries/relay'), resolve(base, 'keys/relay.key'))
  const catalog = await openCatalog(policy)
  await assert.rejects(compose(catalog, wrapper, { limit: 3 }), /missing binding source/)
  root.nodes.audience.use = 'relay/group@1.0.0'
  root.nodes.audience.inputs = {}
  await assert.rejects(compose(catalog, root), /required property 'limit'/)
  root.nodes.audience.inputs = { limit: 3 }
  const plan = await compose(catalog, root)
  const step = plan.steps.find((s) => s.id === 'audience/source')
  assert.deepEqual(step.inputs, { stage: 'Customer', limit: 3 })
  assert.equal(step.bindings.source.id, 'sales/crm')
  assert.equal(plan.steps.find((s) => s.id === 'welcome').bindings.source.id, step.id)
})

test('unsupported contracts, unapproved refs and existing folders produce no replacement files', async (t) => {
  const { base, policy, catalog } = await fixture(t)
  const directory = resolve(base, 'draft')
  const make = (ref, kind = 'component') => starter(kind, 'tools/sample', directory, policy, ref)
  await assert.rejects(make('atlas/contacts@1.0.0'), /actions or events/)
  await assert.rejects(make('relay/segment@1.0.0'), /Capability/)
  await assert.rejects(make('relay/drafts@1.0.0', 'blueprint'), /Component or Blueprint/)
  await assert.rejects(make('relay/drafts@^1.0.0'), /exact/)
  await assert.rejects(make('nobody/absent@1.0.0'), /approved catalog/)
  await assert.rejects(make('relay/drafts@1.0.0', 'capability'), /takes no --from/)
  await assert.rejects(starter('capability', '../invalid', directory), /pattern/)
  const cap = catalog.packages.get('relay/drafts@1.0.0').manifest
  await publish(
    { ...cap, version: '1.0.1', events: { created: { type: 'string' } } },
    resolve(base, 'registries/relay'),
    resolve(base, 'keys/relay.key'),
  )
  await assert.rejects(make('relay/drafts@1.0.1'), /actions or events/)
  const restricted = await read(policy)
  restricted.sources.relay.revoked = [catalog.packages.get('relay/drafts@1.0.0').sha256]
  const otherPolicy = resolve(base, 'restricted.json')
  await write(otherPolicy, restricted)
  await assert.rejects(
    starter('component', 'tools/revoked', directory, otherPolicy, 'relay/drafts@1.0.0'),
    /approved catalog/,
  )
  await assert.rejects(readdir(directory), { code: 'ENOENT' })
  const draft = await make('relay/drafts@1.0.0')
  const original = await read(draft.manifest)
  await assert.rejects(starter('capability', 'tools/fresh', directory), { code: 'EEXIST' })
  assert.deepEqual(await read(draft.manifest), original)
  assert.ok(!(await readdir(directory)).includes('capability.json'))
})
