import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { digest, read, write } from '../core/io.js'
import { serve } from '../core/studio.js'
import { scratch } from './support.js'
import { updateFixture } from './update-fixture.js'

const address = (server) => 'http://127.0.0.1:' + server.address().port
const privateValue = /private-marker|"(?:manifest|draft|root|providers|inputs)":|\.pub|PRIVATE KEY/

async function setup(t) {
  const servers = []
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  const operatorEnv = tokenEnv + '_OPERATOR'
  for (const name of [tokenEnv, operatorEnv]) process.env[name] = randomBytes(32).toString('hex')
  t.after(async () => {
    delete process.env[tokenEnv]
    delete process.env[operatorEnv]
    for (const server of servers) await new Promise((done) => server.close(done))
  })
  const base = await scratch(t)
  const fixture = await updateFixture(base)
  const project = { policy: fixture.policy, root: fixture.root }
  const projects = { draft: project, reader: project, planner: project, other: project }
  const config = resolve(base, 'hub.json')
  await write(config, {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects,
    identities: {
      designer: {
        tokenEnv,
        projects: {
          draft: { permissions: ['catalog', 'plan'] },
          reader: { permissions: ['catalog'] },
          planner: { permissions: ['plan'] },
        },
      },
      operator: {
        tokenEnv: operatorEnv,
        projects: Object.fromEntries(
          Object.keys(projects).map((name) => [name, { permissions: ['audit', 'history', 'deploy'] }]),
        ),
      },
    },
  })
  const team = await hub(config)
  servers.push(team)
  const studio = await serve(fixture)
  servers.push(studio)
  const url = address(team)
  const api = (name) => client(url, name, tokenEnv)
  const inspector = (name) => client(url, name, operatorEnv)
  const author = api('draft')
  const operator = inspector('draft')
  const local = (route, data, origin = address(studio), type = 'application/json') =>
    fetch(address(studio) + '/api/' + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': type },
      body: JSON.stringify(data),
    })
  async function reject(data) {
    await assert.rejects(author('reviewupdate', data), (error) => {
      assert.match(error.message, /HTTP 400/)
      assert.doesNotMatch(error.message, privateValue)
      return true
    })
    const response = await local('reviewupdate', data)
    assert.equal(response.status, 400)
    const result = await response.json()
    assert.deepEqual(Object.keys(result), ['error'])
    assert.doesNotMatch(result.error, privateValue)
  }
  const request = { root: fixture.draft, updates: fixture.updates }
  request.root.nodes.source.inputs.project = 'private-marker'
  return { ...fixture, base, url, api, inspector, author, operator, local, reject, request }
}

test('Studio and Hub compare signed updates without deployment grants, state changes or approval', async (t) => {
  const { base, policy, state, root, author, operator, local, request } = await setup(t)
  const before = await author('workspace')
  const localBefore = await (await local('workspace')).json()
  const files = async () => Promise.all([readFile(policy), readFile(root)])
  const original = await files()
  assert.equal((await author('projects')).canReviewUpdate, true)
  for (const workspace of [before, localBefore]) {
    assert.equal(workspace.canReviewUpdate, true)
    assert.equal(workspace.authoring, true)
  }
  const report = await author('reviewupdate', request)
  const response = await local('reviewupdate', request)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), report)
  assert.equal(report.scope, 'update')
  assert.equal(report.executed, false)
  assert.equal(report.published, false)
  assert.match(report.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(report.changes, [
    { node: 'source', from: 'studio/portfolio@1.0.0', to: request.updates.source, kind: 'Blueprint' },
  ])
  assert.deepEqual(report.before, { resources: 3, workflows: 2 })
  assert.deepEqual(report.after, report.before)
  assert.deepEqual(report.warnings, ['approval-removed', 'automatic-action'])
  assert.equal(report.workflows.length, 1)
  const [route] = report.workflows
  assert.equal(route.name, 'source/notify')
  assert.equal(route.before.approval, true)
  assert.equal(route.after.approval, false)
  assert.doesNotMatch(JSON.stringify(report), privateValue)
  assert.deepEqual(await files(), original)
  assert.deepEqual(await author('workspace'), before)
  assert.deepEqual(await (await local('workspace')).json(), localBefore)
  assert.deepEqual((await operator('history')).revisions, [])
  assert.deepEqual(await operator('proposals'), [])
  for (const dir of [state, resolve(base, 'control/project-draft')])
    await assert.rejects(lstat(dir), { code: 'ENOENT' })
  const { items } = await operator('audit')
  assert.deepEqual(
    items.map(({ actor, operation, outcome, target }) => [actor, operation, outcome, target]),
    ['started', 'succeeded'].map((outcome) => ['designer', 'reviewupdate', outcome, digest(request)]),
  )
  assert.doesNotMatch(JSON.stringify(items), privateValue)
  await assert.rejects(operator('apply', { review: report.review }), /Unknown.*review/)
  await assert.rejects(author('plan', { root: request.root }), /Provider denied/)
  assert.equal((await local('plan', { root: request.root })).status, 400)
})

