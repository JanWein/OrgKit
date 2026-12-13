import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdir, readFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { publishAdapter } from '../core/distribution.js'
import { install } from '../core/ecosystem.js'
import { read, write } from '../core/io.js'
import { executionPin, openCatalog } from '../core/registry.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'
import { launch } from './team.js'

test('a locally denied destroy preserves the active project and unrelated approval', async (t) => {
  const base = await scratch(t)
  const routes = { 'export.file.exported->inbox.queue.open': 'review' }
  const { owner, close } = await launch(base, { routes })
  try {
    const root = await read('examples/follow-up.json')
    const deploy = async () => owner('apply', { review: (await owner('plan', { root })).review })
    await deploy()
    const [{ id }] = await owner('deliveries')
    await owner('decide', { id, decision: 'approve' })
    const pending = await owner('deliveries')
    const policy = resolve(base, 'demo/policy.json')
    const original = await read(policy)
    const changed = structuredClone(original)
    const state = resolve(base, 'control/project-sales/state.json')
    const saved = await read(state)
    // Welcome drafts are outside the export-to-inbox route.
    changed.sources.relay.revoked = [saved.resources.find((r) => r.id === 'welcome').packageDigest]
    await write(policy, changed)
    const { review } = await owner('plan', { destroy: true })
    await assert.rejects(owner('apply', { review, confirm: 'sales' }), /Revoked component/)
    assert.deepEqual(await read(state), saved)
    assert.equal((await owner('metrics')).paused, false)
    assert.deepEqual(await owner('deliveries'), pending)

    await write(policy, original)
    await deploy()
    assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'done' }])
    assert.deepEqual(await owner('dispatch', {}), [])
  } finally {
    await close()
  }
})

test('revoking a deployed component at the Hub or worker blocks offline teardown', async (t) => {
  const base = await scratch(t)
  const file = (name) => resolve(base, 'demo', name)
  const team = await launch(base)
  const { owner } = team
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  let server
  try {
    const policy = file('policy.json')
    await publishAdapter(
      'atlas/local',
      '1.0.0',
      file('directory.mjs'),
      file('registries/atlas'),
      file('keys/atlas.key'),
    )
    const catalog = await openCatalog(policy)
    const { sources } = catalog.policy
    // Pin the older CRM in the operator's snapshot, leaving the adapter independently trusted.
    const crm = 'atlas/sqlite-crm@1.0.0'
    const adapter = 'atlas/local@1.0.0'
    sources.atlas.snapshot = Object.fromEntries(
      [crm, adapter, 'atlas/contacts@1.0.0'].map((ref) => [ref, catalog.packages.get(ref).sha256]),
    )
    await write(policy, { sources, providers: {} })
    const args = [policy, crm, adapter, file('install')]
    const { output, grant } = await install(...args, (await install(...args)).review)
    const [component] = grant.releases
    assert.notEqual(component, grant.origin.release)
    const { origin, releases, sha256, packages } = grant
    const actions = ['atlas/contacts#search']
    const local = { ...grant, actions, readOnly: actions }
    await write(file('worker.json'), {
      apiVersion: 'orgkit/worker-v1',
      storage: 'data',
      clients: { sales: { policy: output, tokenEnv } },
    })
    server = await worker(file('worker.json'))
    let calls = 0
    server.on('request', () => calls++)
    const remote = {
      runner: 'remote',
      endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/execute',
      tokenEnv,
      workerPin: executionPin(local),
      origin,
      releases,
      sha256,
      packages,
      actions,
      readOnly: actions,
    }
    async function revokeAt(side) {
      for (const [site, path, provider] of [
        ['hub', policy, remote],
        ['worker', output, local],
      ]) {
        const revoked = side === site ? [component] : []
        await write(path, {
          sources: { ...sources, atlas: { ...sources.atlas, revoked } },
          providers: { 'atlas/directory': provider },
        })
      }
    }
    await revokeAt()
    const { root } = await owner('workspace')
    root.nodes = { sales: root.nodes.sales }
    root.provides = { contacts: 'atlas/contacts@1.0.0' }
    root.exports = { contacts: 'sales.contacts' }
    const { review } = await owner('plan', { root })
    await owner('apply', { review })
    const search = () =>
      owner('invoke', {
        id: 'sales/crm',
        port: 'contacts',
        action: 'search',
        input: { query: 'Emilia' },
      })
    assert.equal((await search()).output.length, 1)
    const state = resolve(base, 'control/project-sales/state.json')
    const saved = await read(state)
    assert.equal(saved.resources[0].packageDigest, component)
    const db = (await readdir(file('data'), { recursive: true })).find((p) => p.endsWith('crm.sqlite'))
    const database = resolve(file('data'), db)
    const bytes = await readFile(database)
    const denied = /revoked|component.*denied/i
    for (const side of ['hub', 'worker']) {
      await revokeAt(side)
      await assert.rejects(search(), denied)
    }
    await revokeAt()
    await rename(file('registries'), file('offline'))
    assert.equal((await owner('status'))[0].healthy, true)
    for (const side of ['hub', 'worker']) {
      await revokeAt(side)
      const before = calls
      const [status] = await owner('status')
      assert.equal(status.healthy, false, side)
      assert.match(status.error, denied)
      assert.equal(calls - before, side === 'hub' ? 0 : 1)
      const { review } = await owner('plan', { destroy: true })
      await assert.rejects(owner('apply', { review, confirm: 'sales' }), denied)
      // Only a worker-side refusal happens after a potentially partial teardown has begun.
      assert.equal((await owner('metrics')).paused, side === 'worker')
      assert.deepEqual(await read(state), saved)
      assert.deepEqual(await readFile(database), bytes)
    }
  } finally {
    await team.close()
    if (server) await new Promise((done) => server.close(done))
    delete process.env[tokenEnv]
  }
})
