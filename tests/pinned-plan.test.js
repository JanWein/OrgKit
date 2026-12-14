import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pretty, read, sha, write } from '../core/io.js'
import { keygen, publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { serve } from '../core/studio.js'
import { scratch } from './support.js'
import { launch } from './team.js'

test('A pinned update matches the operator proposal and still requires an explicit upgrade and separate approval', async (t) => {
  const base = await scratch(t)
  const { planner, owner, close } = await launch(base, { dualControl: true })
  try {
    const policy = resolve(base, 'demo/policy.json')
    const config = await read(policy)
    const other = await keygen(resolve(base, 'other'))
    config.sources.relay.previousKeys = [other.publicKey]
    await write(policy, config)
    const workspace = await planner('workspace')
    assert.equal(workspace.canPinUpdate, true)
    assert.equal((await planner('projects')).canPinUpdate, true)
    const { root } = workspace
    root.nodes.welcome.use = 'relay/welcome@1.0.0'
    const audience = root.nodes.audience.use
    const initial = await planner('plan', { root, propose: true })
    assert.equal(initial.lock.selections[audience].version, '1.0.0')
    assert.ok(!Object.hasOwn(initial, 'blueprintSha256'))
    assert.ok(!Object.hasOwn((await owner('proposals'))[0], 'blueprintSha256'))
    await owner('apply', { review: initial.review })

    const registry = resolve(base, 'demo/registries/relay')
    const release = async (name) => ({
      ...(await read(resolve(examples, 'packages/relay', name + '-1.0.0.json'))),
      version: '1.1.0',
    })
    const welcome = await release('welcome')
    for (const manifest of [welcome, await release('segment')])
      await publish(manifest, registry, resolve(base, 'demo/keys/relay.key'))

    const previous = await planner('workspace')
    const state = resolve(base, 'control/project-sales/state.json')
    const before = await readFile(state)
    const updates = { welcome: 'relay/welcome@1.1.0' }
    const report = await planner('reviewupdate', { root, updates, pin: true })
    const { sha256, dependencies } = report.pinned
    const staged = structuredClone(root)
    staged.nodes.welcome.use = updates.welcome
    staged.metadata = { 'orgkit.dependencies': dependencies }
    assert.equal(sha(pretty(staged)), sha256)
    assert.equal(dependencies.selections[audience].version, '1.1.0')
    assert.equal(previous.lock.selections[audience].version, '1.0.0')
    await assert.rejects(
      planner('plan', { root: staged, propose: true }),
      /reviewed version, digest or signer/,
    )
    assert.deepEqual(await owner('proposals'), [])

    const plan = await planner('plan', { root: staged, upgrade: true })
    assert.equal(plan.blueprintSha256, sha256)
    assert.deepEqual(plan.upgrades, [{ request: audience, from: '1.0.0', to: '1.1.0' }])
    const submit = await planner('plan', { root: staged, lock: plan.lock, propose: true })
    assert.equal(submit.blueprintSha256, sha256)
    const proposals = await owner('proposals')
    assert.equal(proposals.length, 1)
    const [proposal] = proposals
    assert.equal(proposal.actor, 'planner')
    assert.equal(proposal.review, submit.review)
    assert.equal(proposal.blueprintSha256, sha256)
    assert.equal(sha(pretty(proposal.root)), sha256)
    assert.deepEqual(proposal.lock, plan.lock)
    await assert.rejects(owner('apply', { review: sha256 }), /Unknown.*review/)
    await assert.rejects(planner('apply', { review: proposal.review }), /HTTP 403/)
    const edited = { ...staged, title: 'After proposal' }
    await assert.rejects(planner('plan', { root: edited, lock: plan.lock }), /Root or inputs differ/)
    await assert.rejects(owner('apply', { root: edited, review: proposal.review }), /Blueprint changed/)
    assert.notEqual((await planner('plan', { root: edited, upgrade: true })).blueprintSha256, sha256)

    // Same bytes from another trusted key satisfy the v1 lock alone, but fail the reviewed pins.
    const alternate = await publish(welcome, resolve(base, 'other-registry'), other.privateKey)
    const index = resolve(registry, 'index.json')
    const original = await read(index)
    const changed = structuredClone(original)
    const entry = changed.packages.find((p) => p.sha256 === alternate.sha256)
    assert.notEqual(entry.signature, alternate.signature)
    entry.signature = alternate.signature
    await write(index, changed)
    await assert.rejects(
      owner('apply', { review: proposal.review }),
      /reviewed version, digest or signer/,
    )
    await write(index, original)
    assert.deepEqual(await planner('workspace'), previous)
    assert.deepEqual(await readFile(state), before)
    assert.equal((await owner('history')).revisions.length, 1)
    const applied = await owner('apply', { review: proposal.review })
    assert.equal(applied.revision, 2)
    const active = await planner('workspace')
    assert.deepEqual(active.root, staged)
    assert.deepEqual(active.lock, plan.lock)
    assert.deepEqual(await owner('proposals'), [])
    await assert.rejects(owner('apply', { review: proposal.review }), /Unknown.*review/)
  } finally {
    await close()
  }
})

test('Local Studio reports the pinned blueprint digest independently of runtime inputs', async (t) => {
  const base = await scratch(t)
  const { policy } = await demo(base)
  const server = await serve({
    policy,
    root: resolve(examples, 'team.json'),
    state: resolve(base, 'state'),
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const api = async (route, data) => {
    const response = await fetch(origin + '/api/' + route, {
      method: data ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  try {
    const { root, canPinUpdate } = await api('workspace')
    assert.equal(canPinUpdate, true)
    root.inputs = {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } },
      required: ['limit'],
      additionalProperties: false,
    }
    root.nodes.audience.inputs.limit = { $input: 'limit' }
    const { manifest, review } = await api('design', { root })
    const first = await api('plan', { root: manifest, inputs: { limit: 1 } })
    const second = await api('plan', { root: manifest, inputs: { limit: 2 } })
    assert.equal(first.blueprintSha256, review)
    assert.equal(second.blueprintSha256, review)
    assert.notEqual(first.lock.root, second.lock.root)
    assert.notEqual(first.review, second.review)
    assert.ok(!Object.hasOwn(await api('plan', { root, inputs: { limit: 1 } }), 'blueprintSha256'))
  } finally {
    await new Promise((done) => server.close(done))
  }
})
