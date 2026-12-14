import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { read, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { suiteBindings } from '../core/suite-profiles.js'
import { launch } from './team.js'
import { scratch } from './support.js'

const name = 'orgkit_design'
const call = (client, args) => client.callTool({ name, arguments: args })
const listed = async (client) => (await client.listTools()).tools.find((t) => t.name === name)
const projects = 'GET /v1/projects'
const design = 'POST /v1/projects/sales/design'

async function connect(url, token) {
  const client = new Client({ name: 'design-reader', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve('bin/orgkit.js'), 'mcp', '--url', url, '--project', 'sales'],
      env: { ORGKIT_TOKEN: token },
    }),
  )
  return client
}

async function check(client, root, expected, includeChecks = false, harnessOffset) {
  const args = includeChecks ? { root, includeChecks } : { root }
  if (harnessOffset !== undefined) args.harnessOffset = harnessOffset
  const result = await call(client, args)
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
}

async function checkTargetProjection(client, root, reply, shared, raw, denied) {
  const saved = reply.checklist.outputs
  const [first, second] = saved
  const [a, b] = shared.checklist.outputs
  const args = { root, includeChecks: true }
  const target = (row, port = row.suiteSource.port) => ({
    ...row,
    suiteSource: { ...row.suiteSource, port, target: row.component + '#' + row.port },
  })
  const left = target(first)
  const right = target(second, 'backup')
  const report = (...outputs) => ({ ...shared, checklist: { ...shared.checklist, outputs } })
  reply.checklist.outputs = [left, right]
  const pending = report(target(a), target(b, 'backup'))
  await check(client, root, pending, true)
  const tests = [raw.tests[0], { ...raw.tests[0], component: b.component, export: 'backup' }]
  reply.harnesses.candidates = [{ ...raw, tests }]
  const find = { ...args, harnessOffset: reply.harnesses.offset }
  const page = await call(client, find)
  assert.deepEqual(page.structuredContent.checklist, pending.checklist)
  assert.deepEqual(
    page.structuredContent.harnesses.candidates[0].tests.map((test) => test.export),
    ['inbox', 'backup'],
  )
  assert.doesNotMatch(JSON.stringify(page), /[a-f0-9]{64}/)
  reply.harnesses.candidates[0].tests = tests.map((test, i) => ({
    ...test,
    export: tests[1 - i].export,
  }))
  await denied(find, true)
  // An unselected implementation stays missing or invalid, even if its sibling is pending.
  for (const status of ['missing-suite', 'invalid-suite']) {
    const gap = { ...b, status, caseCount: 0, readActions: [] }
    delete gap.suiteSource
    reply.checklist.outputs = [left, { ...gap, suite: null, fixtures: [] }]
    await check(client, root, report(target(a), gap), true)
  }
  for (const invalid of [
    second,
    { ...right, suiteSource: undefined },
    { ...right, suite: raw.sha256 },
    target(second),
    ...[left.suiteSource.target, b.component + '#backup', 'notice/worker@^1.0.0#queue', null].map(
      (target) => ({ ...right, suiteSource: { ...right.suiteSource, target } }),
    ),
  ]) {
    reply.checklist.outputs = [left, invalid]
    await denied(args, true)
  }
  reply.checklist.outputs = [first, right]
  await denied(args, true)
  reply.checklist.outputs = saved
}

