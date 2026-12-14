import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { read } from '../core/io.js'
import { scratch } from './support.js'
import { launch } from './team.js'
import { updateFixture } from './update-fixture.js'

const name = 'orgkit_review_update'
const call = (client, args) => client.callTool({ name, arguments: args })
const listed = async (client) => (await client.listTools()).tools.find((t) => t.name === name)
const projects = 'GET /v1/projects'
const update = 'POST /v1/projects/sales/reviewupdate'

async function connect(url, token) {
  const client = new Client({ name: 'update-reader', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve('bin/orgkit.js'), 'mcp', '--url', url, '--project', 'sales'],
      env: { ORGKIT_TOKEN: token },
    }),
  )
  return client
}

async function check(client, args, expected) {
  const result = await call(client, args)
  assert.deepEqual(result.structuredContent, expected)
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
}

test('MCP reports an approval change in signed project blueprints without execution grants', async (t) => {
  const base = await scratch(t)
  const { policy, root, draft, updates } = await updateFixture(base)
  const team = await launch(base, { policy, root })
  let client
  try {
    const args = { root: draft, updates }
    const { review, releases, retained, ...rest } = await team.planner('reviewupdate', args)
    assert.match(review, /^[a-f0-9]{64}$/)
    assert.equal(releases.length, 2)
    assert.ok(retained.some(({ ref }) => ref === 'forge/git@1.0.0'))
    assert.deepEqual(rest.bindings, [])
    assert.deepEqual(rest.workflows[0].fields, ['approval'])
    assert.deepEqual(rest.warnings, ['approval-removed', 'automatic-action'])
    client = await connect(team.url, process.env[team.keys.planner])
    const tool = await listed(client)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.deepEqual(tool.inputSchema.required, ['root', 'updates'])
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.ok(tool.outputSchema)
    const requests = []
    team.server.on('request', (req) => requests.push(req.method + ' ' + req.url))
    await check(client, args, {
      ...rest,
      releases: releases.map(({ ref, kind, operation }) => ({ ref, kind, operation })),
      retained: retained.map(({ ref, kind }) => ({ ref, kind })),
    })
    assert.deepEqual(requests, [projects, update])
    assert.deepEqual(await team.owner('proposals'), [])
    assert.deepEqual((await team.owner('history')).revisions, [])
    assert.deepEqual((await read(policy)).providers, {})
    assert.deepEqual(await read(root), draft)
  } finally {
    await client?.close()
    await team.close()
  }
})

