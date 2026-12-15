// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { digest, read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { buildEditions } from '../examples/project-directory/editions.mjs'
import {
  applyRecovery,
  inspectRecovery,
  previewRecovery,
  proposeRecovery,
} from '../examples/project-directory/recover.mjs'
import { scratch } from './support.js'

// Compose the actual signed editions and connection pins without contacting a service.
async function editions(t) {
  const base = await scratch(t)
  const dir = resolve(base, 'stack')
  const settings = resolve(base, 'connections.json')
  for (const role of ['issues', 'ci', 'chat'])
    await writeFile(resolve(base, role), 'synthetic-' + role, { mode: 0o600 })
  await write(settings, {
    teams: [
      {
        id: 'web',
        project: 'Site',
        gitea: { url: 'https://code.example.org/api/v1/repos/acme/web/', credentialFile: 'issues' },
        commitStatus: { context: 'verify', creator: 'builder', credentialFile: 'ci' },
        matrix: {
          url: 'https://chat.example.org/_matrix/client/v3/rooms/%21web%3Aexample.org/',
          credentialFile: 'chat',
        },
      },
    ],
  })
  await activate(dir, settings, 4344, await buildEditions(resolve(base, 'editions')), { updates: true })
  const catalog = await openCatalog(resolve(dir, 'registry/policy.json'))
  const worker = await openCatalog(resolve(dir, 'worker/policy.json'))
  const offline = {
    ...catalog,
    base: worker.base,
    policy: { ...catalog.policy, providers: worker.policy.providers },
  }
  async function edition(file) {
    const root = await read(resolve(dir, file))
    const { lock, workflows, steps, blueprintSha256 } = await compose(offline, root)
    const changes = steps.map(({ id, package: name, version, provider }) => ({
      id,
      package: name,
      version,
      destination: worker.policy.providers[provider].connections[id].destination,
      operation: id.includes('/desk/') ? 'update' : 'check',
    }))
    return { body: { root, inputs: {}, lock, workflows }, changes, blueprintSha256 }
  }
  return [await edition('company.json'), await edition('next-company.json')]
}

function scenario(active, target, paused) {
  const revision = paused ? 1 : 2
  const recovery = paused ? { id: randomUUID(), operation: 'apply', revision, transfers: 0 } : undefined
  const revisions = [{ n: revision, fingerprint: digest(active.body) }]
  if (!paused) revisions.push({ n: 1, fingerprint: digest(target.body) })
  const history = { revisions, recovery, paused }
  const permissions = ['catalog', 'plan', 'history', 'deploy', 'deliveries']
  const workspace = {
    root: active.body.root,
    inputs: active.body.inputs,
    lock: active.body.lock,
    actor: 'operator',
    project: 'portfolio',
    dualControl: true,
    revision,
    paused,
    permissions,
  }
  const proposal = {
    ...target.body,
    blueprintSha256: target.blueprintSha256,
    changes: target.changes,
    ...(paused ? { recovery, originalTransfers: [], resuming: true } : { restoreRevision: 1 }),
    revision,
    actor: 'planner',
    review: randomUUID(),
    expires: Date.now() + 300000,
    historyReview: sha('planner'),
    historyBound: true,
    protectDeliveries: true,
    destroy: false,
  }
  const writes = []
  function reader({ current = workspace, item = proposal, preview = {} } = {}) {
    return async (route, data) => {
      if (route === 'workspace') return structuredClone(current)
      if (route === 'history') return structuredClone(history)
      if (route === 'proposals') return [structuredClone(item)]
      if (route === 'plan' && !data.propose) {
        assert.deepEqual(data, paused ? { recovery: recovery.id } : { revision: 1 })
        return {
          ...structuredClone(proposal),
          review: randomUUID(),
          dualControl: true,
          proposed: false,
          historyReview: sha(current.actor),
          historyBound: false,
          ...preview,
        }
      }
      writes.push({ route, data })
      if (route === 'plan') return { ...structuredClone(item), dualControl: true, proposed: true }
      if (route === 'apply') return { revision: revision + 1 }
      assert.fail('Unexpected Hub request ' + route)
    }
  }
  return { workspace, history, proposal, reader, writes }
}

