import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { digest, pretty, read, sha, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { serve } from '../core/studio.js'
import { scratch } from './support.js'

const address = (server) => 'http://127.0.0.1:' + server.address().port
const crm = 'atlas/sqlite-crm@^1.0.0'
const contacts = 'atlas/contacts@1.0.0'

async function setup(t, grants = false) {
  const servers = []
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  t.after(async () => {
    delete process.env[tokenEnv]
    for (const server of servers) await new Promise((done) => server.close(done))
  })
  const base = await scratch(t)
  const { policy } = await demo(base)
  if (!grants) await write(policy, { sources: (await read(policy)).sources, providers: {} })
  const state = resolve(base, 'local')
  const project = { policy, root: resolve(examples, 'follow-up.json'), trustedLocal: true }
  const config = resolve(base, 'hub.json')
  await write(config, {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects: { sales: project, reader: project, planner: project, reviewer: project },
    identities: {
      designer: {
        tokenEnv,
        projects: {
          sales: { permissions: ['catalog', 'plan', 'audit', 'history', 'deploy'] },
          reader: { permissions: ['catalog'] },
          planner: { permissions: ['plan'] },
          reviewer: { permissions: ['catalog', 'plan'] },
        },
      },
    },
  })
  const team = await hub(config)
  servers.push(team)
  const studio = await serve({ policy, root: project.root, state })
  servers.push(studio)
  const url = address(team)
  const api = (name) => client(url, name, tokenEnv)
  const author = api('sales')
  const local = (route, data, origin = address(studio)) =>
    fetch(address(studio) + '/api/' + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  async function design(root, includeChecks, harnessOffset) {
    const data = { root, includeChecks, harnessOffset }
    const result = await author('design', data)
    const response = await local('design', data)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), result)
    return result
  }
  return { base, policy, state, api, author, url, local, design, root: await read(project.root) }
}

function addPackage(base, manifest) {
  return publish(
    { apiVersion: 'orgkit/v1', title: 'Review queue', version: '1.0.0', ...manifest },
    resolve(base, 'registries/atlas'),
    resolve(base, 'keys/atlas.key'),
  )
}

async function queueDraft(base, root) {
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [{ id: 'private-vector', inputs: {}, expected: { $fixture: 'count' } }],
  }
  const count = { type: 'integer', minimum: 0 }
  const tickets = 'atlas/queue@1.0.0'
  await addPackage(base, {
    kind: 'Capability',
    name: 'atlas/queue',
    schema: count,
    actions: { close: { description: 'Close ticket', input: count, output: count, effect: 'write' } },
    metadata: { 'orgkit.behavior': suite },
  })
  await addPackage(base, {
    kind: 'Component',
    name: 'atlas/desk',
    provider: 'atlas/tasks',
    provides: { tickets, archive: tickets },
  })
  await addPackage(base, {
    kind: 'Blueprint',
    name: 'atlas/team',
    nodes: { desk: { use: 'atlas/desk@1.0.0' } },
    provides: { queue: tickets },
    exports: { queue: 'desk.tickets' },
  })
  const draft = {
    ...root,
    nodes: { web: { use: 'atlas/team@1.0.0' }, mobile: { use: 'atlas/team@1.0.0' } },
    workflows: {},
    provides: { zulu: tickets, alpha: tickets },
    exports: { zulu: 'web.queue', alpha: 'mobile.queue' },
  }
  return { draft, suite, tickets }
}

test('design optionally summarizes signed suites and nested exports with only catalog and plan', async (t) => {
  const { base, root, local, api, design } = await setup(t)
  const reviewer = api('reviewer')
  assert.equal((await reviewer('projects')).canPlanChecks, true)
  assert.equal((await reviewer('workspace')).canPlanChecks, true)
  assert.equal((await (await local('workspace')).json()).canPlanChecks, true)
  const { draft, suite, tickets } = await queueDraft(base, root)
  const plain = await design(draft)
  assert.equal(Object.hasOwn(plain, 'checklist'), false)
  assert.deepEqual(await design(draft, false), plain)
  const result = await design(draft, true)
  assert.deepEqual(await reviewer('design', { root: draft, includeChecks: true }), result)
  const { checklist, ...rest } = result
  assert.deepEqual(rest, plain)
  const row = {
    component: 'atlas/desk@1.0.0',
    provider: 'atlas/tasks',
    contract: tickets,
    instances: ['mobile/desk', 'web/desk'],
    suite: digest(suite),
    caseCount: 1,
    fixtures: ['count'],
    readActions: [],
    writeActions: ['close'],
    status: 'pending',
  }
  assert.deepEqual(checklist, {
    scope: 'evidence-checklist',
    blueprint: sha(pretty(plain.manifest)),
    resources: 2,
    expected: 2,
    matched: 0,
    complete: false,
    executed: false,
    untestable: [],
    outputs: [
      { ...row, port: 'archive', exports: [] },
      { ...row, port: 'tickets', exports: ['alpha', 'zulu'] },
    ],
  })
})

