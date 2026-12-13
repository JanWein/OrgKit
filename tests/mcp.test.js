import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { launch } from './team.js'
import { scratch } from './support.js'
import { profile } from '../core/ecosystem.js'
import { write } from '../core/io.js'

test('official MCP client discovers, plans, proposes and invokes only project-authorized actions', async (t) => {
  const dir = await scratch(t)
  const team = await launch(dir, { indexes: 'indexes.json' })
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  try {
    const details = resolve(dir, 'details.json')
    await write(details, {
      owner: 'Atlas',
      namespace: 'atlas',
      license: 'MIT',
      source: 'https://example.org/atlas',
      location: 'https://example.org/registry',
      expires: '2099-01-01',
    })
    await write(
      resolve(dir, 'offers.json'),
      await profile(
        resolve(dir, 'demo/policy.json'),
        details,
        resolve(dir, 'demo/keys/atlas.key'),
        true,
      ),
    )
    await write(resolve(dir, 'indexes.json'), {
      apiVersion: 'orgkit/indexes-v1',
      indexes: { public: { file: 'offers.json' } },
    })
    const { root } = await team.owner('workspace')
    await team.owner('apply', { review: (await team.owner('plan', { root })).review })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve('bin/orgkit.js'), 'mcp', '--url', team.url, '--project', 'sales'],
        env: { ORGKIT_TOKEN: process.env[team.keys.agent] },
      }),
    )
    const { tools } = await client.listTools()
    assert(!tools.some((t) => /apply|destroy|contacts_search|install|trust/.test(t.name)))
    const found = await client.callTool({
      name: 'orgkit_search',
      arguments: { query: 'capability atlas/contacts' },
    })
    assert.equal(found.structuredContent.matches[0].kind, 'Capability')
    assert.equal(found.structuredContent.total, 1)
    const suggested = await client.callTool({
      name: 'orgkit_recommend',
      arguments: {
        requirements: {
          apiVersion: 'orgkit/requirements-v1',
          title: 'Agent test',
          needs: { contacts: 'atlas/contacts@^1.0.0' },
          outputSources: { contacts: { package: 'atlas/sqlite-crm', port: 'contacts' } },
        },
      },
    })
    assert.ok(suggested.structuredContent.solutions[0].lock)
    assert.ok(
      suggested.structuredContent.solutions.every((s) =>
        s.root.nodes.n1.use.startsWith('atlas/sqlite-crm@'),
      ),
    )
    assert.equal(suggested.structuredContent.solutions[0].review, undefined)
    const model = await client.callTool({ name: 'orgkit_model', arguments: { root } })
    assert.equal(model.structuredContent['@type'], 'prov:Plan')
    assert.equal(model.structuredContent.systems.length, 4)
    assert.equal(model.structuredContent.flows.length, 3)
    assert.equal(model.structuredContent.review, undefined)
    assert.deepEqual(await team.owner('proposals'), [])
    const summary = tools.find((t) => t.name.startsWith('orgkit_export_file_summary_'))
    assert(summary.outputSchema)
    const result = await client.callTool({ name: summary.name, arguments: { input: {} } })
    assert.equal(result.structuredContent.output.rows, 3)
    const catalog = await client.callTool({ name: 'orgkit_catalog', arguments: { query: 'SQLite CRM' } })
    assert(catalog.structuredContent.packages.some((p) => p.manifest.name === 'atlas/sqlite-crm'))
    const planned = await client.callTool({ name: 'orgkit_plan', arguments: { root } })
    assert.equal(planned.structuredContent.steps.length, 4)
    assert.equal(planned.structuredContent.review, undefined)
    assert((await client.callTool({ name: 'orgkit_apply', arguments: { root } })).isError)
    await client.callTool({ name: 'orgkit_propose', arguments: { root } })
    assert.equal((await team.owner('proposals'))[0].actor, 'agent')
    assert.equal((await team.owner('history')).revisions.length, 1)
  } finally {
    await client.close()
    await team.close()
  }
})
