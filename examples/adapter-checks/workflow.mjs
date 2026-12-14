// SPDX-License-Identifier: MIT
// Exercise the reviewed release in a disposable, loopback-only engineering project.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { cli, runtime } from './checks.mjs'
import { read } from './json.mjs'

const save = (path, data) => writeFile(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
const project = 'engineering'

async function install({ root, catalog, stage, preview, publication }, checkout) {
  const { grant, output } = cli(
    'install',
    'acme/tickets@1.0.0',
    'acme/driver@1.0.0',
    stage,
    '--policy',
    catalog,
    '--review',
    preview.review,
  )
  assert.equal(grant.origin.release, publication.release)
  assert.deepEqual(grant.releases, [publication.componentDigest])
  assert.equal(grant.inventory, publication.inventory)
  assert.equal(grant.file, join(stage, 'code', publication.entry))
  let policy = output
  for (const name of ['git', 'channel-log']) {
    const args = [
      'install',
      'forge/' + name + '@1.0.0',
      'forge/project-adapter@1.0.0',
      join(root, name),
      '--policy',
      policy,
    ]
    policy = cli(...args, '--review', cli(...args).review).output
  }
  const approved = await read(policy)
  for (const [name, reader, writer] of [
    ['acme/tickets', 'queue#recent', 'queue#open'],
    ['forge/git', 'revision#current'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
  ]) {
    const provider = approved.providers[name]
    assert.deepEqual(provider.actions, [])
    provider.readOnly = ['forge/' + reader]
    provider.actions = writer ? [...provider.readOnly, 'forge/' + writer] : provider.readOnly
    provider.durableApply = [name]
  }
  const pointer = join(root, 'repo.path')
  await writeFile(pointer, checkout, { flag: 'wx', mode: 0o600 })
  approved.providers['forge/git'].secretFiles = { REPOSITORY: pointer }
  // Keep the relative catalog sources anchored in their original directory.
  const path = join(dirname(catalog), 'approved.json')
  await save(path, approved)
  return path
}

async function verify(call, commit) {
  const head = { project, commit }
  const ticket = { ...head, number: 1 }
  const text = project + ' · Review ticket #1 opened for commit ' + commit + '.'
  const recent = async (port) =>
    (await call('invoke', { id: 'desk', port, action: 'recent', input: {} })).output
  const approve = async (name, target, input) => {
    const { items } = await call('deliverypage', { status: 'waiting' })
    assert.equal(items.length, 1)
    const [job] = items
    assert.equal(job.name, name)
    assert.equal(job.target, target)
    assert.deepEqual(job.input, input)
    assert.deepEqual(await call('dispatch'), [])
    await call('decide', { id: job.id, decision: 'approve' })
    assert.deepEqual(await call('dispatch'), [{ id: job.id, status: 'done' }])
    await call('reconcile')
    return job.id
  }
  assert.deepEqual(await recent('queue'), [])
  await approve('review', 'desk.queue.open', head)
  assert.deepEqual(await recent('queue'), [ticket])
  assert.deepEqual(await recent('channel'), [])
  const notice = await approve('notify', 'desk.channel.post', { ...ticket, text })
  await call('reconcile')
  assert.deepEqual(await call('dispatch'), [])
  assert.deepEqual(await recent('queue'), [ticket])
  assert.deepEqual(await recent('channel'), [{ text, reference: 'local-' + notice }])
  const jobs = await call('deliveries')
  assert.equal(jobs.length, 2)
  assert.ok(jobs.every((job) => job.status === 'done' && job.approver === 'operator'))
}

export async function exercise(options) {
  const { root } = options
  const blueprint = await read(new URL('./project.json', import.meta.url))
  const checkout = join(root, 'checkout')
  const policy = await install(options, checkout)
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    TMP: root,
    TEMP: root,
    TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  await mkdir(checkout)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: checkout,
      env,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
    }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
  await save(join(checkout, 'change.json'), { project, change: 1 })
  git('-c', 'core.autocrlf=false', 'add', '--', 'change.json')
  git(
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.org',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Synthetic change',
  )
  const commit = git('rev-parse', 'HEAD')
  const identity = (tokenEnv, permissions, actions = []) => {
    env[tokenEnv] = randomBytes(32).toString('hex')
    return { tokenEnv, projects: { [project]: { permissions, actions } } }
  }
  const routes = Object.fromEntries(
    Object.values(blueprint.workflows).map(({ on, invoke }) => [on + '->' + invoke, 'review']),
  )
  await save(join(root, 'project.json'), blueprint)
  await save(join(root, 'hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      [project]: { policy, root: 'project.json', trustedLocal: true, dualControl: true, routes },
    },
    identities: {
      planner: identity('PLANNER', ['catalog', 'plan', 'destroy']),
      operator: identity(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status', 'destroy'],
        ['desk.queue.recent', 'desk.queue.open', 'desk.channel.recent', 'desk.channel.post'],
      ),
    },
  })
  const hub = spawn(process.execPath, [join(runtime, 'bin/orgkit.js'), 'hub', 'hub.json'], {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const closed = once(hub, 'close')
  try {
    const [line] = await Promise.race([
      closed,
      once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    ])
    const match = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert.ok(match, 'Local Hub failed to start')
    const url = 'http://127.0.0.1:' + match[1] + '/v1/projects/' + project + '/'
    const call = async (op, body = {}) => {
      const token = op === 'plan' ? env.PLANNER : env.OPERATOR
      const response = await fetch(url + op, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      assert.equal(response.status, 200, 'Hub ' + op + ' failed')
      return result
    }
    const plan = await call('plan', { root: blueprint, propose: true })
    assert.equal(plan.dualControl, true)
    const deployed = await call('apply', { review: plan.review })
    try {
      assert.equal(deployed.resources.length, 3)
      // Hub apply returns resource statuses. The queued delivery must carry
      // exactly the revision independently read from the Git checkout.
      await verify(call, commit)
    } finally {
      const { review } = await call('plan', { destroy: true, propose: true })
      assert.equal((await call('apply', { review, confirm: project })).removed.length, 3)
      assert.deepEqual(await call('status'), [])
    }
  } finally {
    if (hub.exitCode === null && hub.signalCode === null) hub.kill()
    await closed
  }
}