// Restrict both MCP representations, even when the Hub includes private data
// alongside valid signatures. A suite's export can differ from the physical port.
async function checkSuiteProjection(client, root, reply, checked, harnesses, denied) {
  const saved = { ...reply }
  const args = { root, includeChecks: true }
  const find = { ...args, harnessOffset: harnesses.offset }
  const candidate = { ...harnesses.candidates[0], pinned: true }
  const selected = { harness: candidate.ref, port: candidate.tests[0].export }
  const raw = {
    ...reply.harnesses.candidates[0],
    pinned: true,
    sha256: randomBytes(32).toString('hex'),
  }
  const secret = raw.signer
  const source = { ...selected, signer: secret, sha256: raw.sha256, cases: [secret], reviewer: secret }
  const row = { ...reply.checklist.outputs[0], suiteSource: source }
  const published = { ...checked.checklist.outputs[0], suiteSource: selected }
  const expected = { ...checked, checklist: { ...checked.checklist, outputs: [published] } }
  reply.checklist = { ...reply.checklist, outputs: [row] }
  reply.harnesses = { ...harnesses, candidates: [raw] }
  await check(client, root, expected, true)
  await check(
    client,
    root,
    { ...expected, harnesses: { ...harnesses, candidates: [candidate] } },
    true,
    find.harnessOffset,
  )
  await denied({ ...args, suites: [selected.harness] })
  await denied({ ...args, suiteSource: selected })
  for (const patch of [
    { pinned: false },
    { ref: 'desk/other@1.0.0' },
    { signer: raw.sha256 },
    { sha256: raw.signer },
    { tests: [{ ...raw.tests[0], export: 'other' }] },
  ]) {
    reply.harnesses.candidates = [{ ...raw, ...patch }]
    await denied(find, true)
  }
  for (const patch of [
    { suiteSource: null },
    { suite: null },
    { suite: 'malformed' },
    { status: 'invalid-suite', caseCount: 0, readActions: [] },
    { status: 'missing-suite', caseCount: 0, readActions: [] },
    ...[
      { harness: 'desk/harness@^1.0.0' },
      { port: 'app.inbox' },
      { sha256: undefined },
      { signer: 'malformed' },
    ].map((invalid) => ({ suiteSource: { ...source, ...invalid } })),
  ]) {
    reply.checklist.outputs = [{ ...row, ...patch }]
    await denied(args, true)
  }
  // Two components may share one contract and therefore the same suite.
  const peer = { ...checked.resources[0], id: 'ops/worker', package: 'notice/worker' }
  const second = { component: peer.package + '@' + peer.version, instances: [peer.id] }
  const other = { ...row, ...second }
  reply.resources = [...reply.resources, peer]
  reply.checklist = { ...reply.checklist, expected: 2, resources: 2, outputs: [row, other] }
  const shared = {
    ...expected,
    resources: [...checked.resources, peer],
    checklist: {
      ...expected.checklist,
      resources: 2,
      expected: 2,
      outputs: [published, { ...published, ...second }],
    },
  }
  await check(client, root, shared, true)
  await checkTargetProjection(client, root, reply, shared, raw, denied)
  for (const patch of [{ port: 'backup' }, { sha256: raw.signer }, { signer: raw.sha256 }]) {
    reply.checklist.outputs[1] = { ...other, suiteSource: { ...other.suiteSource, ...patch } }
    await denied(args, true)
  }
  reply.checklist.outputs[1] = { ...other, suiteSource: undefined }
  await denied(args, true)
  reply.checklist.outputs[1] = { ...other, suite: raw.sha256 }
  await denied(args, true)
  const contract = 'desk/backup@1.0.0'
  peer.provides = { queue: contract }
  reply.checklist.outputs[1] = { ...other, contract }
  await denied(args, true)
  // An unrelated embedded test cannot let a candidate reuse another signer's identity.
  reply.checklist.outputs[1] = { ...other, contract, suiteSource: undefined }
  reply.harnesses.candidates = [
    {
      ...raw,
      signer: raw.sha256,
      tests: [{ ...raw.tests[0], component: second.component, contract, export: 'backup' }],
    },
  ]
  await denied(find, true)
  reply.harnesses.candidates = [
    { ...raw, tests: [{ ...raw.tests[0], component: second.component, contract }] },
  ]
  await denied(find, true)
  Object.assign(reply, saved)
}

async function signedHarness(base, team, separate = false) {
  const put = (manifest) =>
    publish(manifest, resolve(base, 'demo/registries/atlas'), resolve(base, 'demo/keys/atlas.key'))
  const shared = { apiVersion: 'orgkit/v1', title: 'Private test', version: '1.0.0' }
  const provides = { state: 'atlas/status@1.0.0' }
  const behavior = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [{ id: 'check', inputs: {}, expected: { $fixture: 'private-value' } }],
  }
  await put({
    ...shared,
    kind: 'Capability',
    name: 'atlas/status',
    schema: { type: 'string' },
    ...(!separate && { metadata: { 'orgkit.behavior': behavior } }),
  })
  await put({
    ...shared,
    kind: 'Component',
    name: 'atlas/tickets',
    provider: 'atlas/local',
    provides,
    inputs: { type: 'object', additionalProperties: false, properties: {} },
  })
  const root = {
    ...shared,
    kind: 'Blueprint',
    name: 'atlas/harness',
    provides,
    nodes: { app: { use: 'atlas/tickets@1.0.0' } },
    exports: { state: 'app.state' },
  }
  const harness = separate
    ? {
        ...root,
        provides: { ...provides, tested: provides.state },
        exports: { ...root.exports, tested: 'app.state' },
        metadata: { 'orgkit.suites': { apiVersion: 'orgkit/suites-v1', ports: { tested: behavior } } },
      }
    : root
  const { manifest } = await team.agent('design', { root: harness })
  await put(manifest)
  return { ...root, name: 'workspace/tickets' }
}

