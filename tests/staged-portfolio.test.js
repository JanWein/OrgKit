// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { compose } from '../core/compose.js'
import { connectionPins } from '../core/connections.js'
import { routeBindings } from '../core/delivery.js'
import { read, sha, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { stagedPortfolio } from '../examples/projects/staged-portfolio.mjs'
import { scratch } from './support.js'

const script = resolve('examples/projects/staged-portfolio.mjs')
const run = (...args) => promisify(execFile)(process.execPath, [script, ...args], { windowsHide: true })
const privateData = /private-marker|example\.org|\.secret|fake-credential|builder-only/

async function setup(t) {
  const tmp = await scratch(t)
  const file = resolve(tmp, 'private-marker.json')
  const dir = resolve(tmp, 'private-marker')
  const teams = []
  for (const id of ['web', 'mobile', 'support']) {
    const credential = async (role) => {
      const name = id + '-' + role + '.secret'
      await writeFile(resolve(tmp, name), 'fake-credential-' + name, { mode: 0o600 })
      return name
    }
    teams.push({
      id,
      project: 'Project-' + id,
      gitea: {
        url: 'https://git.example.org/api/v1/repos/company/' + id + '/',
        credentialFile: await credential('write'),
      },
      commitStatus: {
        context: 'ci/test',
        creator: 'builder-only',
        credentialFile: await credential('read'),
      },
      matrix: {
        url: 'https://chat.example.org/_matrix/client/v3/rooms/%21' + id + '%3Aexample.org/',
        credentialFile: await credential('chat'),
      },
    })
  }
  await write(file, { teams })
  return { file, dir, path: (name) => resolve(dir, name) }
}

test('one signed catalog expands a portfolio without rebinding the active routes', async (t) => {
  const { dir, file, path } = await setup(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected upstream request'))
  const initial = ['support', 'web']
  const created = await stagedPortfolio(dir, file, initial)
  assert.equal(created.base, dir)
  assert.equal(created.port, 4344)
  assert.equal(created.projects, 3)
  assert.ok(created.variables.includes('ORGKIT_WORKER'))
  const targets = await read(path('staged-targets.json'))
  assert.deepEqual(targets, created.targets)
  const catalog = await openCatalog(path('catalog/policy.json'))
  assert.equal(catalog.packages.size, 12)
  assert.deepEqual(catalog.policy.providers, {})
  const worker = await openCatalog(path('worker/policy.json'))
  const hub = await read(path('policy.json'))
  const config = await read(path('hub.json'))
  const { snapshot } = catalog.policy.sources.forge
  for (const policy of [hub, worker.policy]) {
    assert.deepEqual(policy.sources.forge.snapshot, snapshot)
    assert.equal(policy.sources.forge.fingerprint, created.publisher)
    assert.equal(Object.keys(policy.providers).length, 4)
  }
  const project = config.projects.portfolio
  assert.equal(project.root, 'company.json')
  assert.equal(project.dualControl, true)
  assert.equal(Object.keys(project.routes).length, 6)
  assert.deepEqual(config.identities.planner.projects.portfolio.actions, [])
  assert.equal(config.identities.operator.projects.portfolio.permissions.includes('write'), false)
  const pins = connectionPins(worker.base, worker.policy)
  for (const [provider, grant] of Object.entries(hub.providers)) {
    assert.equal(Object.keys(grant.connections).length, 3)
    assert.deepEqual(grant.connections, pins.providers[provider].connections)
    assert.equal(grant.workerPin, pins.providers[provider].workerPin)
    assert.doesNotMatch(JSON.stringify(grant), /\.secret|fake-credential|private-marker/)
  }
  const versions = {}
  const plans = []
  for (const [name, version, ids] of [
    ['company.json', '0.9.0', initial],
    ['next-company.json', '1.0.0', ['web', 'mobile', 'support']],
  ]) {
    const root = await read(path(name))
    const ref = 'forge/live-portfolio@' + version
    const release = catalog.packages.get(ref)
    assert.equal(release.signer, created.publisher)
    assert.equal(release.sha256, snapshot[ref])
    versions[version] = release.sha256
    assert.equal(root.name, 'recipient/company')
    assert.equal(root.version, '1.0.0')
    assert.equal(root.nodes.projects.use, ref)
    assert.deepEqual(root.provides, release.manifest.provides)
    assert.deepEqual(root.exports, Object.fromEntries(ids.map((id) => [id, 'projects.' + id])))
    assert.doesNotMatch(JSON.stringify({ root, targets, release: release.manifest }), privateData)
    const plan = await compose(worker, root)
    assert.deepEqual(await compose(worker, root, {}, plan.lock), plan)
    assert.deepEqual(plan.lock.selections[ref], { version, sha256: release.sha256 })
    assert.equal(plan.steps.length, 4 * ids.length)
    assert.equal(plan.workflows.length, 2 * ids.length)
    for (const workflow of plan.workflows) {
      assert.equal(workflow.approval, true)
      assert.equal(project.routes[workflow.on + '->' + workflow.invoke], 'review')
    }
    plans.push({ root, plan, routes: routeBindings(plan, worker), metadata: release.manifest.metadata })
  }
  const [first, next] = plans
  assert.deepEqual(targets, { publisher: created.publisher, initial, versions })
  assert.notEqual(versions['0.9.0'], versions['1.0.0'])
  assert.deepEqual(first.metadata['orgkit.dependencies'], next.metadata['orgkit.dependencies'])
  assert.deepEqual(first.plan.lock.providers, next.plan.lock.providers)
  for (const [id, pin] of Object.entries(first.plan.lock.connections))
    assert.equal(next.plan.lock.connections[id], pin)
  assert.equal(first.routes.size, 4)
  for (const [route, pin] of first.routes) assert.equal(next.routes.get(route), pin)
  await assert.rejects(compose(worker, next.root, {}, first.plan.lock), /differ from lock/)
  const archive = await readFile(path('Outbox/blueprint.json'))
  assert.equal(sha(archive), created.sha256)
  assert.equal(JSON.parse(archive).records.length, 11)
  assert.equal(fetch.mock.callCount(), 0)
})

test('initial selection must be a nonempty proper subset before any files are written', async (t) => {
  const { file, dir } = await setup(t)
  await assert.rejects(stagedPortfolio('', file, ['web']), /local portfolio directory/)
  await assert.rejects(stagedPortfolio(dir, file, ['web'], 65534), /port/)
  for (const ids of [null, 'web', [], ['bad'], ['web', 'web'], ['web', 'mobile', 'support']]) {
    await assert.rejects(stagedPortfolio(dir, file, ids), /initial team IDs/)
    assert.equal(existsSync(dir), false)
  }
})

test('CLI validates arguments, keeps paths private and never replaces an existing installation', async (t) => {
  const { file, dir, path } = await setup(t)
  const refused = async (...args) => {
    await assert.rejects(run(dir, file, ...args), (error) => {
      assert.equal(error.code, 1)
      assert.equal(error.stdout, '')
      assert.doesNotMatch(error.stderr, privateData)
      return true
    })
  }
  for (const args of [[], ['private-marker'], ['web', '--port', '1e4'], ['web', '--private-marker']]) {
    await refused(...args)
    assert.equal(existsSync(dir), false)
  }
  const { stdout } = await run(dir, file, 'web', '--port', '4364')
  assert.doesNotMatch(stdout, privateData)
  const targets = await read(path('staged-targets.json'))
  assert.deepEqual(JSON.parse(stdout), { projects: 3, port: 4364, ...targets, deployed: false })
  assert.deepEqual(targets.initial, ['web'])
  assert.equal((await read(path('hub.json'))).port, 4364)
  await refused('support')
  assert.deepEqual(await read(path('staged-targets.json')), targets)
})
