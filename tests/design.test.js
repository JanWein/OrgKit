import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { blueprintClosure, designBlueprint } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { pretty, read, sha, write } from '../core/io.js'
import { prepareRelease } from '../core/pins.js'
import { openCatalog, publish } from '../core/registry.js'
import { fixture } from './support.js'

const field = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const rootName = 'relay/follow-up'
const release = rootName + '@1.0.0'
const design = (catalog, root) => designBlueprint({ packages: catalog.packages }, { root })

test('the design and authorized publication agree on signed dependencies, bindings and bytes', async (t) => {
  const { base, catalog, policy } = await fixture(t)
  const root = await read('examples/follow-up.json')
  root.name = rootName
  root.inputs = field(
    {
      territory: { type: 'string' },
      rows: { type: 'number' },
      note: { type: 'string', default: 'inspect-me' },
    },
    ['note', 'rows'],
  )
  root.nodes.sales.inputs = { region: { $input: 'territory' } }
  root.nodes.audience.inputs.limit = { $input: 'rows' }
  const result = design(catalog, root)
  const plan = await compose(catalog, root, { territory: 'Europe', rows: 5 })
  const normal = prepareRelease(catalog, root, plan)
  assert.deepEqual(result.manifest, normal.manifest)
  assert.equal(result.review, normal.review)
  assert.deepEqual(result.inspect, normal.inspect)
  assert.deepEqual(result.parameters, ['rows', 'territory'])
  assert.deepEqual(
    result.resources,
    plan.steps.map(({ id, package: pkg, version, provider, bindings, provides }) => ({
      id,
      package: pkg,
      version,
      provider,
      bindings,
      provides,
    })),
  )
  assert.deepEqual(
    result.workflows,
    plan.workflows.map(({ name, on, invoke, approval }) => ({ name, on, invoke, approval })),
  )
  const sign = (m) => publish(m, resolve(base, 'registries/relay'), resolve(base, 'keys/relay.key'))
  await sign(result.manifest)
  const imported = await openCatalog(policy)
  assert.equal(blueprintClosure(imported, release).size, result.dependencies + 1)
  assert.throws(() => design(imported, root), /new release version/)
  const parent = {
    apiVersion: 'orgkit/v1',
    name: 'local/teams',
    kind: 'Blueprint',
    title: 'Teams',
    version: '1.0.0',
    nodes: { team: { use: release, inputs: { territory: 'Europe', rows: 4 } } },
    provides: { file: root.provides.file },
    exports: { file: 'team.file' },
  }
  const reuse = design(imported, parent)
  assert.deepEqual(reuse.parameters, [])
  assert.equal(reuse.workflows[0].invoke, 'team/inbox.queue.open')
  assert.equal(
    reuse.resources.find((r) => r.id === 'team/audience').bindings.source.id,
    'team/sales/crm',
  )
  // An optional field can still be needed by a nested binding. A concrete
  // parent value must pass the receiving schema, even across a signed layer.
  delete parent.nodes.team.inputs.territory
  assert.throws(() => design(imported, parent), /Missing forwarded input/)
  parent.nodes.team.inputs.territory = 'Mars'
  assert.throws(() => design(imported, parent), /region must be/)
  // An operator still has to supply values in the overlap at plan time.
  await assert.rejects(
    compose(imported, result.manifest, { territory: 'Europe', rows: 1.5 }),
    /limit must be/,
  )
})

