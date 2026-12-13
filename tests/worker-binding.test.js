import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { request } from '../core/http.js'
import { digest, read, write } from '../core/io.js'
import { worker } from '../core/worker.js'
import { fixture } from './support.js'

const name = 'atlas/sqlite-crm'
const provider = 'atlas/directory'
const contract = 'atlas/contacts@1.0.0'
const apply = { inputs: { region: 'All' }, dependencies: {} }
const offlineOps = ['status', 'check-destroy', 'destroy']

async function trial(t, run) {
  const { base, catalog, policy } = await fixture(t)
  const config = resolve(base, 'worker.json')
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const token = randomBytes(32).toString('hex')
  const instance = randomUUID()
  const id = 'directory'
  const key = digest(['acme', instance, provider, name, id])
  const dir = resolve(base, 'remote', key)
  const binding = resolve(base, 'remote', '.orgkit-component-' + key + '.json')
  const settings = await read(policy)
  const grant = settings.providers[provider]
  grant.migrate = [contract]
  await write(policy, settings)
  await write(config, {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { acme: { policy, tokenEnv } },
  })
  const hash = (ref) => catalog.packages.get(ref).sha256
  const release = (version) => ({ version, packageDigest: hash(name + '@' + version) })
  let server
  async function restart() {
    if (server) await new Promise((done) => server.close(done))
    server = await worker(config)
  }
  function call({ version, packageDigest }, op, fields) {
    return request('http://127.0.0.1:' + server.address().port + '/v1/execute', token, {
      instance,
      provider,
      sha256: grant.sha256,
      packageDigest,
      contracts: { [contract]: hash(contract) },
      request: { apiVersion: 'orgkit/provider-v1', id, package: name, version, op, ...fields },
    })
  }
  process.env[tokenEnv] = token
  try {
    await restart()
    await run({
      call,
      restart,
      dir,
      binding,
      current: release('1.0.0'),
      next: release('1.1.0'),
      source: settings.sources.atlas,
      save: () => write(policy, settings),
    })
  } finally {
    if (server?.listening) await new Promise((done) => server.close(done))
    delete process.env[tokenEnv]
  }
}

test('worker binds follow-up operations to the applied release across restarts and offline', async (t) => {
  await trial(t, async ({ call, restart, binding, current, next, source, save }) => {
    await call(current, 'apply', apply)
    await call(current, 'apply', apply)
    await assert.rejects(call(next, 'apply', { ...apply, inputs: { region: 'Mars' } }), /region/)
    assert.deepEqual(await read(binding), current)
    await restart()
    const mismatch = /Worker component binding mismatch/
    await assert.rejects(call(next, 'snapshot', { port: 'contacts', contract }), mismatch)
    await assert.rejects(
      call(next, 'invoke', { port: 'contacts', action: 'search', input: { query: 'Emilia' } }),
      mismatch,
    )
    const { location } = source
    source.location = 'offline'
    await save()
    for (const op of offlineOps) {
      await assert.rejects(call({ ...current, version: next.version }, op), mismatch)
      await assert.rejects(call({ ...current, packageDigest: next.packageDigest }, op), mismatch)
      await assert.rejects(call({ version: current.version }, op), mismatch)
    }
    assert.deepEqual(await call(current, 'check-destroy'), { ok: true, checked: 'destroy' })
    assert.equal((await call(current, 'status')).healthy, true)
    source.revoked = [current.packageDigest]
    await save()
    for (const op of offlineOps) {
      await assert.rejects(call(current, op), /Revoked component/)
      await assert.rejects(call(next, op), mismatch)
    }
    source.location = location
    await save()
    await call(next, 'apply', apply)
    assert.deepEqual(await read(binding), next)
    source.location = 'offline'
    await save()
    assert.equal((await call(next, 'status')).healthy, true)
    await call(next, 'destroy')
    assert.deepEqual(await read(binding), next)
  })
})

test('a partial apply records its target before effects and the same release can retry', async (t) => {
  await trial(t, async ({ call, dir, binding, current, next }) => {
    const blocker = resolve(dir, 'contacts.json.tmp')
    await mkdir(blocker, { recursive: true })
    await assert.rejects(call(current, 'apply', apply), /Service HTTP/)
    assert.deepEqual(await read(binding), current)
    await assert.rejects(call(next, 'destroy'), /binding mismatch/)
    await rename(blocker, resolve(dir, 'unused'))
    await call(current, 'apply', apply)
    assert.equal((await call(current, 'status')).healthy, true)
    await write(binding, null)
    await assert.rejects(call(current, 'destroy'), /binding mismatch/)
    await writeFile(binding, '{')
    await assert.rejects(call(current, 'check-destroy'), /Unreadable worker component binding/)
  })
})

test('unbound legacy workers require a snapshot or signed catalog after a revocation', async (t) => {
  await trial(t, async ({ call, binding, current, next, source, save }) => {
    await call(current, 'apply', apply)
    await rename(binding, binding + '.legacy')
    const { location } = source
    source.location = 'offline'
    await save()
    assert.equal((await call({ version: current.version }, 'status')).healthy, true)
    source.revoked = [next.packageDigest]
    await save()
    for (const op of offlineOps) await assert.rejects(call(current, op), /Service HTTP/)
    source.snapshot = { [name + '@' + current.version]: current.packageDigest }
    await save()
    assert.deepEqual(await call(current, 'check-destroy'), { ok: true, checked: 'destroy' })
    assert.equal((await call(current, 'status')).healthy, true)
    const wrong = { ...current, packageDigest: digest('untrusted') }
    await assert.rejects(call(wrong, 'destroy'), /outside snapshot/)
    delete source.snapshot
    source.location = location
    await save()
    await assert.rejects(call(wrong, 'destroy'), /Lock digest mismatch/)
    assert.equal((await call(current, 'status')).healthy, true)
    await assert.rejects(read(binding), { code: 'ENOENT' })
    await call(current, 'destroy')
  })
})