test('Update review enforces project, catalog and plan permissions and same-origin local POST', async (t) => {
  const { url, api, inspector, author, local, request } = await setup(t)
  assert.equal((await api('reader')('workspace')).canReviewUpdate, false)
  for (const role of ['reader', 'planner', 'other']) {
    await assert.rejects(api(role)('reviewupdate', request), /HTTP 403/)
    const { items } = await inspector(role)('audit')
    assert.ok(
      items.some(
        (item) =>
          item.actor === 'designer' && item.operation === 'reviewupdate' && item.outcome === 'denied',
      ),
    )
    assert.doesNotMatch(JSON.stringify(items), privateValue)
  }
  await assert.rejects(author('reviewupdate'), /HTTP 405/)
  assert.equal((await fetch(url + '/v1/projects/draft/reviewupdate', { method: 'POST' })).status, 401)
  assert.equal((await local('reviewupdate')).status, 404)
  assert.equal((await local('reviewupdate', request, 'https://other.example.org')).status, 403)
  assert.equal((await local('reviewupdate', request, undefined, 'text/plain')).status, 403)
})

test('Update review accepts only unpublished drafts and direct, exact upgrades', async (t) => {
  const { author, reject, request } = await setup(t)
  const { root, updates } = request
  const { manifest } = await author('design', { root })
  const transfer = structuredClone(root)
  transfer.nodes.source.transfer = 'history'
  for (const invalid of [
    manifest,
    transfer,
    { ...root, moves: { source: 'previous' } },
    { ...root, name: 'studio/portfolio' },
    { ...root, title: { 'private-marker': true } },
  ])
    await reject({ root: invalid, updates })
  await reject({ root })
  for (const selection of [
    {},
    { 'source/repo': 'forge/git@1.1.0' },
    { source: root.nodes.source.use },
    { source: 'studio/portfolio@^1.1.0' },
    { source: 'studio/other@1.1.0' },
    { source: 'studio/portfolio@2.0.0' },
  ])
    await reject({ root, updates: selection })
  for (const extra of [
    { propose: true },
    { revision: 1 },
    { lock: {} },
    { inputs: {} },
    { upgrade: false },
  ])
    await reject({ ...request, ...extra })
})

test('Update review rechecks the approved catalog on each request and hides policy details', async (t) => {
  const { author, operator, policy, reject, request } = await setup(t)
  const config = await read(policy)
  const source = config.sources.studio
  const current = request.root.nodes.source.use
  const next = request.updates.source
  const first = await author('reviewupdate', request)
  for (const change of [
    { revoked: [source.snapshot[next]] },
    { revoked: [source.snapshot[current]] },
    { snapshot: { [current]: source.snapshot[current] } },
    { publicKey: 'private-marker-missing.pub' },
  ]) {
    config.sources.studio = { ...source, ...change }
    await write(policy, config)
    await reject(request)
  }
  const { items } = await operator('audit')
  assert.equal(
    items.filter(
      (item) =>
        item.operation === 'reviewupdate' &&
        item.outcome === 'failed' &&
        item.target === digest(request),
    ).length,
    4,
  )
  assert.doesNotMatch(JSON.stringify(items), privateValue)
  config.sources.studio = source
  await write(policy, config)
  assert.deepEqual(await author('reviewupdate', request), first)
})
