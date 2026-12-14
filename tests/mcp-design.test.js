import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { read, write } from '../core/io.js'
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

async function check(client, root, expected, includeChecks = false) {
  const result = await call(client, includeChecks ? { root, includeChecks } : { root })
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
}

test('MCP checks a parameterized design through a real Hub without any execution grants', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  let client
  try {
    const policy = resolve(base, 'demo/policy.json')
    const { sources } = await read(policy)
    await write(policy, { sources, providers: {} })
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
    assert.equal(tool.inputSchema.properties.includeChecks.const, true)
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
    assert.deepEqual(requests, [projects, design, projects, design])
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
    const withChecks = { root, includeChecks: true }
    await denied(withChecks)
    account.canPlanChecks = true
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
        { ...row, suite: token, reviewer: token, adapter: token, review: token, fixtures: [token] },
      ],
    }
    await check(client, root, expected)
    assert.deepEqual(body, { root })
    requests.length = 0
    await check(client, root, { ...expected, checklist }, true)
    assert.deepEqual(body, withChecks)
    assert.deepEqual(requests, [projects, design])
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
