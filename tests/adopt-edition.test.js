// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { pretty, read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { reviewUpdate } from '../core/update.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { applyEdition, inspectEdition, proposeEdition } from '../examples/project-directory/adopt.mjs'
import { buildEditions } from '../examples/project-directory/editions.mjs'
import { scratch } from './support.js'

async function fixture(t) {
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
  const auth = await buildEditions(resolve(base, 'editions'))
  await activate(dir, settings, 4344, auth, { updates: true })
  const load = (name) => read(resolve(dir, name + '.json'))
  const root = await load('company')
  const next = await load('next-company')
  const catalog = await openCatalog(resolve(dir, 'registry/policy.json'))
  const worker = await openCatalog(resolve(dir, 'worker/policy.json'))
  // Use the real local grants and signed releases without starting any services.
  const offline = {
    ...catalog,
    base: worker.base,
    policy: { ...catalog.policy, providers: worker.policy.providers },
  }
  const active = await compose(offline, root)
  const target = await compose(offline, next, {}, undefined, active.lock)
  const { identities, projects } = await load('hub')
  const workspace = {
    project: 'portfolio',
    actor: 'operator',
    permissions: identities.operator.projects.portfolio.permissions,
    dualControl: projects.portfolio.dualControl,
    revision: 1,
    inputs: {},
    root,
    lock: active.lock,
  }
  const proposal = {
    actor: 'planner',
    review: randomUUID(),
    expires: Date.now() + 300000,
    revision: workspace.revision,
    destroy: false,
    protectDeliveries: projects.portfolio.protectDeliveries,
    inputs: {},
    root: next,
    blueprintSha256: target.blueprintSha256,
    lock: target.lock,
    workflows: target.workflows,
    changes: target.steps.map(({ id, package: name, version, provider }) => ({
      id,
      package: name,
      version,
      destination: worker.policy.providers[provider].connections[id].destination,
      operation: id.includes('/desk/') ? 'update' : 'check',
    })),
  }
  const unexpected = []
  function reader(item = proposal, current = workspace) {
    return async (route, data) => {
      if (route === 'workspace') return structuredClone(current)
      if (route === 'reviewupdate') return reviewUpdate(catalog, data)
      if (route === 'proposals') return structuredClone([item])
      unexpected.push(route)
      assert.fail('Unexpected Hub request ' + route)
    }
  }
  return { reader, proposal, workspace, last: await load('final-company'), unexpected }
}

test('edition checks refuse an unsafe handoff before requesting a plan or applying it', async (t) => {
  const { reader, proposal, workspace, last, unexpected } = await fixture(t)
  const { review, blueprintSha256: hash, root } = proposal
  const planner = reader(proposal, { ...workspace, actor: 'planner', permissions: ['catalog', 'plan'] })
  await assert.rejects(proposeEdition(planner, root, sha(pretty(last))), /digest/)
  await assert.rejects(proposeEdition(planner, last, sha(pretty(last))), /preceding edition/)
  const retargeted = structuredClone(root)
  retargeted.nodes.projects.inputs.web = 'OtherSite'
  await assert.rejects(
    proposeEdition(planner, retargeted, sha(pretty(retargeted))),
    /Only the reviewed release/,
  )

  const { approval } = await inspectEdition(reader(), review, hash)
  assert.match(approval, /^[a-f0-9]{64}$/)
  const limited = reader(proposal, { ...workspace, permissions: ['catalog', 'plan', 'deploy'] })
  await assert.rejects(inspectEdition(limited, review, hash), /delivery permissions/)
  const refuse = (item, error) =>
    assert.rejects(applyEdition(reader(item), review, hash, approval), error)
  await refuse({ ...proposal, actor: workspace.actor }, /separate operator/)
  await refuse({ ...proposal, revision: 0 }, /Review changed/)
  await refuse({ ...proposal, expires: Date.now() - 1 }, /expired/)
  await refuse({ ...proposal, protectDeliveries: false }, /Review changed/)
  await refuse({ ...proposal, deliveryImpact: [{ counts: { waiting: 1 } }] }, /outstanding work/)
  await refuse({ ...proposal, changes: proposal.changes.slice(1) }, /Incomplete edition plan/)
  const substituted = structuredClone(proposal)
  substituted.lock.selections['forge/gitea@1.0.0'].sha256 = sha('other release')
  await refuse(substituted, /Release selection differs/)
  for (const field of ['providers', 'connections']) {
    const changed = structuredClone(proposal)
    const pins = changed.lock[field]
    pins[Object.keys(pins)[0]] = sha('changed')
    await refuse(changed, /binding changed/)
  }
  // An otherwise valid proposal from another planner needs its own inspection.
  await refuse({ ...proposal, actor: 'other-planner' }, /Operator review changed/)
  await assert.rejects(applyEdition(reader(), review, hash, sha('other')), /Operator review changed/)
  assert.deepEqual(unexpected, [])
})

test('an unexpected plan stays private and a change during submission identifies the outstanding review', async (t) => {
  const { reader, proposal, workspace, unexpected } = await fixture(t)
  const { root, blueprintSha256 } = proposal
  const readOnly = reader(proposal, { ...workspace, actor: 'planner', permissions: ['catalog', 'plan'] })
  const requests = []
  function planner(changeAt) {
    return async (route, data) => {
      if (route !== 'plan') return readOnly(route, data)
      requests.push(data.propose)
      const plan = { ...structuredClone(proposal), dualControl: true, proposed: data.propose }
      if (data.propose === changeAt) plan.changes[0].operation = 'remove'
      return plan
    }
  }
  await assert.rejects(
    proposeEdition(planner(false), root, blueprintSha256),
    /Unexpected resource operation/,
  )
  assert.deepEqual(requests, [false])
  requests.length = 0
  await assert.rejects(
    proposeEdition(planner(true), root, blueprintSha256),
    new RegExp('reject ' + proposal.review),
  )
  assert.deepEqual(requests, [false, true])
  assert.deepEqual(unexpected, [])
})
