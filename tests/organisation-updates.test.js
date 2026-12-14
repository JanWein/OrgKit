// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { routeBindings } from '../core/delivery.js'
import { read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { allowRoutes } from '../core/workflows.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { buildEditions } from '../examples/project-directory/editions.mjs'
import { scratch } from './support.js'

const label = 'engineering-gitea-ci-matrix'
const roots = ['company.json', 'next-company.json', 'final-company.json']
const shared = [
  'revision',
  'commit-status',
  'queue',
  'channel',
  'gitea',
  'gitea-status',
  'gitea-issues',
  'matrix',
].map((name) => 'forge/' + name + '@1.0.0')

async function connections(base, ids) {
  const file = resolve(base, 'connections.json')
  const teams = []
  for (const id of ids) {
    for (const role of ['reader', 'writer', 'chat'])
      await writeFile(resolve(base, id + '-' + role), 'synthetic-' + role, { mode: 0o600 })
    teams.push({
      id,
      project: 'PrivateCode-' + teams.length,
      gitea: {
        url: 'https://code.example.org/api/v1/repos/acme/' + id + '/',
        credentialFile: id + '-writer',
      },
      commitStatus: { context: 'ci/' + id, creator: 'builder', credentialFile: id + '-reader' },
      matrix: {
        url: 'https://chat.example.org/_matrix/client/v3/rooms/%21' + id + '%3Achat.example.org/',
        credentialFile: id + '-chat',
      },
    })
  }
  await write(file, { teams })
  return file
}

function checkEdition(catalog, root, plan, ids, stage) {
  const projectVersion = '@1.' + (stage + 1) + '.0'
  const parentVersion = '@1.' + stage + '.0'
  const selection = 'local/teams' + parentVersion
  const organisation = 'organisations/' + label + parentVersion
  const refs = [
    ...shared,
    'forge/desk-gitea-issues-matrix' + projectVersion,
    'forge/' + label + projectVersion,
    'departments/' + label + parentVersion,
    organisation,
    selection,
  ].sort()
  const pins = root.metadata['orgkit.dependencies'].selections
  assert.deepEqual(Object.keys(pins).sort(), refs)
  assert.deepEqual(Object.keys(plan.lock.selections).sort(), refs)
  for (const ref of refs) {
    const { signer, sha256, manifest } = catalog.packages.get(ref)
    const version = manifest.version
    assert.deepEqual(pins[ref], { signer, sha256, version })
    assert.deepEqual(plan.lock.selections[ref], { sha256, version })
  }

  assert.equal(root.nodes.projects.use, selection)
  const { manifest } = catalog.packages.get(selection)
  const outputs = {}
  for (const [i, id] of ids.entries()) {
    assert.equal(root.nodes.projects.inputs[id], 'PrivateCode-' + i)
    assert.equal(manifest.nodes[id].use, organisation)
    assert.deepEqual(manifest.nodes[id].inputs, { project: { $input: id } })
    const path = 'projects/' + id + '/imported/imported/'
    function output(prefix, alias, leaf, port, capability) {
      const name = prefix + id
      assert.equal(root.exports[name], 'projects.' + name)
      assert.equal(manifest.exports[name], id + '.' + alias)
      outputs[name] = { id: path + leaf, port, contract: 'forge/' + capability + '@1.0.0' }
    }
    output('', 'result', 'check', 'result', 'commit-status')
    if (stage >= 1) output('tickets-', 'tickets', 'desk/tracker', 'queue', 'queue')
    if (stage >= 2) output('notices-', 'notices', 'desk/team', 'channel', 'channel')
  }
  assert.deepEqual(plan.outputs, outputs)
  assert.deepEqual(root.provides, manifest.provides)
}

for (const count of [2, 12]) {
  test(
    'three signed editions keep the same grants and delivery routes for ' + count + ' teams',
    async (t) => {
      const base = await scratch(t)
      const ids =
        count === 2
          ? ['mobile', 'web']
          : Array.from({ length: count }, (_, i) => (i === 0 ? 'a'.repeat(40) : 'group-' + i))
      const settings = await connections(base, ids)
      const authority = await buildEditions(resolve(base, 'editions'))
      assert.equal(sha(await readFile(authority.policy)), authority.sha256)
      const upstream = await openCatalog(authority.policy)
      assert.equal(upstream.packages.size, 20)
      assert.deepEqual(upstream.policy.providers, {})

      const stack = resolve(base, 'staged')
      await activate(stack, settings, 4344, authority, { updates: true })
      const catalog = await openCatalog(resolve(stack, 'registry/policy.json'))
      assert.equal(catalog.packages.size, 23)
      assert.deepEqual(catalog.policy.providers, {})
      assert.equal(new Set([...catalog.packages.values()].map((item) => item.signer)).size, 4)
      const local = catalog.policy.sources.local
      assert.equal(Object.keys(local.snapshot).length, 3)
      for (const [ref, record] of catalog.packages) {
        if (ref.startsWith('local/')) {
          assert.equal(record.signer, local.fingerprint)
          assert.equal(record.sha256, local.snapshot[ref])
        } else {
          assert.equal(record.signer, upstream.packages.get(ref).signer)
          assert.equal(record.sha256, upstream.packages.get(ref).sha256)
        }
        assert.doesNotMatch(JSON.stringify(record.manifest), /PrivateCode-|example\.org|synthetic-/)
      }

      const hub = await read(resolve(stack, 'hub.json'))
      const { portfolio } = hub.projects
      assert.equal(portfolio.root, 'company.json')
      assert.equal(portfolio.dualControl, true)
      assert.equal(portfolio.protectDeliveries, true)
      assert.equal(Object.keys(portfolio.routes).length, count * 2)
      assert.ok(Object.values(portfolio.routes).every((mode) => mode === 'review'))
      const ordinary = resolve(base, 'ordinary')
      await activate(ordinary, settings, 4344, authority)
      assert.deepEqual(hub, await read(resolve(ordinary, 'hub.json')))
      for (const file of ['policy.json', 'worker/policy.json']) {
        const before = await read(resolve(ordinary, file))
        const after = await read(resolve(stack, file))
        assert.deepEqual(after.providers, before.providers)
      }

      // Resolve the complete signed registry with the worker's actual grants offline.
      const worker = await openCatalog(resolve(stack, 'worker/policy.json'))
      assert.deepEqual(Object.keys(worker.policy.sources), ['forge'])
      const offline = {
        ...catalog,
        base: worker.base,
        policy: { ...catalog.policy, providers: worker.policy.providers },
      }
      let previous
      for (const [stage, file] of roots.entries()) {
        const root = await read(resolve(stack, file))
        const plan = await compose(offline, root, {}, undefined, previous?.lock)
        checkEdition(catalog, root, plan, ids, stage)
        assert.equal(plan.steps.length, count * 4)
        assert.equal(Object.keys(plan.lock.connections).length, count * 4)
        assert.equal(plan.workflows.length, count * 2)
        allowRoutes(plan.workflows, portfolio.routes)
        assert.deepEqual(await compose(offline, root, {}, plan.lock), plan)
        if (previous) {
          assert.deepEqual(plan.lock.providers, previous.lock.providers)
          assert.deepEqual(plan.lock.connections, previous.lock.connections)
          assert.deepEqual(plan.workflows, previous.workflows)
          assert.deepEqual(routeBindings(plan, offline), routeBindings(previous, offline))
          await assert.rejects(compose(offline, root, {}, previous.lock), /Root or inputs differ/)
        }
        previous = plan
      }
    },
  )
}

test('all future releases require explicit approval before provisioning', async (t) => {
  const base = await scratch(t)
  const settings = await connections(base, ['web'])
  const authority = await buildEditions(resolve(base, 'editions'))
  const { policy } = authority
  const destination = resolve(base, 'blocked')
  const attempt = () => activate(destination, settings, 4344, authority, { updates: true })
  await assert.rejects(
    activate(destination, settings, 4344, undefined, { updates: true }),
    /approved offline policy/,
  )
  const original = await readFile(policy)
  await writeFile(policy, original.toString() + '\n')
  await assert.rejects(attempt(), /policy changed/)
  await assert.rejects(stat(destination), { code: 'ENOENT' })
  await writeFile(policy, original)
  const doc = await read(policy)
  const { sources } = doc
  for (const [namespace, version] of [
    ['departments', '1.1.0'],
    ['organisations', '1.2.0'],
  ]) {
    const file = resolve(dirname(policy), sources[namespace].location, 'index.json')
    const index = await read(file)
    const packages = index.packages.filter((entry) => entry.version !== version)
    assert.equal(packages.length, index.packages.length - 1)
    await write(file, { ...index, packages })
    await assert.rejects(attempt(), /Missing transfer release/)
    await assert.rejects(stat(destination), { code: 'ENOENT' })
    await write(file, index)
  }
  const ref = 'forge/desk-gitea-issues-matrix@1.3.0'
  sources.forge.revoked = [sources.forge.snapshot[ref]]
  await write(policy, doc)
  const revoked = { policy, sha256: sha(await readFile(policy)) }
  await assert.rejects(
    activate(destination, settings, 4344, revoked, { updates: true }),
    /Revoked release/,
  )
  await assert.rejects(stat(destination), { code: 'ENOENT' })
})

test('only staged editions reject team IDs that overflow or collide with new exports', async (t) => {
  const base = await scratch(t)
  const authority = await buildEditions(resolve(base, 'editions'))
  const cases = [['a'.repeat(41)], ['web', 'tickets-web'], ['notices-web', 'web']]
  for (const [i, ids] of cases.entries()) {
    const settings = await connections(base, ids)
    const ordinary = resolve(base, 'ordinary-' + i)
    await activate(ordinary, settings, 4344, authority)
    const root = await read(resolve(ordinary, 'company.json'))
    assert.deepEqual(Object.keys(root.exports).sort(), [...ids].sort())
    await assert.rejects(stat(resolve(ordinary, 'next-company.json')), { code: 'ENOENT' })
    const denied = resolve(base, 'denied-' + i)
    await assert.rejects(
      activate(denied, settings, 4344, authority, { updates: true }),
      /long or duplicate output/,
    )
    await assert.rejects(stat(denied), { code: 'ENOENT' })
  }
})