test('MCP limits both representations to requested updates and rejects stale grants or unsafe replies', async () => {
  const token = randomBytes(32).toString('hex')
  const permissions = ['catalog', 'plan']
  const scope = { permissions, actions: ['desk.queue.recent'] }
  const account = { grants: { sales: scope }, canReviewUpdate: true, canDesign: true }
  const from = 'studio/helpdesk@1.0.0'
  const to = 'studio/helpdesk@1.1.0'
  const root = { kind: 'Blueprint', nodes: { desk: { use: from } } }
  const args = { root, updates: { desk: to } }
  const change = { node: 'desk', from, to, kind: 'Blueprint' }
  const resource = { ref: 'chat/matrix@1.0.0', provider: 'chat/matrix' }
  const workflow = {
    on: 'desk.queue.created',
    invoke: 'desk.channel.post',
    source: 'desk/tickets.queue.created',
    target: 'desk/team.channel.post',
    effect: 'write',
    approval: false,
    attempts: 2,
  }
  const expected = {
    scope: 'update',
    published: false,
    executed: false,
    changes: [change],
    before: { resources: 2, workflows: 1 },
    after: { resources: 2, workflows: 1 },
    releases: [{ ref: to, kind: 'Blueprint', operation: 'add' }],
    retained: [{ ref: 'forge/queue@1.0.0', kind: 'Capability' }],
    resources: [
      {
        id: 'desk/team',
        operation: 'change',
        before: { ...resource, provider: 'chat/local' },
        after: resource,
        fields: ['provider', 'bindings', 'inputs'],
      },
    ],
    bindings: [
      { id: 'desk/team', slot: 'source', before: 'desk/local.queue', after: 'desk/tickets.queue' },
      { id: 'desk/team', slot: 'fallback', after: 'desk/local.queue' },
    ],
    workflows: [
      {
        name: 'desk/notify',
        operation: 'change',
        before: { ...workflow, approval: true },
        after: workflow,
        fields: ['approval'],
      },
    ],
    exports: [{ port: 'channel', before: 'desk/log.channel', after: 'desk/team.channel' }],
    warnings: [
      'approval-removed',
      'automatic-action',
      'provider-changed',
      'export-changed',
      'route-changed',
    ],
  }
  const raw = structuredClone(expected)
  Object.assign(raw, { review: token, root: { token }, narrative: token })
  raw.changes[0].description = token
  raw.before.private = token
  Object.assign(raw.releases[0], { signer: token, sha256: token })
  Object.assign(raw.retained[0], { signer: token, sha256: token, description: token })
  raw.bindings[0].inputs = { token }
  raw.resources[0].after.inputs = { token }
  raw.workflows[0].before.mapping = { token }
  raw.exports[0].binding = token
  const requests = []
  let body,
    report = raw
  const server = createServer(async (req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (req.url === '/v1/projects') return res.end(JSON.stringify(account))
    if (req.url === '/v1/projects/sales/reviewupdate' && report) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      body = JSON.parse(Buffer.concat(chunks))
      return res.end(JSON.stringify(report))
    }
    res.writeHead(403).end(JSON.stringify({ error: token }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let client
  try {
    client = await connect('http://127.0.0.1:' + server.address().port, token)
    assert.ok(await listed(client))
    requests.length = 0
    await check(client, args, expected)
    assert.deepEqual(body, args)
    assert.deepEqual(requests, [projects, update])
    async function denied(input, forwarded = false) {
      requests.length = 0
      const result = await call(client, input)
      assert.equal(result.isError, true)
      assert.equal(result.structuredContent, undefined)
      assert(!JSON.stringify(result).includes(token))
      assert.deepEqual(requests, forwarded ? [projects, update] : [projects])
    }
    for (const extra of ['inputs', 'grants', 'review', 'propose', 'publish', 'lock'])
      await denied({ ...args, [extra]: token })
    await denied({ root })
    await denied({ ...args, root: [] })
    for (const updates of [
      {},
      [],
      { team: to },
      { 'desk/team': to },
      { desk: 'studio/helpdesk@^1.0.0' },
    ])
      await denied({ root, updates })
    for (const invalid of [
      { scope: 'design' },
      { published: true },
      { executed: true },
      { warnings: [token] },
      { changes: [] },
      { changes: [change, change] },
      { changes: [{ ...change, to: from }] },
      { changes: [{ ...change, from: to }] },
      { changes: [{ ...change, node: 'other' }] },
      { releases: [{ ...raw.releases[0], ref: token }] },
      { retained: undefined },
      { retained: [{ ...raw.retained[0], ref: token }] },
      { bindings: undefined },
      { bindings: [{ ...raw.bindings[0], slot: token }] },
      { bindings: [{ ...raw.bindings[0], before: token }] },
      { bindings: [{ id: 'desk/team', slot: 'source' }] },
      { resources: [{ ...raw.resources[0], fields: [token] }] },
      { workflows: [{ ...raw.workflows[0], after: { ...workflow, target: token } }] },
      { workflows: [{ ...raw.workflows[0], operation: 'add' }] },
      { exports: [{ port: 'channel', after: token }] },
    ]) {
      report = { ...raw, ...invalid }
      await denied(args, true)
    }
    report = null
    await denied(args, true)
    report = raw
    for (const allowed of [['plan'], ['catalog']]) {
      scope.permissions = allowed
      await denied(args)
      assert.equal(await listed(client), undefined)
    }
    scope.permissions = permissions
    delete account.canReviewUpdate
    await denied(args)
    assert.equal(await listed(client), undefined)
  } finally {
    await client?.close()
    await new Promise((done) => server.close(done))
  }
})
