import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { client } from '../core/client.js'
import { publishAdapter } from '../core/distribution.js'
import { install } from '../core/ecosystem.js'
import { hub } from '../core/hub.js'
import { read, write } from '../core/io.js'
import { executionPin, openCatalog } from '../core/registry.js'
import { revoke } from '../core/revocation.js'
import { scaffold } from '../core/setup.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

test('a live Hub or worker can independently revoke an installed adapter while a third project stays healthy', async (t) => {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const name = 'desk/notice'
  const publisher = await scaffold(name, file('publisher'))
  await publishAdapter(
    'desk/adapter',
    '1.0.0',
    file('publisher/adapter.mjs'),
    file('publisher/registries/desk'),
    file('publisher/keys/desk.key'),
  )
  const catalog = await openCatalog(publisher.policy)
  const snapshot = Object.fromEntries([...catalog.packages].map(([ref, entry]) => [ref, entry.sha256]))
  const sources = {
    desk: { location: 'publisher/registries/desk', publicKey: 'publisher/keys/desk.pub', snapshot },
  }
  await write(file('consumer.json'), { sources, providers: {} })
  const args = [file('consumer.json'), name + '@1.0.0', 'desk/adapter@1.0.0', file('stage')]
  const { review } = await install(...args)
  const { grant, output } = await install(...args, review)
  const { namespace, signer, release } = grant.origin
  assert.equal(signer, catalog.packages.get('desk/adapter@1.0.0').signer)
  const request = file('revoke.json')
  await write(request, { namespace, fingerprint: signer, revoked: [release] })

  const ids = ['gateway', 'executor', 'other']
  const credential = () => {
    const key = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
    process.env[key] = randomBytes(32).toString('hex')
    t.after(() => delete process.env[key])
    return key
  }
  const clients = {}
  for (const id of ids) {
    const policy = file(id + '-worker.json')
    await write(policy, await read(output))
    clients[id] = { policy, tokenEnv: credential() }
  }
  await write(file('worker.json'), { apiVersion: 'orgkit/worker-v1', storage: 'data', clients })
  const servers = []
  try {
    const executor = await worker(file('worker.json'))
    servers.push(executor)
    let calls = 0
    executor.on('request', () => calls++)
    const projects = {}
    const roles = {}
    const roots = {}
    for (const id of ids) {
      const remote = {
        runner: 'remote',
        endpoint: 'http://127.0.0.1:' + executor.address().port + '/v1/execute',
        tokenEnv: clients[id].tokenEnv,
        workerPin: executionPin(grant),
        packages: grant.packages,
        sha256: grant.sha256,
        origin: grant.origin,
        releases: grant.releases,
      }
      const policy = file(id + '-hub.json')
      await write(policy, { sources, providers: { [name]: remote } })
      const root = await read(publisher.blueprint)
      root.nodes.example.inputs = { message: id }
      roots[id] = root
      projects[id] = { root: file(id + '.json'), policy }
      await write(projects[id].root, root)
      roles[id] = { permissions: ['plan', 'deploy', 'destroy', 'status', 'history', 'reconcile'] }
    }
    const tokenEnv = credential()
    await write(file('hub.json'), {
      apiVersion: 'orgkit/hub-v1',
      storage: 'control',
      projects,
      identities: { operator: { tokenEnv, projects: roles } },
    })
    const gateway = await hub(file('hub.json'))
    servers.push(gateway)
    const api = (id) => client('http://127.0.0.1:' + gateway.address().port, id, tokenEnv)
    for (const id of ids) {
      const { review } = await api(id)('plan', { root: roots[id] })
      assert.equal((await api(id)('apply', { review })).outputs.value, id)
      assert.equal((await api(id)('status'))[0].healthy, true)
    }
    const records = async () => {
      const data = file('data')
      const paths = (await readdir(data, { recursive: true })).filter((p) => p.endsWith('message.txt'))
      const entries = await Promise.all(
        paths.map(async (p) => [p, await readFile(resolve(data, p), 'utf8')]),
      )
      return Object.fromEntries(entries)
    }
    const initial = await records()
    assert.deepEqual(Object.values(initial).sort(), [...ids].sort())
    for (const id of ['gateway', 'executor']) {
      const owner = api(id)
      const atHub = id === 'gateway'
      const policy = atHub ? projects[id].policy : clients[id].policy
      const peer = atHub ? clients[id].policy : projects[id].policy
      const reviewed = file(id + '-reviewed.json')
      const planned = await owner('plan', { destroy: true })
      const preview = await revoke(policy, request, reviewed)
      assert.equal(preview.affectedGrants[0].adapter, release)
      await revoke(policy, request, reviewed, preview.review)
      assert.equal((await owner('status'))[0].healthy, true)
      // Activation is a separate, atomic operator decision. Neither server restarts.
      await write(policy, await read(reviewed))
      assert.equal((await read(peer)).sources.desk.revoked, undefined)
      const before = calls
      const [denied] = await owner('status')
      assert.equal(denied.healthy, false)
      assert.match(denied.error, /Revoked adapter release/)
      assert.equal(calls - before, atHub ? 0 : 1)
      await assert.rejects(
        owner('apply', { review: planned.review, confirm: id }),
        atHub ? /Project policy changed/ : /Deployment changed/,
      )
      await assert.rejects(owner('reconcile', {}), /Revoked adapter release/)
      const { review } = await owner('plan', { destroy: true })
      await assert.rejects(owner('apply', { review, confirm: id }), /Revoked adapter release/)
      assert.equal((await owner('history')).revisions.length, 1)
      assert.equal((await api('other')('status'))[0].healthy, true)
      assert.deepEqual(await records(), initial)
    }
    const other = api('other')
    const { review } = await other('plan', { destroy: true })
    assert.deepEqual((await other('apply', { review, confirm: 'other' })).removed, ['example'])
    assert.deepEqual(Object.values(await records()).sort(), ['executor', 'gateway'])
  } finally {
    for (const server of servers.reverse()) await new Promise((done) => server.close(done))
  }
})
