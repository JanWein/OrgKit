// SPDX-License-Identifier: MIT
// Run a reviewed channel release in a disposable, loopback-only organisation.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { cli, runtime } from './checks.mjs'
import { digest, file, read } from './json.mjs'

const save = (path, data) => writeFile(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
const project = 'engineering'
const prefix = 'division/project/'
const repo = prefix + 'repo'
const desk = prefix + 'desk'
const resources = [desk + '/team', desk + '/tracker', repo]
const routes = {
  [repo + '.head.changed->' + desk + '.queue.open']: 'review',
  [desk + '.queue.created->' + desk + '.channel.post']: 'review',
}

async function install({ root, catalog, stage, preview, publication }, checkout) {
  assert.deepEqual((await read(catalog)).providers, {})
  assert.deepEqual(publication, {
    component: 'partner/channel@1.0.0',
    componentDigest: preview.componentDigest,
    componentSigner: preview.componentSigner,
    adapter: 'partner/driver@1.0.0',
    release: preview.release,
    adapterSigner: preview.adapterSigner,
    entry: 'adapter.py',
    inventory: digest(preview.files),
  })
  let policy = catalog
  for (const [name, reader, writer] of [
    ['partner/channel', 'channel#recent', 'channel#post'],
    ['forge/git', 'revision#current'],
    ['forge/tickets', 'queue#recent', 'queue#open'],
  ]) {
    const channel = name === 'partner/channel'
    const directory = channel ? stage : join(root, name.split('/')[1])
    const adapter = channel ? publication.adapter : 'forge/project-adapter@1.0.0'
    const args = ['install', name + '@1.0.0', adapter, directory, '--policy', policy]
    const plan = channel ? preview : cli(...args)
    const { review, ...summary } = plan
    assert.equal(digest(summary), review)
    assert.equal(plan.provider, name)
    assert.deepEqual(plan.actions, [])
    assert.deepEqual(plan.secrets, [])
    const { output, grant } = cli(...args, '--review', review)
    assert.deepEqual(grant.origin, {
      namespace: adapter.split('/')[0],
      release: plan.release,
      signer: plan.adapterSigner,
    })
    assert.deepEqual(grant.releases, [plan.componentDigest])
    assert.deepEqual(grant.packages, [name])
    assert.deepEqual(grant.actions, [])
    assert.equal(grant.inventory, digest(plan.files))
    assert.equal(grant.file, resolve(directory, 'code', channel ? publication.entry : 'adapter.mjs'))
    assert.equal(grant.runner, channel ? 'python' : 'node')
    const approved = await read(output)
    const provider = approved.providers[name]
    assert.deepEqual(provider, grant)
    provider.readOnly = ['forge/' + reader]
    provider.actions = writer ? [...provider.readOnly, 'forge/' + writer] : provider.readOnly
    provider.durableApply = [name]
    if (name === 'forge/git') {
      const pointer = join(root, 'repo.path')
      await writeFile(pointer, checkout, { flag: 'wx', mode: 0o600 })
      provider.secretFiles = { REPOSITORY: pointer }
    }
    // Keep relative sources anchored beside the original catalog.
    policy = join(dirname(catalog), 'approved-' + name.split('/')[1] + '.json')
    await save(policy, approved)
  }
  assert.deepEqual(Object.keys((await read(policy)).providers).sort(), [
    'forge/git',
    'forge/tickets',
    'partner/channel',
  ])
  return policy
}

async function commit(checkout, env, number) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: checkout,
      env,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  if (number === 1) {
    await mkdir(checkout)
    git('init', '--quiet', '--template=', '--initial-branch=main')
  }
  const change = 'change-' + number + '.json'
  await save(join(checkout, change), { project, change: number })
  git('-c', 'core.autocrlf=false', 'add', '--', change)
  git(
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.org',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Engineering change ' + number,
  )
  const head = git('rev-parse', 'HEAD')
  assert.match(head, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  return head
}

async function configure(root, policy, blueprint) {
  const identity = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { [project]: { permissions, actions } },
  })
  await save(join(root, 'organisation.json'), blueprint)
  await save(join(root, 'hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      [project]: { policy, root: 'organisation.json', trustedLocal: true, dualControl: true, routes },
    },
    identities: {
      planner: identity('PLANNER', ['plan', 'destroy']),
      operator: identity(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status', 'destroy', 'audit'],
        [
          repo + '.head.current',
          desk + '.queue.recent',
          desk + '.queue.open',
          desk + '.channel.recent',
          desk + '.channel.post',
        ],
      ),
    },
  })
}

