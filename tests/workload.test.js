import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { fixture } from './support.js'
import { read, write } from '../core/io.js'
import { worker } from '../core/worker.js'
import { openCatalog, executionPin } from '../core/registry.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { validatePolicy } from '../core/schema.js'

test('two workload identities enforce token audience, policy and storage separation during renewal and revocation', async (t) => {
  const { base, policy, state, root } = await fixture(t)
  const file = (path) => resolve(base, path)
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  await write(file('issuer.json'), { keys: [await exportJWK(publicKey)] })
  await write(file('blocked.json'), [])
  const config = {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    jwt: {
      issuer: 'https://issuer.example.org/',
      audience: 'urn:example:workers:west',
      jwks: 'issuer.json',
      algorithm: 'ES256',
      revoked: 'blocked.json',
    },
    clients: {
      sales: { subject: 'sales-hub', clientId: 'sales-client', policy },
      partner: { subject: 'partner-hub', clientId: 'partner-client', policy: 'partner-worker.json' },
    },
  }
  const now = Math.floor(Date.now() / 1000)
  async function token(name, jti, changes = {}, typ = 'at+jwt', key = privateKey) {
    return new SignJWT({
      iss: config.jwt.issuer,
      aud: config.jwt.audience,
      sub: name + '-hub',
      client_id: name + '-client',
      scope: 'orgkit:execute',
      iat: now,
      exp: now + 600,
      jti,
      ...changes,
    })
      .setProtectedHeader({ alg: 'ES256', typ })
      .sign(key)
  }
  const sales = await token('sales', 's1'),
    partner = await token('partner', 'p1')
  const p = await read(policy)
  const backup = structuredClone(p)
  backup.providers['relay/workflows'].actions = []
  await write(file('partner-worker.json'), backup)
  await write(file('worker.json'), {
    ...config,
    clients: { ...config.clients, duplicate: config.clients.sales },
  })
  await assert.rejects(worker(file('worker.json')), /duplicate workload/)
  await write(file('worker.json'), { ...config, jwt: undefined })
  await assert.rejects(worker(file('worker.json')), /Missing worker JWT configuration/)
  await write(file('worker.json'), config)
  const server = await worker(file('worker.json'))
  try {
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1/execute'
    const grant = p.providers['relay/workflows']
    delete grant.file
    Object.assign(grant, { runner: 'remote', endpoint, workerClient: 'sales', tokenFile: 'sales.token' })
    assert.throws(() =>
      validatePolicy({ ...p, providers: { 'relay/workflows': { ...grant, tokenEnv: 'INVALID' } } }),
    )
    assert.throws(() =>
      validatePolicy({ ...p, providers: { 'relay/workflows': { ...grant, workerClient: undefined } } }),
    )
    const replace = async (name, value) => {
      const path = file(name + '.token')
      await writeFile(path + '.new', value + '\n', { mode: 0o600 })
      await rename(path + '.new', path)
    }
    await write(file('hub.json'), p)
    const cat = await openCatalog(file('hub.json'))
    await assert.rejects(compose(cat, root), /invalid worker token file/)
    await replace('sales', sales)
    const app = runtime(cat, state),
      plan = await compose(cat, root)
    const start = await app.apply(plan)
    const summary = () => app.invoke('export', 'file', 'summary', {})
    assert.equal((await summary()).rows, 3)
    const stored = await readFile(resolve(state, 'state.json'), 'utf8')
    assert.ok(!stored.includes(sales) && !JSON.stringify({ start, plan }).includes(sales))
    assert.ok(!stored.includes('sales.token'))
    await replace('sales', partner)
    await assert.rejects(summary(), /403/)
    const partnerGrant = { ...grant, workerClient: 'partner', tokenFile: 'partner.token' }
    assert.notEqual(executionPin(grant), executionPin(partnerGrant))
    await replace('partner', partner)
    p.providers['relay/workflows'] = partnerGrant
    await write(file('partner.json'), p)
    const second = await openCatalog(file('partner.json'))
    await assert.rejects(runtime(second, state).status(), /location changed/)
    await assert.rejects(compose(second, root, {}, plan.lock), /Lock does not match/)
    const other = runtime(second, file('other'))
    const draft = structuredClone(root)
    draft.nodes.audience.inputs.stage = 'Lead'
    assert.equal((await other.apply(await compose(second, draft))).outputs.file.rows, 2)
    await assert.rejects(other.invoke('export', 'file', 'summary', {}), /action denied/)
    await replace('sales', sales)
    assert.equal((await summary()).rows, 3)
    await write(file('blocked.json'), ['s1'])
    await assert.rejects(summary(), /401/)
    const [denied, unaffected] = await Promise.all([app.status(), other.status()])
    assert.equal(denied.filter((r) => !r.healthy && r.error?.includes('401')).length, 3)
    assert.ok(unaffected.length === 4 && unaffected.every((r) => r.healthy))
    const rotated = await token('sales', 's2')
    await replace('sales', rotated)
    assert.equal((await summary()).rows, 3)
    assert.deepEqual((await compose(cat, root, {}, plan.lock)).lock, plan.lock)
    await write(file('blocked.json'), { invalid: true })
    await assert.rejects(summary(), /401/)
    await rename(file('blocked.json'), file('missing.json'))
    await assert.rejects(summary(), /401/)
    await write(file('blocked.json'), ['s1'])
    for (const claims of [
      { aud: 'hub' },
      { aud: [config.jwt.audience, 'other'] },
      { scope: 'read' },
      { client_id: 'other' },
      { sub: 'other' },
      { exp: now - 5, iat: now - 600 },
      { exp: now + 1200 },
      { jti: '' },
      { iat: now + 120 },
    ]) {
      await replace('sales', await token('sales', 'invalid', claims))
      await assert.rejects(summary(), /401/)
    }
    for (const bad of [
      await token('sales', 'bad', {}, 'JWT'),
      await token('sales', 'bad', {}, 'at+jwt', (await generateKeyPair('ES256')).privateKey),
    ]) {
      await replace('sales', bad)
      await assert.rejects(summary(), /401/)
    }
    await replace('sales', 'plain-test-credential')
    await assert.rejects(summary(), /invalid worker token file/)
    await replace('sales', 'a.b.' + 'x'.repeat(8192))
    await assert.rejects(summary(), /invalid worker token file/)
    await replace('sales', rotated)
    assert.equal((await other.destroy()).length, 4)
    assert.equal((await summary()).rows, 3)
    assert.equal((await app.destroy()).length, 4)
  } finally {
    await new Promise((done) => server.close(done))
  }
})