test('MCP follows local suite selection and removal without exposing signatures or test values', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  let client
  try {
    const policy = resolve(base, 'demo/policy.json')
    const { sources } = await read(policy)
    const inert = { sources, providers: {} }
    await write(policy, inert)
    const root = await signedHarness(base, team, true)
    const args = { root, includeChecks: true, harnessOffset: 0 }
    client = await connect(team.url, process.env[team.keys.agent])
    const missing = await call(client, args)
    assert.equal(missing.structuredContent.checklist.outputs[0].status, 'missing-suite')
    assert.deepEqual(missing.structuredContent.harnesses.candidates, [])
    const harness = 'atlas/harness@1.0.0'
    const behaviorSuites = suiteBindings(await openCatalog(policy), [harness])
    await write(policy, { ...inert, behaviorSuites })
    const result = await call(client, args)
    const { checklist, harnesses } = result.structuredContent
    assert.equal(checklist.executed, false)
    assert.equal(checklist.outputs[0].status, 'pending')
    assert.deepEqual(checklist.outputs[0].suiteSource, { harness, port: 'tested' })
    assert.equal(harnesses.candidates.length, 1)
    assert.equal(harnesses.candidates[0].ref, harness)
    assert.equal(harnesses.candidates[0].tests[0].export, 'tested')
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
    assert.doesNotMatch(JSON.stringify(result), /private-value|Private test|[a-f0-9]{64}/)
    const [row] = (await team.agent('design', args)).checklist.outputs
    const target = 'atlas/tickets@1.0.0#state'
    await write(policy, {
      ...inert,
      behaviorSuites: { [row.contract]: { suite: row.suite, outputs: { [target]: row.suiteSource } } },
    })
    const scoped = structuredClone(result.structuredContent)
    scoped.checklist.outputs[0].suiteSource.target = target
    await check(client, root, scoped, true, 0)
    await write(policy, inert)
    assert.deepEqual(await call(client, args), missing)
    assert.deepEqual(await team.owner('proposals'), [])
    assert.deepEqual((await team.owner('history')).revisions, [])
  } finally {
    await client?.close()
    await team.close()
  }
})