function localHub(root, env) {
  const planner = randomBytes(32).toString('hex')
  const operator = randomBytes(32).toString('hex')
  let hub, closed, url
  async function stop() {
    if (hub?.pid && hub.exitCode === null && hub.signalCode === null) hub.kill()
    await closed
  }
  async function start() {
    await stop()
    hub = spawn(process.execPath, [resolve(runtime, 'bin/orgkit.js'), 'hub', 'hub.json'], {
      cwd: root,
      env: { ...env, PLANNER: planner, OPERATOR: operator },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    closed = once(hub, 'close')
    const [line] = await Promise.race([
      closed,
      once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    ])
    const ready = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert.ok(ready)
    url = 'http://127.0.0.1:' + ready[1] + '/v1/projects/' + project + '/'
  }
  async function call(op, body = {}, status = 200, token = operator) {
    const response = await fetch(url + op, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    assert.equal(response.status, status)
    return result
  }
  async function apply(request) {
    const plan = await call('plan', { ...request, propose: true }, 200, planner)
    assert.equal(plan.dualControl, true)
    const body = { review: plan.review }
    if (request.destroy) body.confirm = project
    await call('apply', body, 403, planner)
    return call('apply', body)
  }
  return { start, stop, call, apply, planner }
}

async function verify({ call, start, planner }, handler, checkout, env, first) {
  const recent = (port) => ({ id: desk, port, action: 'recent', input: {} })
  const readBack = async (port) => (await call('invoke', recent(port))).output
  const waiting = async () => (await call('deliverypage', { status: 'waiting' })).items
  const tickets = [],
    notices = [],
    approvals = [],
    commits = [first]
  async function checkState() {
    assert.deepEqual(await readBack('queue'), tickets)
    assert.deepEqual(await readBack('channel'), notices)
  }
  for (const number of [1, 2]) {
    if (number === 2) {
      const second = await commit(checkout, env, number)
      assert.notEqual(second, first)
      commits.push(second)
      await call('reconcile')
    }
    const current = { project, commit: commits.at(-1) }
    const head = await call('invoke', { id: repo, port: 'head', action: 'current', input: {} })
    assert.deepEqual(head.output, current)
    const text = project + ' · Review ticket #' + number + ' opened for commit ' + current.commit + '.'
    await checkState()
    for (const [name, target] of [
      ['review', desk + '.queue.open'],
      ['notify', desk + '.channel.post'],
    ]) {
      const jobs = await waiting()
      assert.equal(jobs.length, 1)
      const [job] = jobs
      assert.equal(job.name, prefix + name)
      assert.equal(job.target, target)
      assert.deepEqual(job.input, name === 'review' ? current : { ...current, number, text })
      if (number === 1 && name === 'notify') {
        await start()
        assert.deepEqual(await waiting(), jobs)
        await checkState()
      }
      const decision = { id: job.id, decision: 'approve' }
      await call('decide', decision, 403, planner)
      assert.deepEqual(await call('dispatch'), [])
      await call('decide', decision)
      approvals.push(job.id)
      assert.deepEqual(await call('dispatch'), [{ id: job.id, status: 'done' }])
      assert.deepEqual(await call('dispatch'), [])
      await call('reconcile')
      if (name === 'review') tickets.unshift({ ...current, number })
      else {
        // References are opaque. Preserve the exact value across reads and restarts.
        const [{ reference }] = await readBack('channel')
        assert.ok(typeof reference === 'string' && reference.length > 0 && [...reference].length <= 400)
        assert.ok(!notices.some((notice) => notice.reference === reference))
        notices.unshift({ text, reference })
      }
      await checkState()
    }
    if (number === 1) {
      const original = await file(handler)
      try {
        await writeFile(handler, Buffer.concat([original, Buffer.from('\n# unreviewed change\n')]))
        const denied = await call('invoke', recent('channel'), 400)
        assert.match(denied.error, /Provider inventory changed/)
      } finally {
        await writeFile(handler, original)
      }
      await start()
    }
    await call('reconcile')
    assert.deepEqual(await call('dispatch'), [])
    await checkState()
    const jobs = await call('deliveries')
    assert.deepEqual(jobs.map((job) => job.id).reverse(), approvals)
    assert.ok(
      jobs.every((job) => job.status === 'done' && job.approver === 'operator' && job.attempts === 1),
    )
  }
  const audit = (await call('audit')).items
  const approved = audit.filter((e) => e.operation === 'approveDelivery' && e.outcome === 'succeeded')
  assert.ok(approved.every((e) => e.actor === 'operator'))
  assert.deepEqual(
    approved.map((e) => e.target),
    approvals,
  )
  assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
  return {
    commits: commits.length,
    tickets: tickets.length,
    notices: notices.length,
    approvals: approved.length,
  }
}

export async function exerciseChannel({ root, catalog, stage, preview, publication, blueprint }) {
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    TMP: root,
    TEMP: root,
    TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const hub = localHub(root, env)
  let phase = 'installation'
  try {
    const checkout = join(root, 'checkout')
    const policy = await install({ root, catalog, stage, preview, publication }, checkout)
    phase = 'setup'
    await configure(root, policy, blueprint)
    const first = await commit(checkout, env, 1)
    await hub.start()
    phase = 'deployment'
    const deployed = await hub.apply({ root: blueprint })
    let evidence
    try {
      assert.deepEqual(deployed.resources.map((r) => r.id).sort(), resources)
      phase = 'deliveries'
      evidence = await verify(hub, join(stage, 'code', 'handlers.py'), checkout, env, first)
    } finally {
      const { removed } = await hub.apply({ destroy: true })
      assert.deepEqual(removed.sort(), resources)
      assert.deepEqual(await hub.call('status'), [])
    }
    return { ...evidence, restarts: 2, changedHandlerDenied: true, remaining: 0 }
  } catch (error) {
    // Do not surface provider output, local paths, Hub credentials or approval tokens.
    const line = error.stack?.match(/channel-hub\.mjs:(\d+):/)?.[1]
    throw Error('Channel Hub check failed during ' + phase + (line ? ' at line ' + line : ''))
  } finally {
    await hub.stop()
  }
}
