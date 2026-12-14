// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { inventory } from '../core/artifacts.js'
import { compose } from '../core/compose.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { examples } from '../core/setup.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

async function setup(t) {
  let server
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  t.after(async () => {
    delete process.env[tokenEnv]
    if (server?.listening) await new Promise((done) => server.close(done))
  })
  const base = await scratch(t)
  const file = (path) => resolve(base, path)
  const source = await read(resolve(examples, 'packages/atlas/sqlite-crm-1.1.0.json'))
  const target = { ...source, name: 'north/portable', provider: 'north/local', title: 'Portable CRM' }
  const capability = await read(resolve(examples, 'packages/atlas/contacts-1.0.0.json'))
  const sources = {}
  for (const ns of ['atlas', 'north']) {
    const { publicKey } = await keygen(file(ns))
    sources[ns] = { publicKey, location: file('registries/' + ns) }
  }
  async function release(manifest) {
    const ns = manifest.name.split('/')[0]
    return (await publish(manifest, sources[ns].location, file(ns + '.key'))).sha256
  }
  const route = {
    resource: 'crm',
    port: 'contacts',
    contract: source.provides.contacts,
    contractSha256: await release(capability),
    from: source.name + '@' + source.version,
    fromSha256: await release(source),
    to: target.name + '@' + target.version,
    toSha256: await release(target),
  }
  const config = file('worker.json')
  const policy = file('worker-policy.json')
  await write(config, {
    apiVersion: 'orgkit/worker-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'remote',
    clients: { team: { policy, tokenEnv } },
  })
  const providers = {}
  for (const [component, path] of [
    [source, 'providers/directory.mjs'],
    [target, 'external/portable.mjs'],
  ]) {
    const adapter = resolve(examples, path)
    providers[component.provider] = {
      runner: 'node',
      file: adapter,
      sha256: sha(await readFile(adapter)),
      packages: [component.name],
      durableApply: [component.name],
      actions: ['atlas/contacts#search'],
      migrate: [route.contract],
      migrationRoutes: [route],
    }
  }
  const save = () => write(policy, { sources, providers })
  await save()
  server = await worker(config)
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/execute'
  const controller = structuredClone(providers)
  for (const grant of Object.values(controller)) {
    delete grant.file
    Object.assign(grant, { runner: 'remote', endpoint, tokenEnv })
  }
  await write(file('client.json'), { sources, providers: controller })
  const catalog = await openCatalog(file('client.json'))
  const engine = runtime(catalog, file('deploy'))
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'team/contacts',
    version: '1.0.0',
    title: 'Contacts',
    nodes: { crm: { use: route.from, inputs: { region: 'Europe' } } },
    provides: source.provides,
    exports: { contacts: 'crm.contacts' },
  }
  const initial = await engine.apply(await compose(catalog, root))
  assert(initial.outputs.contacts.length && initial.outputs.contacts.every((c) => c.region === 'Europe'))
  // A new component precedes the transfer in plan order. A late check would
  // leave a resource or a journal even if it blocked the private snapshot.
  const next = await compose(catalog, {
    ...root,
    nodes: { archive: { use: route.to }, crm: { use: route.to, transfer: 'contacts' } },
  })
  // Observe only the operations on the wire and the target's readback. All
  // requests, including preflights, still go to the authenticated HTTP worker.
  const calls = []
  const send = globalThis.fetch
  let readback
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), endpoint)
    const { request: r } = JSON.parse(options.body)
    calls.push([r.package, r.op])
    const response = await send(url, options)
    if (r.package === target.name && r.op === 'snapshot') readback = await response.clone().json()
    return response
  })
  return { file, source, target, route, providers, save, engine, next, calls, readback: () => readback }
}

test('remote route refusals precede all effects and a reviewed retry verifies the complete target copy', async (t) => {
  const { file, source, target, route, providers, save, engine, next, calls, readback } = await setup(t)
  const { changes, review } = await engine.plan(next)
  assert.deepEqual(
    changes.map((c) => c.operation),
    ['create', 'transfer'],
  )
  assert.deepEqual(changes[1].migrationRoute, route)
  assert.deepEqual(calls, [])
  const before = await inventory(file('deploy'))
  const remote = await inventory(file('remote'))
  const checks = [
    [source.name, 'check-migration'],
    [target.name, 'check-migration'],
  ]
  for (const [participant, routes] of [
    [source, [{ ...route, toSha256: sha('unapproved target') }]],
    [target, [{ ...route, fromSha256: sha('unapproved source') }]],
    [target, undefined],
  ]) {
    const grant = providers[participant.provider]
    grant.migrationRoutes = routes
    await save()
    assert.equal((await engine.plan(next)).review, review)
    assert.deepEqual(calls, [])
    await assert.rejects(engine.apply(next, { review }), /Worker migration route denied/)
    assert.deepEqual(calls.splice(0), participant === source ? checks.slice(0, 1) : checks)
    assert.deepEqual(await inventory(file('deploy')), before)
    assert.deepEqual(await inventory(file('remote')), remote)
    grant.migrationRoutes = [route]
  }
  await save()
  const result = await engine.apply(next, { review })
  assert.deepEqual(calls, [
    ...checks,
    [target.name, 'apply'],
    [source.name, 'snapshot'],
    [target.name, 'apply'],
    [target.name, 'snapshot'],
  ])
  assert.deepEqual(readback(), { ok: true, snapshotDigest: digest(result.outputs.contacts) })
  assert(result.resources.every((r) => r.location === 'remote' && r.status === 'ready'))
  const found = await engine.invoke('crm', 'contacts', 'search', { query: 'Sam Rivera' })
  assert.equal(found.length, 1)
  assert.equal(found[0].region, 'Americas')
  assert.deepEqual(
    (await read(file('deploy/retained.json'))).map((r) => r.package),
    [source.name],
  )
})
