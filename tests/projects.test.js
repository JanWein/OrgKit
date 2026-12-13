import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { launchOffice } from './office-stack.js'
import { projects } from '../examples/projects/setup.mjs'

test('Git, tickets and team notices work across local and nested project blueprints with separate approvals', async (t) => {
  const dir = resolve(await scratch(t), 'projects')
  const { api, apply, close } = await launchOffice(dir, undefined, projects)
  try {
    for (const project of ['project', 'engineering']) {
      const owner = api('operator', project)
      const agent = api('agent', project)
      const nested = project === 'engineering'
      const issues = { id: nested ? 'desk' : 'tracker', port: 'queue', action: 'recent', input: {} }
      const messages = { id: nested ? 'desk' : 'team', port: 'channel', action: 'recent', input: {} }
      const root = (await owner('workspace')).root
      const result = await apply(project, root)
      assert.equal(result.resources.length, 3)
      const git = (...args) =>
        execFileSync('git', ['-C', resolve(dir, 'sample-git'), ...args], {
          encoding: 'utf8',
          windowsHide: true,
        }).trim()
      assert.equal(result.outputs.head.commit, git('rev-parse', 'HEAD'))
      assert((await owner('status')).every((row) => row.healthy))
      const [job] = await owner('deliveries')
      assert.equal(job.status, 'waiting')
      assert.equal(job.name, 'review')
      await assert.rejects(agent('decide', { id: job.id, decision: 'approve' }), /403/)
      assert.deepEqual(await owner('dispatch', {}), [])
      assert.deepEqual((await agent('invoke', issues)).output, [])
      await owner('decide', { id: job.id, decision: 'approve' })
      assert.equal((await owner('dispatch', {}))[0].status, 'done')
      assert.deepEqual((await agent('invoke', issues)).output, [{ ...result.outputs.head, number: 1 }])
      await owner('reconcile', {})
      const [notice] = await owner('deliveries')
      assert.equal(notice.name, 'notify')
      assert.equal(notice.input.number, 1)
      assert.equal(
        notice.input.text,
        'project-demo · Review ticket #1 opened for commit ' + result.outputs.head.commit + '.',
      )
      assert.deepEqual((await agent('invoke', messages)).output, [])
      await owner('decide', { id: notice.id, decision: 'approve' })
      assert.equal((await owner('dispatch', {}))[0].status, 'done')
      const [sent] = (await agent('invoke', messages)).output
      assert.equal(
        sent.text,
        'project-demo · Review ticket #1 opened for commit ' + result.outputs.head.commit + '.',
      )
      await owner('reconcile', {})
      assert.deepEqual(await owner('dispatch', {}), [])
      assert.equal((await owner('deliveries')).length, 2)
      git(
        '-c',
        'user.name=OrgKit Demo',
        '-c',
        'user.email=demo@example.org',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-m',
        'Confidential internal subject',
      )
      assert.equal((await owner('status')).find((s) => s.id === 'repo').healthy, false)
      await owner('reconcile', {})
      const [next] = await owner('deliveries')
      assert.equal(next.status, 'waiting')
      assert.notEqual(next.input.commit, job.input.commit)
      assert.doesNotMatch(JSON.stringify(next), /Confidential|demo@example/)
      await owner('decide', { id: next.id, decision: 'reject' })
      assert.equal((await agent('invoke', issues)).output.length, 1)
      assert.equal((await apply(project)).removed.length, 3)
      assert.equal(git('rev-parse', 'HEAD'), next.input.commit)
    }
  } finally {
    await close()
  }
})