test('edition recovery checks both identities before sharing a preview or applying a proposal', async (t) => {
  const [first, next] = await editions(t)
  await t.test('a rollback needs the same review, queue, grants and signed design', async () => {
    const { workspace, proposal, reader, writes } = scenario(next, first, false)
    const { review, blueprintSha256: hash } = proposal
    const { approval } = await inspectRecovery(reader(), review, hash)
    assert.match(approval, /^[a-f0-9]{64}$/)
    const refuse = (opts, error) =>
      assert.rejects(applyRecovery(reader(opts), review, hash, approval), error)
    await assert.rejects(applyRecovery(reader(), review, hash, sha('other')), /Operator review changed/)
    await assert.rejects(applyRecovery(reader(), review, next.blueprintSha256, approval), /digest/)
    await refuse({ item: { ...proposal, historyBound: false } }, /unbound/)
    await refuse({ item: { ...proposal, expires: 0 } }, /expired/)
    await refuse({ item: { ...proposal, actor: workspace.actor } }, /separate operator/)
    await refuse({ item: { ...proposal, actor: 'another-planner' } }, /Operator review changed/)
    await refuse({ current: { ...workspace, actor: 'another-operator' } }, /Operator review changed/)
    for (const grant of ['history', 'deploy', 'deliveries']) {
      const permissions = workspace.permissions.filter((p) => p !== grant)
      await refuse({ current: { ...workspace, permissions } }, /dual control|permissions/)
    }
    const changed = structuredClone(proposal)
    changed.lock.selections['forge/gitea@1.0.0'].sha256 = sha('other release')
    await refuse({ item: changed }, /Release selection differs/)
    const lock = structuredClone(proposal.lock)
    lock.connections[Object.keys(lock.connections)[0]] = sha('other destination')
    await refuse({ preview: { lock } }, /destination changed/)
    await refuse({ preview: { changes: proposal.changes.slice(1) } }, /Incomplete recovery plan/)
    await refuse({ preview: { workflows: [] } }, /workflows changed/)
    await refuse({ preview: { deliveryImpact: [{ counts: { waiting: 1 } }] } }, /outstanding work/)
    await refuse({ preview: { historyReview: sha('new policy') } }, /Operator review changed/)
    assert.deepEqual(writes, [])
    const result = await applyRecovery(reader(), review, hash, approval)
    assert.deepEqual(result.lock, proposal.lock)
    assert.deepEqual(writes, [{ route: 'apply', data: { review } }])
  })

  await t.test('a paused edition resumes only its reviewed attempt', async () => {
    const { workspace, history, proposal, reader, writes } = scenario(first, next, true)
    const current = { ...workspace, actor: 'planner', permissions: ['catalog', 'plan', 'history'] }
    const planner = reader({ current })
    const hash = proposal.blueprintSha256
    const { historyReview } = await previewRecovery(planner, 'resume', hash)
    await assert.rejects(proposeRecovery(planner, '2', hash, historyReview), /last committed/)
    await assert.rejects(proposeRecovery(planner, 'resume', hash, sha('stale')), /preview changed/)
    await assert.rejects(
      proposeRecovery(planner, 'resume', first.blueprintSha256, historyReview),
      /digest/,
    )
    const stale = reader({ current, preview: { recovery: { ...history.recovery, id: randomUUID() } } })
    await assert.rejects(
      proposeRecovery(stale, 'resume', hash, historyReview),
      /Recovery review changed/,
    )
    const transfers = reader({ current, preview: { originalTransfers: [{ id: 'web' }] } })
    await assert.rejects(
      proposeRecovery(transfers, 'resume', hash, historyReview),
      /Recovery review changed/,
    )
    assert.deepEqual(writes, [])
    const proposed = await proposeRecovery(planner, 'resume', hash, historyReview)
    assert.equal(proposed.review, proposal.review)
    assert.deepEqual(writes, [
      {
        route: 'plan',
        data: { recovery: history.recovery.id, propose: true, expectedHistoryReview: historyReview },
      },
    ])
  })
})