test('MCP checks a parameterized design through a real Hub without any execution grants', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  let client
  try {
    const policy = resolve(base, 'demo/policy.json')
    const { sources } = await read(policy)
    await write(policy, { sources, providers: {} })
    const tickets = await signedHarness(base, team)
    const root = await read('examples/follow-up.json')
    root.inputs = {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } },
      required: ['limit'],
      additionalProperties: false,
    }
    root.nodes.audience.inputs.limit = { $input: 'limit' }
    root.metadata = { 'private-note': 'Local operator context' }
    const direct = await team.agent('design', { root })
    assert.ok(direct.manifest && direct.review)
    assert(!Object.hasOwn(direct, 'checklist'))
    assert.equal(direct.resources.length, 5)
    assert.equal(direct.workflows[0].approval, true)
    assert.deepEqual(direct.parameters, ['limit'])
    const { checklist } = await team.agent('design', { root, includeChecks: true })
    assert.equal(checklist.complete, false)
    assert.equal(checklist.executed, false)
    assert.equal(checklist.matched, 0)
    assert.deepEqual(checklist.outputs.flatMap((r) => r.exports).sort(), ['drafts', 'file'])
    client = await connect(team.url, process.env[team.keys.agent])
    const tool = await listed(client)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.deepEqual(tool.inputSchema.required, ['root'])
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.equal(tool.inputSchema.properties.part.const, true)
    assert.ok(tool.outputSchema.properties.parentPorts)
    assert.equal(tool.inputSchema.properties.includeChecks.const, true)
    assert.equal(tool.inputSchema.properties.harnessOffset.maximum, 1_000_000)
    assert.ok(tool.outputSchema.properties.harnesses)
    assert.ok(tool.outputSchema.properties.checklist)
    const requests = []
    team.server.on('request', (req) => requests.push(req.method + ' ' + req.url))
    const { dependencies, parameters, resources, workflows } = direct
    const expected = {
      scope: 'design',
      published: false,
      dependencies,
      parameters,
      resources,
      workflows,
    }
    await check(client, root, expected)
    const { blueprint, outputs, ...summary } = checklist
    await check(
      client,
      root,
      {
        ...expected,
        checklist: {
          ...summary,
          outputs: outputs.map(({ suite, fixtures, ...row }) => row),
        },
      },
      true,
    )
    const result = await call(client, { root: tickets, includeChecks: true, harnessOffset: 0 })
    assert.equal(result.structuredContent.checklist.outputs[0].status, 'pending')
    assert.deepEqual(result.structuredContent.harnesses, {
      offset: 0,
      nextOffset: null,
      candidates: [
        {
          ref: 'atlas/harness@1.0.0',
          pinned: true,
          providers: ['atlas/local'],
          resources: 1,
          tests: [
            {
              component: tickets.nodes.app.use,
              port: 'state',
              export: 'state',
              contract: tickets.provides.state,
              caseCount: 1,
              readActions: [],
            },
          ],
        },
      ],
    })
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
    assert.doesNotMatch(JSON.stringify(result), /private-value|Private test|[a-f0-9]{64}/)
    assert.deepEqual(requests, [projects, design, projects, design, projects, design])
    assert.equal((await team.agent('workspace')).canDesignPart, true)
    const part = structuredClone(root)
    const contacts = resources.find((r) => r.id === 'audience').bindings.source.contract
    delete part.nodes.sales
    part.requires = { customers: contacts }
    part.nodes.audience.bindings.source = '$parent.customers'
    requests.length = 0
    const preview = await call(client, { root: part, part: true })
    assert.deepEqual(requests, [projects, design])
    const report = preview.structuredContent
    assert.deepEqual(report.parentPorts, { customers: { request: contacts, ref: contacts } })
    assert.deepEqual(report.resources.find((r) => r.id === 'audience').bindings.source, {
      id: '$parent',
      port: 'customers',
      contract: contacts,
    })
    assert.deepEqual(report.parameters, ['limit'])
    assert.equal(report.published, false)
    assert.deepEqual(preview.content, [{ type: 'text', text: JSON.stringify(report) }])
    assert.doesNotMatch(JSON.stringify(preview), /private-note|Local operator context|[a-f0-9]{64}/)
    assert.equal((await call(client, { root: part })).isError, true)
    assert.equal((await call(client, { root: part, part: true, includeChecks: true })).isError, true)
    assert.deepEqual(await team.owner('proposals'), [])
    assert.deepEqual((await team.owner('history')).revisions, [])
    assert.deepEqual((await read(policy)).providers, {})
  } finally {
    await client?.close()
    await team.close()
  }
})