test('Hub and Studio page signed harnesses by release and match exact component ports', async (t) => {
  const { base, root, api, author, local, design, policy } = await setup(t)
  const reviewer = api('reviewer')
  assert.equal((await reviewer('projects')).canFindHarnesses, true)
  assert.equal((await reviewer('workspace')).canFindHarnesses, true)
  assert.equal((await (await local('workspace')).json()).canFindHarnesses, true)
  const { draft, tickets } = await queueDraft(base, root)
  draft.nodes.directory = { use: crm }
  // The first page exports the same contract and physical port, but from another version.
  await addPackage(base, {
    kind: 'Component',
    name: 'atlas/desk',
    version: '2.0.0',
    provider: 'atlas/tasks',
    provides: { tickets },
  })
  for (let i = 0; i < 8; i++)
    await addPackage(base, {
      kind: 'Blueprint',
      name: 'atlas/other-' + i,
      nodes: { desk: { use: 'atlas/desk@2.0.0' } },
      provides: { queue: tickets },
      exports: { queue: 'desk.tickets' },
    })
  const trial = await design({
    ...draft,
    name: 'atlas/trial',
    nodes: { desk: { use: 'atlas/desk@1.0.0' }, directory: { use: crm } },
    provides: { zulu: tickets, alpha: tickets, contacts },
    exports: { zulu: 'desk.archive', alpha: 'desk.archive', contacts: 'directory.contacts' },
    metadata: { note: 'private-harness-marker' },
  })
  await publish(trial.manifest, resolve(base, 'registries/atlas'), resolve(base, 'keys/atlas.key'))
  const plain = await design(draft, true)
  assert.equal(Object.hasOwn(plain, 'harnesses'), false)
  const first = await design(draft, true, 0)
  assert.deepEqual(first, { ...plain, harnesses: { offset: 0, nextOffset: 8, candidates: [] } })
  const page = await design(draft, true, first.harnesses.nextOffset)
  assert.deepEqual(
    await reviewer('design', { root: draft, includeChecks: true, harnessOffset: 8 }),
    page,
  )
  const team = plain.manifest.metadata['orgkit.dependencies'].selections['atlas/team@1.0.0']
  const target = {
    component: 'atlas/desk@1.0.0',
    contract: tickets,
    fixtures: ['count'],
    caseCount: 1,
    readActions: [],
  }
  const candidates = [
    {
      ref: 'atlas/team@1.0.0',
      sha256: team.sha256,
      signer: team.signer,
      pinned: false,
      providers: ['atlas/tasks'],
      resources: 1,
      tests: [{ ...target, port: 'tickets', export: 'queue' }],
    },
    {
      ref: 'atlas/trial@1.0.0',
      sha256: trial.review,
      signer: team.signer,
      pinned: true,
      providers: ['atlas/directory', 'atlas/tasks'],
      resources: 2,
      tests: [{ ...target, port: 'archive', export: 'alpha' }],
    },
  ]
  assert.deepEqual(page, { ...plain, harnesses: { offset: 8, nextOffset: null, candidates } })
  assert.deepEqual((await design(draft, true, 1_000_000)).harnesses, {
    offset: 1_000_000,
    nextOffset: null,
    candidates: [],
  })
  const config = await read(policy)
  config.sources.atlas.revoked = [trial.review]
  await write(policy, config)
  assert.deepEqual((await design(draft, true, 8)).harnesses.candidates, [candidates[0]])
  assert.deepEqual((await author('history')).revisions, [])
  assert.deepEqual(await author('proposals'), [])
})

test('oversized checklists leave the entire design available without a partial checklist', async (t) => {
  const { base, root, design, author, local } = await setup(t)
  const nodes = {}
  for (const [key, count] of [
    ['one', 100],
    ['two', 100],
    ['three', 57],
  ]) {
    await addPackage(base, {
      kind: 'Component',
      name: 'atlas/' + key,
      provider: 'atlas/directory',
      provides: Object.fromEntries(Array.from({ length: count }, (_, i) => ['out' + i, contacts])),
    })
    nodes[key] = { use: 'atlas/' + key + '@1.0.0' }
  }
  const draft = {
    ...root,
    nodes,
    workflows: {},
    provides: { contacts },
    exports: { contacts: 'one.out0' },
  }
  const plain = await design(draft)
  assert.deepEqual(await design(draft, true), { ...plain, checklist: { unavailable: true } })
  const request = { root: draft, includeChecks: true, harnessOffset: 0 }
  await assert.rejects(author('design', request), /HTTP 400/)
  assert.equal((await local('design', request)).status, 400)
})

