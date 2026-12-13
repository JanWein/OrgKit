import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { launchOffice } from './office-stack.js'
import { projects } from '../examples/projects/setup.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { executeLocal } from '../core/execute.js'

test('a lost Gitea response triggers only readback and Matrix rejects altered or encrypted messages', async (t) => {
  const token = randomBytes(32).toString('hex')
  const dir = await scratch(t)
  const secret = resolve(dir, 'project.secret')
  await writeFile(secret, token, { mode: 0o600 })
  const issues = []
  const sent = []
  let encrypted = true
  const srv = createServer(async (req, res) => {
    const isChat = req.url.startsWith('/room/')
    if (req.headers.authorization !== (isChat ? 'Bearer ' : 'token ') + token)
      return res.writeHead(401).end()
    const input = []
    for await (const part of req) input.push(part)
    if (req.method === 'POST' && req.url === '/repo/issues') {
      issues.push({ ...JSON.parse(Buffer.concat(input)), number: 42 })
      return res.destroy()
    }
    if (req.url.startsWith('/repo/issues?')) return res.end(JSON.stringify(issues))
    if (req.url === '/room/state/m.room.create') return res.end('{}')
    if (req.url === '/room/state/m.room.encryption') {
      if (encrypted) return res.end('{"algorithm":"enabled"}')
      return res.writeHead(404).end('{"errcode":"M_NOT_FOUND"}')
    }
    if (req.method === 'PUT' && req.url.startsWith('/room/send/m.room.message/')) {
      sent.push({ body: JSON.parse(Buffer.concat(input)).body, path: req.url })
      return res.end('{"event_id":"$trial"}')
    }
    res.writeHead(400).end()
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => new Promise((done) => srv.close(done)))
  const adapter = (name, path, base) => (req) =>
    executeLocal(
      {
        file: resolve('examples/projects/provider.mjs'),
        runner: 'node',
        secretFiles: { TOKEN: secret },
        destination: 'http://127.0.0.1:' + srv.address().port + '/' + path + '/',
      },
      { apiVersion: 'orgkit/provider-v1', id: path, package: 'forge/' + name, version: '1.0.0', ...req },
      base,
    )
  const tracker = adapter('gitea-issues', 'repo', dir)
  const room = adapter('matrix', 'room', await scratch(t))
  const head = { project: 'trial', commit: 'a'.repeat(40) }
  const observe = { op: 'apply', operationId: randomUUID(), dependencies: { head } }
  await tracker(observe)
  const open = { op: 'invoke', port: 'queue', action: 'open', delivery: 'b'.repeat(64), input: head }
  await assert.rejects(tracker(open), /delivery history/)
  assert.equal((await tracker(open)).output.number, 42)
  assert.equal(issues.length, 1)
  const next = { ...observe, operationId: randomUUID() }
  const confirmed = await tracker(next)
  assert.deepEqual(await tracker(next), confirmed)
  assert.equal((await tracker({ ...next, operationId: randomUUID() })).events.length, 0)
  const apply = { op: 'apply', dependencies: { queue: { opened: 1 } } }
  await assert.rejects(room(apply), /delivery history/)
  encrypted = false
  await room(apply)
  const input = confirmed.events[0].data
  const notice = { op: 'invoke', port: 'channel', action: 'post', delivery: 'c'.repeat(64), input }
  await assert.rejects(
    room({ ...notice, input: { ...input, text: 'arbitrary message' } }),
    /delivery history/,
  )
  encrypted = true
  await assert.rejects(room(notice), /delivery history/)
  encrypted = false
  assert.equal((await room(notice)).output, '$trial')
  await room(notice)
  assert.deepEqual(sent, [{ body: input.text, path: '/room/send/m.room.message/' + notice.delivery }])
})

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
      await assert.rejects(agent('model', { root }), /403/)
      await assert.rejects(agent('prepare', { root }), /403/)
      if (!nested) {
        const release = await api('planner', project)('prepare', { root })
        assert.equal(release.published, false)
        assert.ok(!JSON.stringify(release).includes('127.0.0.1'))
        assert.ok(!JSON.stringify(release).includes('workerPin'))
        const verified = await owner('model', { root: release.manifest })
        assert.equal(verified.workflows.length, 2)
      }
      const model = await api('planner', project)('model', { root })
      assert.equal(model.systems.length, 3)
      assert.equal(model.flows.length, 2)
      assert.equal(model.workflows.filter((w) => w.approval).length, 2)
      assert.equal(model.assertions.length, nested ? 0 : 3)
      assert.deepEqual(model.warnings, [])
      assert.ok(!JSON.stringify(model).includes('project-demo'))
      assert.ok(!JSON.stringify(model).includes('127.0.0.1'))
      assert.deepEqual(await owner('proposals'), [])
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
    const owner = api('operator', 'enterprise')
    const agent = api('agent', 'enterprise')
    const { root, sources } = await owner('workspace')
    assert.equal(sources.length, 5)
    const company = await apply('enterprise', root)
    assert.equal(company.resources.length, 13)
    assert.equal(company.outputs.overview.review, 1)
    const [review] = await owner('deliveries')
    assert.equal(review.target, 'engineering/desk.queue.open')
    await owner('decide', { id: review.id, decision: 'approve' })
    assert.equal((await owner('dispatch', {}))[0].status, 'done')
    await owner('reconcile', {})
    const [notify] = await owner('deliveries')
    assert.equal(notify.target, 'engineering/desk.channel.post')
    const info = await agent('invoke', { id: 'office', port: 'overview', action: 'read', input: {} })
    assert.deepEqual(info.output, company.outputs.overview)
    assert.equal((await apply('enterprise')).removed.length, 13)
  } finally {
    await close()
  }
})
