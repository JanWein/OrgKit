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

async function check(client, root, expected) {
  const result = await call(client, { root })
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
    assert.equal(direct.resources.length, 5)
    assert.equal(direct.workflows[0].approval, true)
    assert.deepEqual(direct.parameters, ['limit'])
    client = await connect(team.url, process.env[team.keys.agent])
    const tool = await listed(client)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.deepEqual(tool.inputSchema.required, ['root'])
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema)
    const requests = []
    team.server.on('request', (req) => requests.push(req.method + ' ' + req.url))
    const { dependencies, parameters, resources, workflows } = direct
    await check(client, root, {
      scope: 'design',
      published: false,
      dependencies,
      parameters,
      resources,
      workflows,
    })
    assert.deepEqual(requests, [projects, design])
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
    assert.ok(await listed(client))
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
    for (const allowed of [['plan'], ['catalog']]) {
      scope.permissions = allowed
      await denied({ root })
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