test('MCP filters nested design fields and never falls back to planning or actions', async () => {
  const token = randomBytes(32).toString('hex')
  const permissions = ['catalog', 'plan']
  const scope = { permissions, actions: ['app.queue.recent'] }
  const account = { grants: { sales: scope }, canDesign: true }
  const contract = 'desk/queue@1.0.0'
  const binding = { id: 'ops/desk', port: 'queue', contract }
  const resource = {
    id: 'ops/team',
    package: 'notice/team',
    version: '1.0.0',
    provider: 'notice/log',
    bindings: { incoming: binding },
    provides: { queue: contract },
  }
  const workflow = {
    name: 'ops/notify',
    on: 'ops/desk.queue.created',
    invoke: 'ops/team.queue.post',
    approval: false,
  }
  const expected = {
    scope: 'design',
    published: false,
    dependencies: 2,
    parameters: [],
    resources: [resource],
    workflows: [workflow],
  }
  const reply = {
    ...expected,
    manifest: { metadata: { token } },
    inspect: [token],
    review: token,
    resources: [{ ...resource, inputs: { token }, bindings: { incoming: { ...binding, token } } }],
    workflows: [{ ...workflow, endpoints: [token], when: { token } }],
  }
  const requests = []
  let body,
    fail = false
  const server = createServer(async (req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (req.url === '/v1/projects') return res.end(JSON.stringify(account))
    if (req.url === '/v1/projects/sales/design' && !fail) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      body = JSON.parse(Buffer.concat(chunks))
      return res.end(JSON.stringify(reply))
    }
    res.writeHead(403).end(JSON.stringify({ error: token }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let client
  try {
    client = await connect('http://127.0.0.1:' + server.address().port, token)
    const root = { kind: 'Blueprint' }
    const legacy = await listed(client)
    assert.equal(legacy.inputSchema.properties.part, undefined)
    assert.equal(legacy.outputSchema.properties.parentPorts, undefined)
    assert.equal(legacy.inputSchema.properties.includeChecks, undefined)
    assert.equal(legacy.outputSchema.properties.checklist, undefined)
    requests.length = 0
    await check(client, root, expected)
    assert.deepEqual(body, { root })
    assert.deepEqual(requests, [projects, design])
    async function denied(args, forwarded = false) {
      requests.length = 0
      const result = await call(client, args)
      assert.equal(result.isError, true)
      assert.equal(result.structuredContent, undefined)
      assert(!JSON.stringify(result).includes(token))
      assert.deepEqual(requests, forwarded ? [projects, design] : [projects])
    }
    for (const extra of ['inputs', 'grants', 'review', 'propose', 'publish'])
      await denied({ root, [extra]: token })
    await denied({})
    await denied({ root: [] })
    const request = 'desk/queue@^1.0.0'
    const part = {
      root: {
        ...root,
        requires: { inbox: request },
        nodes: { team: { bindings: { incoming: '$parent.inbox' } } },
      },
      part: true,
    }
    await denied(part)
    account.canDesignPart = true
    const capable = await listed(client)
    assert.equal(capable.inputSchema.properties.part.const, true)
    assert.ok(capable.outputSchema.properties.parentPorts)
    for (const value of [false, null, {}, 1, 'true']) await denied({ ...part, part: value })
    await denied({ root, part: true })
    await denied({ ...part, propose: true })
    await denied({ ...part, inputs: {} })
    await denied({ ...part, root: { ...part.root, requires: { inbox: token } } })
    // An older response cannot substitute for a reviewed part.
    await denied(part, true)
    const previous = reply.resources
    const port = { request, ref: contract, sha256: token, signer: token, note: token }
    const parent = { id: '$parent', port: 'inbox', contract }
    const child = { ...resource, id: 'team', bindings: { incoming: parent } }
    reply.parentPorts = { inbox: port }
    reply.resources = [child]
    const review = await call(client, part)
    assert.deepEqual(body, part)
    assert.deepEqual(review.structuredContent, {
      ...expected,
      resources: [child],
      parentPorts: { inbox: { request, ref: contract } },
    })
    assert.deepEqual(review.content, [{ type: 'text', text: JSON.stringify(review.structuredContent) }])
    assert(!JSON.stringify(review).includes(token))
    await denied({ root }, true)
    for (const invalid of [
      {},
      { other: port },
      { inbox: port, extra: port },
      ...[
        { request: contract },
        { ref: request },
        { ref: 'desk/queue@2.0.0' },
        { ref: 'desk/other@1.0.0' },
        { signer: '' },
        { sha256: 'invalid' },
      ].map((patch) => ({ inbox: { ...port, ...patch } })),
    ]) {
      reply.parentPorts = invalid
      await denied(part, true)
    }
    reply.parentPorts = { inbox: port }
    for (const patch of [{ port: 'unknown' }, { contract: 'desk/queue@1.1.0' }, { id: 'local' }]) {
      reply.resources = [{ ...child, bindings: { incoming: { ...parent, ...patch } } }]
      await denied(part, true)
    }
    reply.resources = previous
    delete reply.parentPorts
    delete account.canDesignPart
    await denied(part)
    const withChecks = { root, includeChecks: true }
    await denied(withChecks)
    account.canPlanChecks = true
    account.canDesignPart = true
    await denied({ ...part, includeChecks: true })
    await denied({ ...part, harnessOffset: 0 })
    assert.ok((await listed(client)).inputSchema.properties.includeChecks)
    for (const includeChecks of [false, null, {}, 1, 'true']) await denied({ root, includeChecks })
    await denied({ ...withChecks, review: token })
    await denied({ ...withChecks, root: { ...root, title: 'a'.repeat(1024 * 1024) } })
    await denied(withChecks, true)
    const row = {
      component: 'notice/team@1.0.0',
      provider: resource.provider,
      port: 'queue',
      contract,
      instances: [resource.id],
      exports: [],
      caseCount: 1,
      readActions: ['recent'],
      writeActions: ['post'],
      status: 'pending',
    }
    const checklist = {
      scope: 'evidence-checklist',
      resources: 1,
      expected: 1,
      matched: 0,
      complete: false,
      executed: false,
      untestable: [],
      outputs: [row],
    }
    reply.checklist = {
      ...checklist,
      blueprint: token,
      outputs: [
        { ...row, suite: token, reviewer: token, adapter: token, review: token, fixtures: ['private'] },
      ],
    }
    await check(client, root, expected)
    assert.deepEqual(body, { root })
    requests.length = 0
    await check(client, root, { ...expected, checklist }, true)
    assert.deepEqual(body, withChecks)
    assert.deepEqual(requests, [projects, design])
    const first = { ...withChecks, harnessOffset: 0 }
    assert.equal((await listed(client)).inputSchema.properties.harnessOffset, undefined)
    await denied(first)
    account.canFindHarnesses = true
    assert.ok((await listed(client)).outputSchema.properties.harnesses)
    await denied({ root, harnessOffset: 0 })
    for (const harnessOffset of [-1, 0.1, '0', false, null, 1_000_001, Number.MAX_SAFE_INTEGER])
      await denied({ ...withChecks, harnessOffset })
    await denied(first, true)
    const checked = { ...expected, checklist }
    const empty = { offset: 0, nextOffset: 8, candidates: [] }
    reply.harnesses = empty
    await check(client, root, { ...checked, harnesses: empty }, true, 0)
    assert.deepEqual(body, first)
    const example = {
      component: row.component,
      port: row.port,
      contract,
      export: 'inbox',
      caseCount: 1,
      readActions: row.readActions,
    }
    const candidate = {
      ref: 'desk/harness@1.2.3',
      pinned: false,
      providers: ['desk/help', row.provider],
      resources: 2,
      tests: [example],
    }
    const harnesses = { offset: 8, nextOffset: null, candidates: [candidate] }
    const testCase = { ...example, fixtures: ['private'], review: token }
    const raw = { ...candidate, tests: [testCase], sha256: token, signer: token, title: token }
    reply.harnesses = { ...harnesses, candidates: [raw], metadata: token }
    await check(client, root, checked, true)
    assert.deepEqual(body, withChecks)
    requests.length = 0
    await check(client, root, { ...checked, harnesses }, true, 8)
    const next = { ...withChecks, harnessOffset: 8 }
    assert.deepEqual(body, next)
    assert.deepEqual(requests, [projects, design])
    await checkSuiteProjection(client, root, reply, checked, harnesses, denied)
    // Large suites can fill the page after the first scanned blueprint.
    reply.harnesses.nextOffset = 9
    await check(client, root, { ...checked, harnesses: { ...harnesses, nextOffset: 9 } }, true, 8)
    reply.harnesses = { offset: 1_000_000, nextOffset: 1_000_001, candidates: [] }
    await denied({ ...withChecks, harnessOffset: 1_000_000 }, true)
    for (const invalid of [
      { offset: 0 },
      { nextOffset: 8, candidates: [] },
      { nextOffset: 17 },
      { nextOffset: 9.5 },
      { nextOffset: 9, candidates: [raw, { ...raw, ref: 'desk/second@1.0.0' }] },
      { candidates: Array(9).fill(raw) },
      { candidates: [raw, raw] },
      { candidates: [raw, { ...raw, ref: 'aaa/test@1.0.0' }] },
    ]) {
      reply.harnesses = { ...harnesses, candidates: [raw], ...invalid }
      await denied(next, true)
    }
    for (const invalid of [
      { ref: 'desk/harness@^1.0.0' },
      { signer: '' },
      { pinned: token },
      { resources: 257 },
      { providers: ['desk/help'] },
      { providers: [row.provider, row.provider] },
      { tests: [] },
      { tests: Array(101).fill(testCase) },
      { tests: [testCase, testCase] },
      ...[
        { component: 'notice/team@2.0.0' },
        { contract: 'desk/queue@2.0.0' },
        { port: 'other' },
        { export: 'app.queue' },
        { fixtures: ['wrong'] },
        { caseCount: 2 },
        { readActions: [] },
      ].map((bad) => ({ tests: [{ ...testCase, ...bad }] })),
    ]) {
      reply.harnesses = { ...harnesses, candidates: [{ ...raw, ...invalid }] }
      await denied(next, true)
    }
    reply.harnesses = { ...harnesses, candidates: [raw] }
    const saved = reply.checklist
    reply.checklist = { unavailable: true }
    await denied(next, true)
    reply.checklist = saved
    delete account.canPlanChecks
    await denied(next)
    account.canPlanChecks = true
    delete account.canFindHarnesses
    await denied(next)
    delete reply.harnesses
    const shared = { ...resource, id: 'mirror/team' }
    const setup = { ...resource, id: 'setup', package: 'notice/setup', provides: {} }
    reply.resources.push(shared, setup)
    reply.checklist = {
      ...checklist,
      resources: 3,
      untestable: ['notice/setup@1.0.0'],
      outputs: [
        {
          ...row,
          instances: [shared.id, resource.id],
          caseCount: 0,
          readActions: [],
          status: 'invalid-suite',
        },
      ],
    }
    await check(
      client,
      root,
      { ...expected, resources: [resource, shared, setup], checklist: reply.checklist },
      true,
    )
    // A forged second copy of the exact same release cannot drop a port.
    reply.resources[1] = { ...shared, provides: {} }
    const original = reply.checklist
    reply.checklist = {
      ...original,
      untestable: [row.component, 'notice/setup@1.0.0'].sort(),
      outputs: [{ ...original.outputs[0], instances: [resource.id] }],
    }
    await denied(withChecks, true)
    reply.resources[1] = shared
    reply.checklist = original
    reply.checklist.outputs[0].instances = [resource.id]
    await denied(withChecks, true)
    reply.resources.length = 1
    reply.checklist = { unavailable: true }
    await check(client, root, { ...expected, checklist: { unavailable: true } }, true)
    for (const invalid of [
      { unavailable: true },
      { executed: true },
      { complete: true },
      { matched: 1 },
      { resources: 0 },
      { expected: 0 },
      { outputs: [] },
      { outputs: [row, row], expected: 2 },
      { untestable: [row.component] },
      { outputs: Array(257).fill(row) },
    ]) {
      reply.checklist = { ...checklist, ...invalid }
      await denied(withChecks, true)
    }
    for (const invalid of [
      { status: 'verified' },
      { status: 'missing-suite' },
      { caseCount: 17 },
      { provider: 'unrelated/log' },
      { component: 'notice/team@2.0.0' },
      { port: 'other' },
      { contract: 'desk/queue@2.0.0' },
      { instances: ['ops/other'] },
      { instances: [resource.id, resource.id] },
      { exports: ['undeclared'] },
      { readActions: [token] },
      { writeActions: ['recent'] },
    ]) {
      reply.checklist = { ...checklist, outputs: [{ ...row, ...invalid }] }
      await denied(withChecks, true)
    }
    reply.checklist = checklist
    await denied({ includeChecks: true, root: { ...root, exports: { queue: 'ops.queue' } } }, true)
    delete account.canPlanChecks
    await denied(withChecks)
    delete reply.checklist
    reply.published = true
    await denied({ root }, true)
    reply.published = false
    reply.parameters = [token]
    await denied({ root }, true)
    const dynamic = {
      kind: 'Blueprint',
      inputs: {
        type: 'object',
        properties: { known: { type: 'integer', default: 0 } },
        required: ['known', 'region'],
        additionalProperties: true,
      },
      nodes: { app: { inputs: { limit: { $input: 'limit' }, known: { $input: 'known' } } } },
    }
    reply.parameters = ['region']
    await denied({ root: dynamic }, true)
    reply.parameters = ['limit', 'region']
    await check(client, dynamic, { ...expected, parameters: reply.parameters })
    reply.parameters = []
    fail = true
    await denied({ root }, true)
    fail = false
    account.canPlanChecks = true
    for (const allowed of [['plan'], ['catalog']]) {
      scope.permissions = allowed
      await denied({ root })
      await denied(withChecks)
      await denied(part)
      assert.equal(await listed(client), undefined)
    }
    scope.permissions = permissions
    delete account.canDesign
    await denied({ root })
    assert.equal(await listed(client), undefined)
  } finally {
    await client?.close()
    await new Promise((done) => server.close(done))
  }
})