test('Studio and Hub pin a nested workflow with required parameters and no provider grants', async (t) => {
  const { base, state, policy, root, local, author, design } = await setup(t)
  const before = await readFile(policy)
  const workspace = await author('workspace')
  assert.equal(workspace.canDesign, true)
  assert.equal(workspace.authoring, true)
  assert.equal((await (await local('workspace')).json()).authoring, true)
  assert.equal((await (await local('workspace')).json()).canDesign, true)
  root.inputs = {
    type: 'object',
    properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } },
    required: ['limit'],
    additionalProperties: false,
  }
  root.nodes.audience.inputs.limit = { $input: 'limit' }
  root.metadata = { note: 'private-marker' }
  const result = await design(root)
  const { manifest, inspect, review, resources } = result
  assert.equal(result.scope, 'design')
  assert.equal(result.published, false)
  assert.equal(review, sha(pretty(manifest)))
  assert.deepEqual(result.parameters, ['limit'])
  assert.deepEqual(manifest.nodes, root.nodes)
  assert.ok(inspect.includes('metadata.note'))
  assert.ok(!inspect.includes('nodes.audience.inputs.limit'))
  const pins = manifest.metadata['orgkit.dependencies'].selections
  assert.equal(result.dependencies, Object.keys(pins).length)
  const selected = workspace.packages.find(
    ({ manifest }) => manifest.name === 'atlas/sqlite-crm' && manifest.version === '1.1.0',
  )
  assert.deepEqual(pins[crm], { version: '1.1.0', sha256: selected.sha256, signer: selected.signer })
  assert.equal(resources.length, 5)
  assert.deepEqual(
    resources.find((r) => r.id === 'audience'),
    {
      id: 'audience',
      package: 'relay/segment',
      version: '1.0.0',
      provider: 'relay/workflows',
      bindings: { source: { id: 'sales/crm', port: 'contacts', contract: contacts } },
      provides: { contacts },
    },
  )
  assert.deepEqual(result.workflows, [
    {
      name: 'followup',
      on: 'export.file.exported',
      invoke: 'inbox.queue.open',
      approval: true,
    },
  ])
  assert.doesNotMatch(JSON.stringify(result), /"providers"|"lock"|"endpoints"|\.mjs|\.pub|PRIVATE KEY/)
  assert.deepEqual(await readFile(policy), before)
  for (const dir of [state, resolve(base, 'control/project-sales')])
    await assert.rejects(readFile(resolve(dir, 'state.json')), { code: 'ENOENT' })
  assert.deepEqual((await author('history')).revisions, [])
  assert.deepEqual(await author('proposals'), [])
  const { items } = await author('audit')
  assert.ok(
    items.some(
      (item) => item.operation === 'design' && item.actor === 'designer' && item.outcome === 'succeeded',
    ),
  )
  assert.doesNotMatch(JSON.stringify(items), /private-marker/)
  await assert.rejects(author('apply', { review }), /Unknown.*review/)
  for (const route of ['plan', 'prepare']) {
    const request = { root: manifest, inputs: { limit: 1 } }
    await assert.rejects(author(route, request), /Provider denied/)
    const response = await local(route, request)
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /Provider denied/)
  }
})

