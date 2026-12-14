// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { read, write } from '../core/io.js'
import { projects } from '../examples/projects/setup.mjs'
import { launchOffice } from './office-stack.js'
import { scratch } from './support.js'

test('ordered engineering preserves an open review across a restart and delivers each commit once', async (t) => {
  const base = await scratch(t)
  const checkout = resolve(base, 'existing checkout')
  const settings = resolve(base, 'config/connections.json')
  const dir = resolve(base, 'stack')
  await mkdir(checkout)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: checkout,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: base,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
  function commit(subject) {
    git(
      '-c',
      'user.name=OrgKit',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '--no-gpg-sign',
      '-qm',
      subject,
    )
    return git('rev-parse', 'HEAD')
  }
  const first = commit('A')
  await write(settings, { checkout: '../existing checkout', ordered: true, layout: 'engineering' })
  const { api, apply, close, whileStopped } = await launchOffice(dir, settings, projects)
  try {
    assert.deepEqual(Object.keys((await read(resolve(dir, 'hub.json'))).projects), ['engineering'])
    const operator = api('operator', 'engineering')
    const agent = api('agent', 'engineering')
    const { root } = await operator('workspace')
    assert.equal(root.nodes.repo.use, 'forge/git-cursor@1.0.0')
    const { outputs } = await apply('engineering', root)
    assert.equal(outputs.head.commit, first)
    const { project } = outputs.head
    const recent = async (port) =>
      (await agent('invoke', { id: 'desk', port, action: 'recent', input: {} })).output
    const current = async () =>
      (await agent('invoke', { id: 'repo', port: 'head', action: 'current', input: {} })).output
    const waiting = async () => (await operator('deliveries')).filter((j) => j.status === 'waiting')
    async function approve(name, input) {
      const job = (await waiting()).find((j) => j.name === name)
      assert.ok(job)
      assert.deepEqual(job.input, input)
      assert.deepEqual(await operator('dispatch', {}), [])
      await operator('decide', { id: job.id, decision: 'approve' })
      assert.deepEqual(await operator('dispatch', {}), [{ id: job.id, status: 'done' }])
      return job.id
    }

    const pending = await waiting()
    assert.equal(pending.length, 1)
    await assert.rejects(apply('engineering'), /outstanding deliveries/)
    assert.deepEqual(await waiting(), pending)
    const [second, third] = await whileStopped(() => [commit('B'), commit('C')])
    await operator('reconcile', {})
    assert.deepEqual(await current(), outputs.head)
    assert.deepEqual(await waiting(), pending)
    assert.deepEqual(await recent('queue'), [])
    assert.deepEqual(await recent('channel'), [])

    const tickets = []
    const notices = []
    for (const hash of [first, second, third]) {
      const head = { project, commit: hash }
      assert.deepEqual(await current(), head)
      await approve('review', head)
      const ticket = { ...head, number: tickets.length + 1 }
      tickets.unshift(ticket)
      assert.deepEqual(await recent('queue'), tickets)
      await operator('reconcile', {})
      assert.deepEqual(await recent('channel'), notices)
      const text = project + ' · Review ticket #' + ticket.number + ' opened for commit ' + hash + '.'
      const id = await approve('notify', { ...ticket, text })
      notices.unshift({ text, reference: 'local-' + id })
      assert.deepEqual(await recent('channel'), notices)
    }
    await operator('reconcile', {})
    assert.deepEqual(await operator('dispatch', {}), [])
    const jobs = await operator('deliveries')
    assert.equal(jobs.length, 6)
    assert.equal(new Set(jobs.map((job) => job.id)).size, 6)
    assert.ok(jobs.every((j) => j.status === 'done' && j.attempts === 1 && j.approver === 'operator'))
    assert.deepEqual(await recent('queue'), tickets)
    assert.deepEqual(await recent('channel'), notices)
    assert.equal((await apply('engineering')).removed.length, 3)
    assert.equal(git('rev-parse', 'HEAD'), third)
    assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/main')
    assert.equal(git('status', '--porcelain'), '')
  } finally {
    await close()
  }
})
