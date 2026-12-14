// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewActivation } from '../core/activation.js'
import { compose } from '../core/compose.js'
import { read } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { validatePolicy } from '../core/schema.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const recent = 'forge/queue#recent'
const open = 'forge/queue#open'
const source = {
  durableApply: [component],
  checkpointSources: [component],
  actions: [recent],
  readOnly: [recent],
}

function policy(changes) {
  const grant = { runner: 'node', file: 'adapter.mjs', sha256: 'a'.repeat(64), packages: [component] }
  return {
    sources: { forge: { location: 'registry', publicKey: 'key.pub' } },
    providers: { [provider]: { ...grant, ...changes } },
  }
}

test('checkpoint grants opt in by exact package name and require durable apply', () => {
  for (const grant of [{}, { checkpointSources: [] }, source]) {
    const value = policy(grant)
    assert.deepEqual(validatePolicy(value), structuredClone(value))
  }
  const remote = policy({
    ...source,
    runner: 'remote',
    endpoint: 'https://worker.example.org/v1/execute',
    tokenEnv: 'WORKER_TOKEN',
  })
  delete remote.providers[provider].file
  assert.throws(() => validatePolicy(remote), /requires workerPin/)
  remote.providers[provider].workerPin = 'b'.repeat(64)
  validatePolicy(remote)
  for (const changes of [
    { checkpointSources: [component] },
    { ...source, durableApply: ['forge/outbox'] },
    { ...source, packages: ['forge/outbox'] },
  ])
    assert.throws(() => validatePolicy(policy(changes)), /both packages and durableApply/)
  for (const checkpointSources of [
    component,
    [component, component],
    [component + '@1.0.0'],
    ['forge/*'],
    Array.from({ length: 257 }, (_, i) => 'forge/source-' + i),
  ])
    assert.throws(() => validatePolicy(policy({ ...source, checkpointSources })), /Operator policy/)
})

test('nested checkpoints appear only by consent and retain exported aliases', async (t) => {
  const { options, propose } = await activationFixture(t, false, { noWorkflow: true })
  const root = await read(options.root)
  await propose((grant) => Object.assign(grant, { durableApply: [component] }))
  const ordinary = await compose(await openCatalog(options.candidate), root)
  assert(ordinary.steps.every((step) => !Object.hasOwn(step, 'checkpointSource')))
  assert(!Object.hasOwn((await reviewActivation(options)).providers[0], 'checkpointSources'))

  await propose((grant) => Object.assign(grant, source))
  const catalog = await openCatalog(options.candidate)
  const active = await compose(catalog, root)
  await assert.rejects(compose(catalog, root, {}, ordinary.lock), /Lock does not match/)
  assert.equal(active.steps.length, 2)
  assert(active.steps.every((step) => step.checkpointSource && step.durableApply))
  assert.deepEqual(
    active.steps.map((step) => step.aliases),
    ordinary.steps.map((step) => step.aliases),
  )
  assert.deepEqual(active.outputs.queue, { id: 'web/desk', port: 'tickets', contract })
  const report = await reviewActivation(options)
  assert.deepEqual(report.providers[0].checkpointSources, [component])
  assert.equal(report.providers[0].outOfScopeLifecycle, 0)
  assert.equal(report.ready, true)
  const approved = await reviewActivation({ ...options, approve: report.review })
  assert.equal(approved.activation.review, report.review)
  await assert.rejects(compose(catalog, { ...root, moves: { 'web/desk': 'old/desk' } }), /cannot move/)
  const transfer = {
    ...root,
    nodes: { desk: { use: component + '@1.0.0', transfer: 'tickets' } },
    exports: { queue: 'desk.tickets' },
  }
  await assert.rejects(compose(catalog, transfer), /cannot move or transfer/)
})

test('both review and composition refuse writes, including a read without an operator read grant', async (t) => {
  const { options, propose } = await activationFixture(t, false, { noWorkflow: true })
  const root = await read(options.root)
  for (const changes of [
    { actions: [recent], readOnly: [] },
    { actions: [open], readOnly: [open] },
    { actions: [open, recent], readOnly: [recent] },
  ]) {
    await propose((grant) => Object.assign(grant, source, changes))
    const report = await reviewActivation(options)
    assert.equal(report.ready, false)
    // Both instances share a single invalid checkpoint grant.
    assert.equal(report.providers[0].outOfScopeLifecycle, 1)
    await assert.rejects(reviewActivation({ ...options, approve: report.review }), /ineffective/)
    await assert.rejects(compose(await openCatalog(options.candidate), root), /read-only actions/)
  }
})

test('checkpoint resources do not justify migration permissions during activation', async (t) => {
  const { options, propose } = await activationFixture(t, false, { noWorkflow: true })
  await propose((grant, candidate) => {
    const { snapshot } = candidate.sources.forge
    const from = component + '@1.0.0'
    Object.assign(grant, source, {
      migrate: [contract],
      migrationRoutes: [
        {
          resource: 'web/desk',
          port: 'tickets',
          contract,
          contractSha256: snapshot[contract],
          from,
          fromSha256: snapshot[from],
          to: 'partner/inbox@1.0.0',
          toSha256: 'a'.repeat(64),
        },
      ],
    })
  })
  const report = await reviewActivation(options)
  assert.equal(report.ready, false)
  assert.equal(report.providers[0].unusedMigrations, 1)
  assert.equal(report.providers[0].unusedMigrationRoutes, 1)
  assert.deepEqual(report.providers[0].migrationRoutes, [])
  await assert.rejects(reviewActivation({ ...options, approve: report.review }), /ineffective/)
})

test('a component with an upstream binding cannot act as a checkpoint source', async (t) => {
  const { options, propose, file } = await activationFixture(t, false, { noWorkflow: true })
  const next = 'forge/downstream'
  const entry = await publish(
    {
      apiVersion: 'orgkit/v1',
      kind: 'Component',
      name: next,
      title: 'Downstream',
      version: '1.0.0',
      provider,
      provides: { tickets: contract },
      requires: { origin: contract },
    },
    file('registry'),
    file('publisher.key'),
  )
  await propose((grant, candidate) => {
    candidate.sources.forge.snapshot[next + '@1.0.0'] = entry.sha256
    grant.packages.push(next)
    grant.releases?.push(entry.sha256)
    grant.flows = [contract]
    grant.durableApply = [component, next]
    grant.checkpointSources = [component]
  })
  const catalog = await openCatalog(options.candidate)
  const root = await read(options.root)
  root.nodes.consumer = { use: next + '@1.0.0', bindings: { origin: 'web.issues' } }
  const plan = await compose(catalog, root)
  assert(
    !Object.hasOwn(
      plan.steps.find((s) => s.id === 'consumer'),
      'checkpointSource',
    ),
  )
  catalog.policy.providers[provider].checkpointSources = [next]
  await assert.rejects(compose(catalog, root), /cannot have bindings/)
})
