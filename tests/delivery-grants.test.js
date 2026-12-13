import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { approvalPin } from '../core/identity.js'
import { read, write } from '../core/io.js'
import { cacheSelections, keygen, openCatalog, signatureData } from '../core/registry.js'
import { scratch } from './support.js'
import { launch } from './team.js'

const target = 'inbox.queue.open'
const routes = { ['export.file.exported->' + target]: 'review' }

test('delivery approval pins follow the configured principal, project and action', () => {
  const grant = { permissions: ['deliveries'], actions: [target, 'other.queue.open'] }
  const projects = { sales: grant, other: grant }
  const actor = { subject: 'reviewer', clientId: 'desk', projects }
  const jwt = { issuer: 'https://id.example.org/', audience: 'hub' }
  const config = {
    jwt,
    projects: { sales: {}, other: {} },
    identities: { owner: actor, operator: actor, controller: actor },
  }
  const pin = (id = 'owner', project = 'sales', action = target) =>
    approvalPin(config, project, id, action)
  const original = pin()
  assert.match(original, /^[0-9a-f]{64}$/)
  assert.equal(pin('controller'), undefined)
  assert.equal(pin('missing'), undefined)
  assert.equal(pin('owner', 'other', 'missing.queue.open'), undefined)
  assert.notEqual(pin('owner', 'other'), original)
  assert.notEqual(pin('owner', 'sales', 'other.queue.open'), original)
  assert.notEqual(pin('operator'), original)
  for (const [object, field] of [
    [actor, 'subject'],
    [actor, 'clientId'],
    [jwt, 'issuer'],
    [jwt, 'audience'],
  ]) {
    const before = object[field]
    object[field] += '-changed'
    assert.notEqual(pin(), original)
    object[field] = before
  }
  config.identities.owner = { tokenEnv: 'REVIEWER_ALIAS', projects }
  assert.notEqual(pin(), original)
  assert.match(pin(), /^[0-9a-f]{64}$/)
  grant.permissions = ['write']
  assert.equal(pin(), undefined)
})

async function trial(t, check, { secondWorkflow = false } = {}) {
  const base = await scratch(t)
  const team = await launch(base, { routes })
  let server = team.server
  const stop = async () => {
    if (server.listening) await new Promise((done) => server.close(done))
  }
  try {
    const root = await read('examples/follow-up.json')
    if (secondWorkflow) root.workflows.confirmation = structuredClone(root.workflows.followup)
    const config = await read(team.file)
    const deploy = async (call, blueprint = root) =>
      call('apply', { review: (await call('plan', { root: blueprint })).review })
    const { owner } = team
    await deploy(owner)
    const [job] = await owner('deliveries')
    assert.equal(job.status, 'waiting')
    const { id } = job
    await owner('decide', { id, decision: 'approve' })
    const state = resolve(base, 'control/project-sales')
    const inbox = (await read(resolve(state, 'state.json'))).resources.find((r) => r.id === 'inbox')
    const file = resolve(state, 'resources', inbox.key, 'tasks.sqlite')
    function receipts() {
      if (!existsSync(file)) return []
      const db = new DatabaseSync(file, { readOnly: true })
      try {
        return db
          .prepare('SELECT id FROM tasks')
          .all()
          .map((row) => row.id)
      } finally {
        db.close()
      }
    }
    const restart = async (role) => {
      await stop()
      await write(team.file, config)
      server = await hub(team.file)
      return client('http://127.0.0.1:' + server.address().port, 'sales', team.keys[role])
    }
    await check({ config, deploy, id, keys: team.keys, owner, receipts, restart, root, state, stop })
  } finally {
    await stop()
    await team.close()
  }
}

async function failedAudit(api, id, actor) {
  const { items } = await api('audit')
  const failures = items.filter(
    (row) => row.target === id && row.operation === 'delivery' && row.outcome === 'failed',
  )
  assert.deepEqual(
    failures.map((row) => row.actor),
    [actor],
  )
}

