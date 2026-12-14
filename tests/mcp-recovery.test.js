import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { read, write } from '../core/io.js'
import { launch } from './team.js'
import { scratch } from './support.js'

const name = 'orgkit_recovery'
const call = (client, args = {}) => client.callTool({ name, arguments: args })
const listed = async (client) => (await client.listTools()).tools.find((t) => t.name === name)

async function connect(url, token) {
  const client = new Client({ name: 'recovery-reader', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve('bin/orgkit.js'), 'mcp', '--url', url, '--project', 'sales'],
      env: { ORGKIT_TOKEN: token },
    }),
  )
  return client
}

async function expectSummary(client, expected) {
  const result = await call(client)
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }])
}

test('MCP omits delivery impact and project protection from both plan representations', async () => {
  const token = randomBytes(32).toString('hex')
  const grants = { sales: { permissions: ['plan', 'deliveries', 'history'] } }
  const visible = { steps: [{ id: 'desk/team' }], changes: [{ operation: 'update', id: 'desk/team' }] }
  const report = {
    ...visible,
    review: token,
    protectDeliveries: true,
    activationReview: {
      actions: [{ key: 'desk.channel.post', effect: 'write', direct: false }],
      truncated: false,
    },
    deliveryImpact: [
      {
        name: 'desk/notify',
        target: 'desk/team.channel.post',
        destination: 'https://receiver.example.org/team/',
        change: 'removed',
        counts: { pending: 3 },
        attempted: 1,
      },
    ],
  }
  const server = createServer((req, res) => {
    if (req.url === '/v1/projects') return res.end(JSON.stringify({ grants }))
    if (req.method === 'POST' && req.url === '/v1/projects/sales/plan')
      return res.end(JSON.stringify(report))
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let reader
  try {
    reader = await connect('http://127.0.0.1:' + server.address().port, token)
    for (const enabled of [true, false]) {
      report.protectDeliveries = enabled
      const result = await reader.callTool({ name: 'orgkit_plan', arguments: { root: {} } })
      assert.deepEqual(result.structuredContent, visible)
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(visible) }])
    }
  } finally {
    await reader?.close()
    await new Promise((done) => server.close(done))
  }
})

test('MCP exposes a failed deployment only to history readers even when action discovery fails', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  const { owner, url, keys } = team
  const clients = []
  try {
    const reader = await connect(url, process.env[keys.owner])
    clients.push(reader)
    const tool = await listed(reader)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema)
    await expectSummary(reader, { paused: false, latestRevision: 0, recovery: null })
    const { root } = await owner('workspace')
    root.title = 'Private revision title'
    root.nodes = { sales: root.nodes.sales }
    root.provides = { contacts: 'atlas/contacts@1.0.0' }
    root.exports = { contacts: 'sales.contacts' }
    const deploy = async () => owner('apply', { review: (await owner('plan', { root })).review })
    assert.equal((await deploy()).revision, 1)
    await expectSummary(reader, { paused: false, latestRevision: 1, recovery: null })
    assert.ok(
      (await reader.listTools()).tools.some((t) =>
        t.name.startsWith('orgkit_sales_crm_contacts_search_'),
      ),
    )

    // Interrupt the real provider after the Hub has accepted the reviewed deployment.
    const project = resolve(base, 'control/project-sales')
    const [resource] = await readdir(resolve(project, 'resources'))
    await mkdir(resolve(project, 'resources', resource, 'contacts.json.tmp'))
    await assert.rejects(deploy(), /apply/i)
    const history = await owner('history')
    assert.ok(history.paused)
    assert.equal(history.revisions[0].title, root.title)
    const { id, at } = history.recovery
    const expected = {
      paused: true,
      latestRevision: 1,
      recovery: { id, at, revision: 1, operation: 'apply', transfers: 0 },
    }
    await expectSummary(reader, expected)
    const plan = await reader.callTool({ name: 'orgkit_plan', arguments: { root } })
    assert.ok(plan.structuredContent.steps.length)
    for (const field of ['review', 'recovery', 'resuming', 'originalTransfers'])
      assert(!Object.hasOwn(plan.structuredContent, field))

    const policy = resolve(base, 'demo/policy.json')
    const config = await read(policy)
    config.sources.atlas.publicKey = 'unavailable.pub'
    await write(policy, config)
    await assert.rejects(owner('actions'))
    const { tools } = await reader.listTools()
    assert.ok(tools.some((t) => t.name === name))
    assert.ok(!tools.some((t) => t.name.startsWith('orgkit_sales_crm_contacts_search_')))
    await expectSummary(reader, expected)
    const agent = await connect(url, process.env[keys.agent])
    clients.push(agent)
    assert.equal(await listed(agent), undefined)
    assert.equal((await call(agent)).isError, true)
    assert.equal((await call(reader, { recover: id })).isError, true)
    assert.deepEqual(await owner('proposals'), [])
    assert.deepEqual(await owner('history'), history)
  } finally {
    for (const client of clients) await client.close()
    await team.close()
  }
})

test('MCP filters both response channels, rejects malformed fields and rechecks cached tool permissions', async () => {
  const token = randomBytes(32).toString('hex')
  const permissions = ['history']
  const recovery = {
    id: randomUUID(),
    at: new Date().toISOString(),
    revision: 4,
    operation: 'destroy',
    transfers: 0,
  }
  const history = {
    paused: token,
    revisions: [{ n: 4, title: token, actor: token, body: { root: token } }, { n: 3 }],
    recovery: { ...recovery, approvals: [token], inputs: { token }, snapshot: token },
  }
  const requests = []
  let fail = false
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (req.url === '/v1/projects')
      return res.end(JSON.stringify({ grants: { sales: { permissions, actions: [] } } }))
    if (req.url === '/v1/projects/sales/history' && !fail) return res.end(JSON.stringify(history))
    res.writeHead(403).end(JSON.stringify({ error: token }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let reader
  try {
    reader = await connect('http://127.0.0.1:' + server.address().port, token)
    assert.ok(await listed(reader))
    requests.length = 0
    await expectSummary(reader, { paused: true, latestRevision: 4, recovery })
    assert.deepEqual(requests, ['GET /v1/projects', 'GET /v1/projects/sales/history'])
    async function denied() {
      const result = await call(reader)
      assert.equal(result.isError, true)
      assert.equal(result.structuredContent, undefined)
      assert(!JSON.stringify(result).includes(token))
    }
    for (const key of Object.keys(recovery)) {
      history.recovery = { ...recovery, [key]: token }
      await denied()
    }
    history.recovery = recovery
    fail = true
    await denied()
    fail = false
    permissions.pop()
    requests.length = 0
    await denied()
    assert.deepEqual(requests, ['GET /v1/projects'])
    assert.equal(await listed(reader), undefined)
  } finally {
    await reader?.close()
    await new Promise((done) => server.close(done))
  }
})
