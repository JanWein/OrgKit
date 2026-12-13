import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readdir, readFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { scratch } from './support.js'
import { launchOffice } from './office-stack.js'
import { office } from '../examples/office/setup.mjs'

test('office runs all three starter projects with separate approvals, reports and scoped agent queries', async (t) => {
  const dir = resolve(await scratch(t), 'office')
  const { api, apply, close, url } = await launchOffice(dir)
  try {
    await assert.rejects(office(dir), /EEXIST/)
    const owner = api('operator'),
      agent = api('agent')
    const { root, packages } = await owner('workspace')
    assert(packages.some((p) => p.manifest.name === 'office/company'))
    assert(!packages.some((p) => p.manifest.name === 'office/scim'))
    const result = await apply('company', root)
    const expected = { customers: 3, leads: 2, accounts: 3, privileged: 2, review: 1 }
    assert.deepEqual(result.outputs.overview, expected)
    const count = result.resources.length
    assert.equal(count, 12)
    assert((await owner('status')).every((r) => r.healthy))
    const findings = { id: 'access', port: 'findings', action: 'list', input: {} }
    assert.deepEqual((await owner('invoke', findings)).output, ['support-02'])
    await assert.rejects(agent('invoke', findings), /Action denied/)
    await assert.rejects(agent('workspace'), /403/)
    await assert.rejects(agent('deliveries'), /403/)
    const mcp = new Client({ name: 'office-reporting', version: '1.0.0' })
    try {
      await mcp.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [resolve('bin/orgkit.js'), 'mcp', '--url', url, '--project', 'company'],
          env: { ORGKIT_TOKEN: process.env.ORGKIT_AGENT },
        }),
      )
      const { tools } = await mcp.listTools()
      assert.equal(tools.length, 3)
      const get = tools.find((tool) => tool.name.startsWith('orgkit_board_overview_read_'))
      assert.deepEqual(
        (await mcp.callTool({ name: get.name, arguments: { input: {} } })).structuredContent.output,
        expected,
      )
    } finally {
      await mcp.close()
    }
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 3)
    assert(jobs.every((j) => j.status === 'waiting'))
    assert.deepEqual(await owner('dispatch', {}), [])
    const reports = async () =>
      (await readdir(resolve(dir, 'workloads'), { recursive: true })).filter((f) => f.endsWith('.md'))
    assert.equal((await reports()).length, 0)
    for (const job of jobs)
      await owner('decide', {
        id: job.id,
        decision: job.target === 'inbox.queue.open' ? 'reject' : 'approve',
      })
    const done = await owner('dispatch', {})
    assert.equal(done.length, 2)
    assert(done.every((j) => j.status === 'done'))
    const files = await reports()
    assert.equal(files.length, 2)
    for (const f of files) {
      const text = await readFile(resolve(dir, 'workloads', f), 'utf8')
      assert.match(text, /# (Access|Sales) report/)
      assert.doesNotMatch(text, /support-02|example.org/)
    }
    await owner('reconcile', {})
    assert.equal((await owner('events')).items.length, 3)
    assert.deepEqual(await owner('dispatch', {}), [])
    const query = { id: 'access', port: 'history', action: 'recent', input: { limit: 5 } }
    assert.equal((await agent('invoke', query)).output.length, 1)
    root.nodes.directory.inputs = { members: [{ id: 'support-02', active: false, privileged: false }] }
    await apply('company', root)
    const snapshots = (await agent('invoke', query)).output
    assert.deepEqual(
      snapshots.map((r) => r.revision),
      [2, 1],
    )
    assert.equal(snapshots[0].report.metrics.at(-1).count, 0)
    assert.deepEqual((await owner('invoke', findings)).output, [])
    assert.equal((await owner('deliveries')).filter((j) => j.status === 'waiting').length, 1)
    for (const project of ['sales-team', 'access-review']) {
      const client = api('operator', project)
      const deployment = await apply(project, (await client('workspace')).root)
      if (project === 'sales-team') assert.equal(deployment.outputs.file.rows, 2)
      else assert.equal(deployment.outputs.exceptions, 1)
      assert.equal((await apply(project)).removed.length, deployment.resources.length)
    }
    assert.equal((await apply('company')).removed.length, count)
    assert.deepEqual((await reports()).sort(), files.sort())
  } finally {
    await close()
  }
})