for (const change of ['removed action', 'reassigned alias', 'deleted account']) {
  test('a different operator must renew a delivery after ' + change, async (t) => {
    await trial(t, async ({ config, id, keys, receipts, restart }) => {
      const { identities } = config
      identities.planner.projects.sales = { permissions: ['deliveries', 'audit'], actions: [target] }
      if (change === 'removed action') identities.owner.projects.sales.actions = []
      if (change === 'reassigned alias') {
        identities.owner.tokenEnv = keys.agent
        delete identities.agent
      }
      if (change === 'deleted account') {
        delete identities.owner
        config.projects.sales.deliverySeconds = 1
      }
      let operator = await restart('planner')
      if (change === 'deleted account') {
        // Wait for the controller itself to pick up the previously approved job.
        const end = Date.now() + 15000
        while ((await operator('deliveries'))[0].status === 'pending' && Date.now() < end)
          await delay(100)
        delete config.projects.sales.deliverySeconds
        operator = await restart('planner')
      } else {
        assert.deepEqual(await operator('dispatch', {}), [{ id, status: 'failed' }])
      }
      const [job] = await operator('deliveries')
      assert.equal(job.id, id)
      assert.equal(job.status, 'failed')
      await failedAudit(operator, id, change === 'deleted account' ? 'controller' : 'planner')
      assert.deepEqual(receipts(), [])
      assert.deepEqual(await operator('dispatch', {}), [])
      await operator('decide', { id, decision: 'retry' })
      assert.deepEqual(await operator('dispatch', {}), [{ id, status: 'done' }])
      assert.deepEqual(receipts(), [id])
      assert.equal((await operator('deliveries'))[0].approver, 'planner')
    })
  })
}

test('token renewal and an unchanged deployment preserve an approval through restart', async (t) => {
  await trial(t, async ({ deploy, id, keys, receipts, restart }) => {
    process.env[keys.owner] = randomBytes(32).toString('hex')
    const api = await restart('owner')
    await deploy(api)
    await api('reconcile', {})
    const [job] = await api('deliveries')
    assert.equal(job.id, id)
    assert.equal(job.obsolete, false)
    assert.deepEqual(await api('dispatch', {}), [{ id, status: 'done' }])
    assert.deepEqual(await api('dispatch', {}), [])
    assert.deepEqual(receipts(), [id])
  })
})

test('a different signer for the same cached component requires a new deployment', async (t) => {
  await trial(
    t,
    async ({ config, deploy, id, owner, receipts, state }) => {
      const waiting = (await owner('deliveries')).find((job) => job.status === 'waiting')
      const { policy } = config.projects.sales
      const { root, lock } = await owner('workspace')
      const cache = resolve(state, 'verified')
      const original = await openCatalog(policy, lock, cache)
      const ref = 'north/inbox@1.0.0'
      const before = original.packages.get(ref)

      // Keep both keys trusted, but re-sign only the target component in the local registry.
      const { publicKey, privateKey } = await keygen(resolve(original.base, 'keys/rotated'))
      const settings = await read(policy)
      const source = settings.sources.north
      source.previousKeys = [source.publicKey]
      source.publicKey = publicKey
      await write(policy, settings)
      const indexFile = resolve(original.base, source.location, 'index.json')
      const index = await read(indexFile)
      const entry = index.packages.find((pkg) => pkg.sha256 === before.sha256)
      entry.signature = sign(null, signatureData(entry), await readFile(privateKey)).toString('base64')
      await write(indexFile, index)
      await owner('reconcile', {})
      const { review } = await owner('plan', { root, lock })

      const replacement = await openCatalog(policy, lock)
      await cacheSelections(replacement, lock, cache)
      const after = (await openCatalog(policy, lock, cache)).packages.get(ref)
      assert.equal(after.sha256, before.sha256)
      assert.notEqual(after.signer, before.signer)
      await assert.rejects(owner('apply', { review }), /Deployment changed/)
      const changed = /Workflow binding changed/
      await assert.rejects(owner('reconcile', {}), changed)
      await assert.rejects(owner('decide', { id: waiting.id, decision: 'approve' }), changed)
      assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'pending' }])
      const retry = (await owner('deliveries')).find((job) => job.id === id)
      assert.equal(retry.attempts, 1)
      assert.deepEqual(receipts(), [])

      await deploy(owner)
      await owner('reconcile', {})
      const jobs = await owner('deliveries')
      for (const old of [id, waiting.id]) assert.equal(jobs.find((job) => job.id === old).obsolete, true)
      await assert.rejects(owner('decide', { id: waiting.id, decision: 'approve' }), /obsolete/)
      await delay(Math.max(0, retry.due - Date.now()) + 10)
      assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'failed' }])
      await failedAudit(owner, id, 'owner')
      assert.deepEqual(receipts(), [])
    },
    { secondWorkflow: true },
  )
})

