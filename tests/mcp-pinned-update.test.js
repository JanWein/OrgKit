import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { pretty, read, sha } from '../core/io.js'
import { publish } from '../core/registry.js'
import { scratch } from './support.js'
import { launch } from './team.js'

const name = 'orgkit_review_update'
const call = (client, args) => client.callTool({ name, arguments: args })
const listed = async (client) => (await client.listTools()).tools.find((t) => t.name === name)
const crm = 'atlas/sqlite-crm@'
const range = crm + '^1.0.0'
const draft = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'workspace/sales',
  title: 'Private sales draft',
  version: '1.0.0',
  nodes: { crm: { use: crm + '1.0.0' }, backup: { use: range } },
  provides: { contacts: 'atlas/contacts@1.0.0' },
  exports: { contacts: 'crm.contacts' },
}

async function connect(url, token) {
  const client = new Client({ name: 'pinned-reader', version: '1.0.0' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve('bin/orgkit.js'), 'mcp', '--url', url, '--project', 'sales'],
      env: { ORGKIT_TOKEN: token },
    }),
  )
  return client
}

async function check(client, args, { review, releases, retained, pinned, ...rest }) {
  const result = await call(client, args)
  assert.deepEqual(result.structuredContent, {
    ...rest,
    releases: releases.map(({ ref, kind, operation }) => ({ ref, kind, operation })),
    retained: retained.map(({ ref, kind }) => ({ ref, kind })),
    ...(args.pin && { pinnedDependencies: Object.keys(pinned.dependencies.selections).length }),
  })
  assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(result.structuredContent) }])
  assert.doesNotMatch(JSON.stringify(result), /[a-f0-9]{64}|orgkit.dependencies|Private sales draft/)
}

test('MCP checks a pinned Hub draft, keeps an unselected range and exposes only the pin count', async (t) => {
  const base = await scratch(t)
  const team = await launch(base)
  let client
  try {
    const { manifest: root } = await team.planner('design', { root: draft })
    const next = await read('examples/packages/atlas/sqlite-crm-1.1.0.json')
    next.version = '1.2.0'
    await publish(next, resolve(base, 'demo/registries/atlas'), resolve(base, 'demo/keys/atlas.key'))
    const args = { root, updates: { crm: crm + next.version }, pin: true }
    const report = await team.planner('reviewupdate', args)
    assert.equal(report.pinned.dependencies.selections[range].version, '1.1.0')
    assert.deepEqual(
      report.resources.map((r) => r.id),
      ['crm'],
    )
    client = await connect(team.url, process.env[team.keys.planner])
    const tool = await listed(client)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.inputSchema.properties.pin.const, true)
    assert.deepEqual(tool.inputSchema.required, ['root', 'updates'])
    assert.ok(tool.outputSchema.properties.pinnedDependencies)
    const requests = []
    team.server.on('request', (req) => requests.push(req.method + ' ' + req.url))
    await check(client, args, report)
    assert.deepEqual(requests, ['GET /v1/projects', 'POST /v1/projects/sales/reviewupdate'])
    assert.deepEqual(await team.owner('proposals'), [])
    assert.deepEqual((await team.owner('history')).revisions, [])
  } finally {
    await client?.close()
    await team.close()
  }
})

