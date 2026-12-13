import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { fixture } from './support.js'
import { read, write, pretty, sha } from '../core/io.js'
import { publish, keygen, openCatalog } from '../core/registry.js'
import { compose } from '../core/compose.js'
import { prepareRelease } from '../core/pins.js'
import { runtime } from '../core/runtime.js'

test('reviewed release shares transitive package selections and keeps the receiving organization in control', async (t) => {
  const { base, root, catalog, policy } = await fixture(t)
  const file = (name) => resolve(base, name)
  const cmd = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
          cwd: base,
          windowsHide: true,
        })
      ).stdout,
    )
  root.name = 'studio/onboarding'
  root.inputs = {
    type: 'object',
    properties: { region: { type: 'string' } },
    required: ['region'],
    additionalProperties: false,
  }
  root.nodes.sales.inputs = { region: { $input: 'region' } }
  await write(file('draft.json'), root)
  await write(file('private.json'), { region: 'Americas' })
  const args = [
    'prepare',
    'draft.json',
    '--policy',
    policy,
    '--input',
    'private.json',
    '--save',
    'release.json',
  ]
  const result = await cmd(...args)
  assert.ok(result.inspect.includes('nodes.audience.inputs.limit'))
  assert.ok(!result.inspect.includes('nodes.sales.inputs.region'))
  assert.doesNotMatch(JSON.stringify(result), /Americas|providers|\.mjs|\.key|\.pub|workerPin/)
  const manifest = await read(file('release.json'))
  assert.equal(sha(pretty(manifest)), result.review)
  assert.equal(result.published, false)
  assert.deepEqual(result.manifest, manifest)
  const pins = manifest.metadata['orgkit.dependencies'].selections
  const dep = 'atlas/sqlite-crm@^1.0.0'
  assert.equal(pins[dep].version, '1.1.0')
  await assert.rejects(cmd(...args), /EEXIST/)
  const { privateKey } = await keygen(file('studio'))
  const send = ['publish', 'release.json', 'studio-store', '--key', privateKey]
  await assert.rejects(cmd(...send), /review/)
  await write(file('release.json'), { ...manifest, title: 'After review' })
  await assert.rejects(cmd(...send, '--review', result.review), /review/)
  assert.equal(existsSync(file('studio-store')), false)
  await write(file('release.json'), manifest)
  assert.equal((await cmd(...send, '--review', result.review)).sha256, result.review)
  const config = structuredClone(catalog.policy)
  config.sources.studio = { location: 'studio-store', publicKey: 'studio.pub' }
  await write(file('consumer.json'), config)
  const next = structuredClone(catalog.packages.get('atlas/sqlite-crm@1.1.0').manifest)
  next.version = '1.2.0'
  await publish(next, file('registries/atlas'), file('keys/atlas.key'))
  const consumer = await openCatalog(file('consumer.json'))
  const parent = {
    kind: 'Blueprint',
    apiVersion: 'orgkit/v1',
    name: 'partner/company',
    version: '1.0.0',
    title: 'Partner',
    nodes: { team: { use: 'studio/onboarding@1.0.0', inputs: { region: 'Europe' } } },
    provides: { file: 'relay/table@1.0.0' },
    exports: { file: 'team.file' },
  }
  const plan = await compose(consumer, parent)
  const floating = await compose(consumer, root, { region: 'Europe' })
  assert.equal(floating.lock.selections[dep].version, '1.2.0')
  assert.equal(plan.lock.selections[dep].version, '1.1.0')
  assert.equal(plan.steps.find((s) => s.id === 'team/sales/crm').inputs.region, 'Europe')
  await assert.rejects(compose(consumer, parent, {}, undefined, floating.lock), /reviewed version/)
  const engine = runtime(consumer, file('partner'))
  assert.ok((await engine.apply(plan)).outputs.file.rows > 0)
  await engine.destroy()
  delete consumer.policy.providers['atlas/directory']
  await assert.rejects(compose(consumer, parent), /Provider denied/)
})

test('pin validation rejects substituted signers, missing or surplus pins, changed bytes and sibling conflicts', async (t) => {
  const { root, catalog, base, policy } = await fixture(t)
  const { manifest } = prepareRelease(catalog, root, await compose(catalog, root))
  const key = 'atlas/sqlite-crm@^1.0.0'
  for (const [mutate, reason] of [
    [
      (p) => {
        delete p[key]
      },
      /Missing blueprint dependency/,
    ],
    [
      (p) => {
        p[key].signer = '1'.repeat(64)
      },
      /reviewed version/,
    ],
    [
      (p) => {
        p[key].sha256 = '2'.repeat(64)
      },
      /reviewed version/,
    ],
    [
      (p) => {
        p['mirror/item@1.0.0'] = p[key]
      },
      /Unused blueprint dependency/,
    ],
    [
      (p) => {
        p[key].extra = true
      },
      /Unrecognized key/,
    ],
  ]) {
    const changed = structuredClone(manifest)
    mutate(changed.metadata['orgkit.dependencies'].selections)
    await assert.rejects(compose(catalog, changed), reason)
  }
  const exact = structuredClone(manifest)
  exact.name = 'atlas/another'
  const older = catalog.packages.get('atlas/sqlite-crm@1.0.0')
  exact.metadata['orgkit.dependencies'].selections[key] = {
    version: '1.0.0',
    sha256: older.sha256,
    signer: older.signer,
  }
  await publish(exact, resolve(base, 'registries/atlas'), resolve(base, 'keys/atlas.key'))
  for (const name of ['aaa', 'zzz']) {
    const parent = structuredClone(root)
    parent.nodes[name] = { use: 'atlas/another@1.0.0' }
    await assert.rejects(compose(await openCatalog(policy), parent), /Conflicting versions/)
  }
})