test('rebuilding an identical project cannot reactivate a retired approval', async (t) => {
  await trial(t, async ({ deploy, id, owner, receipts, restart }) => {
    const { review } = await owner('plan', { destroy: true })
    await owner('apply', { review, confirm: 'sales' })
    const api = await restart('owner')
    await deploy(api)
    const jobs = await api('deliveries')
    assert.equal(jobs.length, 2)
    const old = jobs.find((job) => job.id === id)
    const current = jobs.find((job) => job.id !== id)
    assert.equal(old.obsolete, true)
    assert.equal(current.obsolete, false)
    assert.equal(current.status, 'waiting')
    await assert.rejects(api('decide', { id, decision: 'retry' }))
    await assert.rejects(api('decide', { id, decision: 'approve' }))
    await api('decide', { id, decision: 'reject' })
    assert.deepEqual(await api('dispatch', {}), [])
    assert.deepEqual(receipts(), [])
    await api('decide', { id: current.id, decision: 'approve' })
    assert.deepEqual(await api('dispatch', {}), [{ id: current.id, status: 'done' }])
    assert.deepEqual(receipts(), [current.id])
  })
})

test('returning to an earlier configuration leaves its original approval obsolete', async (t) => {
  await trial(t, async ({ deploy, id, owner, receipts, root }) => {
    const changed = structuredClone(root)
    changed.nodes.export.inputs = { delimiter: 'Tab' }
    await deploy(owner, changed)
    await deploy(owner)
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 3)
    assert.equal(jobs.find((job) => job.id === id).obsolete, true)
    assert.equal(jobs.filter((job) => !job.obsolete).length, 1)
    assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'failed' }])
    await failedAudit(owner, id, 'owner')
    assert.deepEqual(receipts(), [])
    await assert.rejects(owner('decide', { id, decision: 'retry' }))
    await owner('decide', { id, decision: 'reject' })
    assert.deepEqual(await owner('dispatch', {}), [])
  })
})

test('interrupted jobs from a prior plan can be rejected without resending them', async (t) => {
  await trial(t, async ({ deploy, id, owner, receipts, restart, root, state, stop }) => {
    const changed = structuredClone(root)
    changed.nodes.export.inputs = { delimiter: 'Tab' }
    await deploy(owner, changed)
    const second = (await owner('deliveries')).find((job) => job.id !== id)
    await owner('decide', { id: second.id, decision: 'approve' })
    await deploy(owner)
    await stop()
    // Reproduce two recovery states in this test's stopped, disposable project.
    const db = new DatabaseSync(resolve(state, 'events.sqlite'))
    try {
      const interrupt = db.prepare('UPDATE jobs SET status=?, attempts=1 WHERE id=?')
      interrupt.run('running', id)
      interrupt.run('checking', second.id)
    } finally {
      db.close()
    }
    const api = await restart('owner')
    const jobs = await api('deliveries')
    for (const old of [id, second.id]) assert.equal(jobs.find((job) => job.id === old).obsolete, true)
    await api('decide', { id, decision: 'reject' })
    assert.deepEqual(await api('dispatch', {}), [{ id: second.id, status: 'failed' }])
    await failedAudit(api, second.id, 'owner')
    assert.deepEqual(receipts(), [])
  })
})
