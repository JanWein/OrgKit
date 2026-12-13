import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { inventory } from '../core/artifacts.js'
import { recordRevocations } from '../core/baseline.js'
import { compose } from '../core/compose.js'
import { read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { worker } from '../core/worker.js'
import { fixture } from './support.js'

test('a guarded teardown checks every remote denial before touching any other deployment data', async (t) => {
  const saved = process.env.ORGKIT_REVOCATIONS
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  delete process.env.ORGKIT_REVOCATIONS
  t.after(() => {
    if (saved === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = saved
    delete process.env[tokenEnv]
  })
  let service
  t.after(async () => {
    if (service?.listening) await new Promise((ok) => service.close(ok))
  })
  const { base, policy, state, root, catalog } = await fixture(t)
  const file = (name) => resolve(base, name)
  const notice = file('notice.json')
  const baseline = file('operator/revocations.json')
  const signer = [...catalog.packages.values()].find((r) => r.manifest.name.startsWith('relay/')).signer
  await write(notice, { namespace: 'relay', fingerprint: signer, revoked: [sha('test')] })
  const args = [policy, notice, baseline]
  await recordRevocations(...args, (await recordRevocations(...args)).review)
  process.env.ORGKIT_REVOCATIONS = baseline
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  const config = file('worker.json')
  await write(config, {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { team: { policy, tokenEnv } },
  })
  service = await worker(config)
  const remote = await read(policy)
  const provider = remote.providers['relay/workflows']
  delete provider.file
  const endpoint = 'http://127.0.0.1:' + service.address().port + '/v1/execute'
  Object.assign(provider, { runner: 'remote', endpoint, tokenEnv })
  const client = file('client.json')
  await write(client, remote)
  const approved = await openCatalog(client)
  const engine = runtime(approved, state)
  await engine.apply(await compose(approved, root))
  const resources = (await read(resolve(state, 'state.json'))).resources
  const firstRemote = resources.find((r) => r.remote)
  assert.notEqual(resources.at(-1), firstRemote)
  const restricted = await read(policy)
  restricted.sources.relay.revoked = [firstRemote.packageDigest]
  await write(policy, restricted)
  await rename(file('registries'), file('offline'))
  const workload = await inventory(file('remote'))
  const before = await inventory(state)
  await assert.rejects(engine.destroy(), /Revoked component release/)
  assert.deepEqual(await inventory(state), before)
  assert.deepEqual(await inventory(file('remote')), workload)
  delete restricted.sources.relay.revoked
  await write(policy, restricted)
  assert.equal((await engine.destroy()).length, resources.length)
})