test('forwarded fields reject incompatible types, missing declarations, disjoint choices and impossible integer ranges', async (t) => {
  const { catalog } = await fixture(t)
  const root = await read('examples/follow-up.json')
  root.inputs = field({ region: { type: 'string' } }, ['undeclared'])
  root.nodes.sales.inputs = { region: { $input: 'region' } }
  const check = () => design(catalog, root)
  assert.throws(check, /Undeclared blueprint input/)
  root.inputs.required = []
  const props = root.inputs.properties
  props.region = { type: 'number' }
  assert.throws(check, /Incompatible forwarded input/)
  props.region = { type: 'string', enum: ['Mars'] }
  assert.throws(check, /No common allowed value/)
  props.region = { type: 'string', enum: ['Mars', 'Europe'], default: 'Mars' }
  assert.throws(check, /Forwarded default/)
  props.region.default = 'Europe'
  props.count = { type: 'number', minimum: 1.2, maximum: 1.8 }
  root.nodes.audience.inputs.limit = { $input: 'count' }
  assert.throws(check, /No common range/)
  props.count.maximum = 2
  assert.deepEqual(check().parameters, ['count'])
  root.nodes.audience.inputs.limit = 2
  assert.deepEqual(check().parameters, [])
})

test('independent sibling pins cannot silently override each other in a draft', async (t) => {
  const { catalog, base, policy } = await fixture(t)
  const root = await read('examples/follow-up.json')
  root.name = rootName
  const older = structuredClone(catalog.packages)
  older.delete('atlas/sqlite-crm@1.1.0')
  for (const [version, packages] of [
    ['1.0.0', older],
    ['1.1.0', catalog.packages],
  ]) {
    const { manifest } = design({ packages }, { ...root, version })
    await publish(manifest, resolve(base, 'registries/relay'), resolve(base, 'keys/relay.key'))
  }
  const imported = await openCatalog(policy)
  const pair = {
    apiVersion: 'orgkit/v1',
    name: 'local/teams',
    kind: 'Blueprint',
    title: 'Teams',
    version: '1.0.0',
    nodes: { a: { use: release }, b: { use: rootName + '@1.1.0' } },
    provides: { file: root.provides.file },
    exports: { file: 'a.file' },
  }
  assert.throws(() => design(imported, pair), /Conflicting versions/)
  pair.nodes.b.use = release
  const pinned = design(imported, pair)
  assert.equal(
    pinned.manifest.metadata['orgkit.dependencies'].selections['atlas/sqlite-crm@^1.0.0'].version,
    '1.0.0',
  )
  for (const key of ['signer', 'sha256']) {
    const catalog = structuredClone(imported)
    catalog.packages.get(release).manifest.metadata['orgkit.dependencies'].selections[
      'atlas/sqlite-crm@^1.0.0'
    ][key] = '0'.repeat(64)
    assert.throws(() => design(catalog, pair), /reviewed version, digest or signer/)
  }
})

test('the CLI exports only a fresh pinned manifest and rejects execution options', async (t) => {
  const { base, policy } = await fixture(t)
  const { sources } = await read(policy)
  await write(policy, { sources, providers: {} })
  const cli = resolve('bin/orgkit.js'),
    root = resolve('examples/follow-up.json')
  const run = (...options) =>
    promisify(execFile)(process.execPath, [cli, 'design', root, '--policy', policy, ...options], {
      cwd: base,
      windowsHide: true,
    })
  const saved = resolve(base, 'signed-later.json')
  for (const arg of [
    ['--locked', 'unused'],
    ['--input', 'unused'],
    ['--review', 'unused'],
    ['--state', 'other'],
    ['--prune'],
    ['extra'],
  ])
    await assert.rejects(run(...arg, '--save', saved), /Use design/)
  await assert.rejects(access(saved), { code: 'ENOENT' })
  const result = JSON.parse((await run('--save', saved)).stdout)
  assert.equal(result.scope, 'design')
  assert.equal(result.published, false)
  for (const key of ['lock', 'steps', 'expires', 'proposed']) assert(!Object.hasOwn(result, key))
  const bytes = await readFile(saved)
  assert.equal(bytes.toString(), pretty(result.manifest))
  assert.equal(sha(bytes), result.review)
  await assert.rejects(run('--save', saved), /EEXIST|already exists/i)
  assert.deepEqual(await readFile(saved), bytes)
  await assert.rejects(access(resolve(base, 'deployment')), { code: 'ENOENT' })
})