test('design requires both permissions, a strict POST and currently approved signed dependencies', async (t) => {
  const { api, root, author, local, url, design, policy } = await setup(t)
  const workspace = await api('reader')('workspace')
  assert.equal(workspace.canDesign, false)
  assert.equal(workspace.canPlanChecks, false)
  assert.equal(workspace.canFindHarnesses, false)
  for (const role of ['reader', 'planner']) {
    await assert.rejects(api(role)('design', { root }), /HTTP 403|permission required/i)
    await assert.rejects(
      api(role)('design', { root, includeChecks: true }),
      /HTTP 403|permission required/i,
    )
    await assert.rejects(
      api(role)('design', { root, includeChecks: true, harnessOffset: 0 }),
      /HTTP 403|permission required/i,
    )
  }
  await assert.rejects(author('design'), /405/)
  assert.equal((await fetch(url + '/v1/projects/sales/design', { method: 'POST' })).status, 401)
  assert.equal((await local('design', { root }, 'https://other.example.org')).status, 403)
  assert.equal((await local('design')).status, 404)
  const reject = async (data) => {
    await assert.rejects(author('design', data), /HTTP 400/)
    const result = await local('design', data)
    assert.equal(result.status, 400)
    const body = await result.json()
    assert.equal(body.manifest, undefined)
    assert.equal(body.harnesses, undefined)
  }
  await reject({})
  for (const includeChecks of [null, 1, 'true', [], { checks: policy }])
    await reject({ root, includeChecks })
  await reject({ root, harnessOffset: 0 })
  await reject({ root, includeChecks: false, harnessOffset: 0 })
  for (const harnessOffset of [null, '0', false, -1, 0.5, 1_000_001, [], { file: policy }])
    await reject({ root, includeChecks: true, harnessOffset })
  for (const key of ['harness', 'fixtures', 'evidence', 'checks', 'testReleases', 'save'])
    await reject({ root, includeChecks: true, harnessOffset: 0, [key]: policy })
  for (const key of [
    'policy',
    'releases',
    'checks',
    'harness',
    'fixtures',
    'publicKey',
    'evidence',
    'review',
  ])
    await reject({ root, includeChecks: true, [key]: policy })
  for (const extra of [
    { inputs: {} },
    { lock: {} },
    { upgrade: false },
    { propose: true },
    { revision: 1 },
  ])
    await reject({ root, ...extra })
  await reject({ root: { ...root, moves: { export: 'previous' } } })
  const transfer = structuredClone(root)
  transfer.nodes.audience.transfer = 'contacts'
  await reject({ root: transfer })
  const invalid = structuredClone(root)
  invalid.workflows.followup.invoke = 'inbox.queue.unknown'
  await reject({ root: invalid })
  const { manifest } = await design(root)
  const config = await read(policy)
  config.sources.atlas.revoked = [manifest.metadata['orgkit.dependencies'].selections[contacts].sha256]
  await write(policy, config)
  await reject({ root })
  await reject({ root: manifest })
  await reject({ root: manifest, includeChecks: true })
})

test('design ignores deployment preferences and cannot authorize workflow actions or routes', async (t) => {
  const { base, state, policy, author, local, design, root } = await setup(t, true)
  assert.equal((await author('workspace')).authoring, false)
  assert.equal((await (await local('workspace')).json()).authoring, false)
  const single = {
    ...root,
    nodes: { directory: { use: crm } },
    workflows: {},
    provides: { contacts },
    exports: { contacts: 'directory.contacts' },
  }
  const original = await author('plan', { root: single })
  await author('apply', { review: original.review })
  await write(resolve(state, 'studio-lock.json'), original.lock)
  const release = await read(resolve(examples, 'packages/atlas/sqlite-crm-1.1.0.json'))
  await publish(
    { ...release, version: '1.2.0' },
    resolve(base, 'registries/atlas'),
    resolve(base, 'keys/atlas.key'),
  )
  for (const result of [
    await author('prepare', { root: single }),
    await (await local('prepare', { root: single })).json(),
  ])
    assert.equal(result.manifest.metadata['orgkit.dependencies'].selections[crm].version, '1.1.0')
  const latest = await design(single)
  assert.equal(latest.manifest.metadata['orgkit.dependencies'].selections[crm].version, '1.2.0')
  const workflow = await design(root)
  const checked = await design(root, true)
  assert.equal(checked.checklist.executed, false)
  const search = await design(root, true, 0)
  assert.deepEqual(search.harnesses, { offset: 0, nextOffset: null, candidates: [] })
  await assert.rejects(author('plan', { root }), /Workflow route denied/)
  const config = await read(policy)
  config.providers['north/tasks'].actions = []
  const marker = resolve(base, 'unexpected-execution')
  const code = 'import fs from "node:fs"; fs.writeFileSync(' + JSON.stringify(marker) + ', "unexpected")'
  await writeFile(resolve(base, config.providers['north/tasks'].file), code)
  config.providers['north/tasks'].sha256 = sha(code)
  await write(policy, config)
  assert.deepEqual(await design(root), workflow)
  assert.deepEqual(await design(root, true), checked)
  assert.deepEqual(await design(root, true, 0), search)
  await assert.rejects(readFile(marker), { code: 'ENOENT' })
  assert.deepEqual(await read(policy), config)
  await assert.rejects(author('prepare', { root }), /Provider action denied/)
  assert.equal((await local('plan', { root })).status, 400)
  assert.deepEqual((await author('workspace')).lock, original.lock)
  assert.equal((await author('history')).revisions.length, 1)
  await write(policy, { sources: config.sources, providers: {} })
  assert.equal((await author('workspace')).authoring, false)
  assert.equal((await (await local('workspace')).json()).authoring, false)
})