test('MCP never downgrades a pin request or trusts mismatched dependency identities', async () => {
  const token = randomBytes(32).toString('hex')
  const account = { canReviewUpdate: true, grants: { sales: { permissions: ['catalog', 'plan'] } } }
  const to = crm + '1.1.0'
  const args = { root: draft, updates: { crm: to } }
  const request = { ...args, pin: true }
  const pin = { version: '1.1.0', sha256: 'a'.repeat(64), signer: token }
  const cap = { ...pin, version: '1.0.0', sha256: 'b'.repeat(64) }
  const contact = draft.provides.contacts
  const totals = { resources: 2, workflows: 0 }
  const plain = {
    scope: 'update',
    executed: false,
    published: false,
    review: token,
    changes: [{ node: 'crm', from: draft.nodes.crm.use, to, kind: 'Component' }],
    before: totals,
    after: totals,
    releases: [
      { ref: draft.nodes.crm.use, kind: 'Component', operation: 'remove', signer: token, sha256: token },
    ],
    retained: [
      { ref: to, kind: 'Component', sha256: pin.sha256, signer: token },
      { ref: contact, kind: 'Capability', sha256: cap.sha256, signer: token },
    ],
    resources: [],
    workflows: [],
    bindings: [],
    exports: [],
    warnings: [],
  }
  // Two requests share one release. Recompute the file hash even for invalid
  // selections so the comparison must check the actual inventory and ranges.
  function withPins(selections = { [range]: pin, [to]: pin, [contact]: cap }) {
    const dependencies = { apiVersion: 'orgkit/dependencies-v1', selections }
    const candidate = structuredClone(draft)
    candidate.nodes.crm.use = to
    candidate.metadata = { 'orgkit.dependencies': dependencies }
    return { ...plain, pinned: { dependencies, sha256: sha(pretty(candidate)) } }
  }
  let report = plain
  const forwarded = []
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/projects') return res.end(JSON.stringify(account))
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    forwarded.push([req.method, req.url, chunks.length && JSON.parse(Buffer.concat(chunks))])
    res.end(JSON.stringify(report))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let client
  try {
    client = await connect('http://127.0.0.1:' + server.address().port, token)
    async function denied(input, sent = false) {
      forwarded.length = 0
      const error = await call(client, input)
      assert.equal(error.isError, true)
      assert.equal(error.structuredContent, undefined)
      assert(!JSON.stringify(error).includes(token))
      assert.deepEqual(forwarded, sent ? [['POST', '/v1/projects/sales/reviewupdate', input]] : [])
    }
    const old = await listed(client)
    assert.equal(old.inputSchema.properties.pin, undefined)
    assert.equal(old.outputSchema.properties.pinnedDependencies, undefined)
    await check(client, args, plain)
    await denied(request)
    account.canPinUpdate = true
    assert.ok((await listed(client)).inputSchema.properties.pin)
    for (const value of [false, 'true', 1, null]) await denied({ ...args, pin: value })
    await denied(request, true)
    report = withPins()
    await check(client, request, report)
    await check(client, args, plain)
    // Both inventories agree internally, but an untouched backup must keep
    // the caller's prior selection even if a newer version is compatible.
    const previous = { version: '1.0.0', sha256: token, signer: token }
    const root = structuredClone(draft)
    root.metadata = {
      'orgkit.dependencies': {
        apiVersion: 'orgkit/dependencies-v1',
        selections: { [draft.nodes.crm.use]: previous, [range]: previous, [contact]: cap },
      },
    }
    report.retained = [plain.retained[1]]
    report.releases = [...plain.releases, { ...plain.retained[0], operation: 'add' }]
    await denied({ ...request, root }, true)
    const selections = report.pinned.dependencies.selections
    for (report of [
      { ...plain, pinned: { ...withPins().pinned, sha256: token } },
      { ...plain, pinned: { dependencies: {}, sha256: token } },
      withPins({ ...selections, [to]: { ...pin, signer: pin.sha256 } }),
      withPins({ ...selections, [range]: { ...pin, sha256: token } }),
      withPins({ ...selections, [range]: { ...pin, version: '1.0.0' } }),
      withPins({ ...selections, [crm + '^2.0.0']: pin }),
      withPins({ ...selections, [crm + '*']: pin }),
      withPins({ [range]: pin, [contact]: cap }),
      withPins({ [to]: pin, [range]: pin }),
      { ...withPins(), retained: [...plain.retained, plain.retained[0]] },
    ])
      await denied(request, true)
    account.canReviewUpdate = false
    await denied(request)
    account.canReviewUpdate = true
    account.grants.sales.permissions = ['plan']
    await denied(request)
    account.grants.sales.permissions.push('catalog')
    delete account.canPinUpdate
    await denied(request)
    report = plain
    await check(client, args, plain)
  } finally {
    await client?.close()
    await new Promise((done) => server.close(done))
  }
})
