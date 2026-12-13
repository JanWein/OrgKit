import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { launch } from './team.js'
import { scratch } from './support.js'

test('official MCP client discovers, plans, proposes and invokes only project-authorized actions', async (t) => {
  const team = await launch(await scratch(t))
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  try {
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
    assert(!tools.some((t) => /apply|destroy|search/.test(t.name)))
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
