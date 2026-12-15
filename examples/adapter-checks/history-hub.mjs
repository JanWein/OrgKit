// SPDX-License-Identifier: MIT
// Disposable, approved example only. All credentials, services, repositories
// and private cutover manifests stay in the local trial.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cli, runtime } from './checks.mjs'
import { cutover } from './history-cutover.mjs'
import { digest, read, sha } from './json.mjs'

const project = 'engineering'
const prefix = 'division/project/'
const repo = prefix + 'repo'
const desk = prefix + 'desk'
const channel = desk + '/team'
const resources = [channel, desk + '/tracker', repo]
const history = 'records/channel-history@1.0.0'
const save = (path, data) => writeFile(path, JSON.stringify(data), { flag: 'wx', mode: 0o600 })

async function install({ root, catalog, editions, recheck }, checkout) {
  const policy = await read(catalog)
  const { sources, providers } = policy
  assert.deepEqual(providers, {})
  assert.equal(sources.cutover, undefined)
  assert.notEqual(sources.acme.fingerprint, sources.partner.fingerprint)
  const from = 'acme/channel@1.1.0'
  const to = 'partner/channel@1.1.0'
  const route = cli('migration-route', channel, 'history', from, to, '--policy', catalog)
  assert.deepEqual(route, {
    resource: channel,
    port: 'history',
    contract: history,
    contractSha256: sources.records.snapshot[history],
    from,
    fromSha256: sources.acme.snapshot[from],
    to,
    toSha256: sources.partner.snapshot[to],
  })
  const { source, draft } = await cutover(root, catalog, editions)
  sources.cutover = source

  // Each CLI approval belongs to a grant-free catalog. Merge the returned
  // grants only after checking both pins against the combined catalog.
  async function grant(component, adapter, stage, actions, edition) {
    const [name] = component.split('@')
    const [issuer] = name.split('/')
    const args = ['install', component, adapter, stage, '--policy', edition?.policy ?? catalog]
    const plan = edition?.installation ?? cli(...args)
    const { review, ...summary } = plan
    assert.equal(digest(summary), review)
    assert.equal(plan.component, component)
    assert.equal(plan.provider, name)
    assert.equal(plan.adapter, adapter)
    assert.equal(plan.componentSigner, sources[issuer].fingerprint)
    assert.equal(plan.adapterSigner, sources[issuer].fingerprint)
    assert.equal(plan.componentDigest, sources[issuer].snapshot[component])
    assert.equal(plan.release, sources[issuer].snapshot[adapter])
    assert.deepEqual(plan.actions, [])
    assert.deepEqual(plan.secrets, [])
    if (edition) {
      assert.deepEqual(edition.publication, {
        component,
        componentDigest: plan.componentDigest,
        componentSigner: plan.componentSigner,
        adapter,
        release: plan.release,
        adapterSigner: plan.adapterSigner,
        entry: issuer === 'partner' ? 'adapter.py' : 'adapter.mjs',
        inventory: digest(plan.files),
      })
      assert.equal(plan.outputs.history, history)
      await recheck(editions.indexOf(edition))
    }
    const { grant } = cli(...args, '--review', review)
    assert.equal(grant.inventory, digest(plan.files))
    assert.deepEqual(grant.packages, [name])
    assert.deepEqual(grant.releases, [plan.componentDigest])
    assert.deepEqual(grant.origin, {
      namespace: issuer,
      release: plan.release,
      signer: plan.adapterSigner,
    })
    assert.deepEqual(grant.actions, [])
    grant.actions = actions
    grant.readOnly = [actions[0]]
    grant.durableApply = [name]
    if (edition) {
      grant.migrate = [history]
      grant.migrationRoutes = [route]
    }
    providers[name] = grant
  }
  for (const [i, component] of [from, to].entries()) {
    await grant(
      component,
      component.replace('/channel@', '/driver@'),
      editions[i].stage,
      ['forge/channel#recent', 'forge/channel#post'],
      editions[i],
    )
  }
  const adapter = 'forge/project-adapter@1.0.0'
  await grant('forge/git@1.0.0', adapter, join(root, 'git'), ['forge/revision#current'])
  await grant('forge/tickets@1.0.0', adapter, join(root, 'tickets'), [
    'forge/queue#recent',
    'forge/queue#open',
  ])
  const pointer = join(root, 'checkout.path')
  await writeFile(pointer, checkout, { flag: 'wx', mode: 0o600 })
  providers['forge/git'].secretFiles = { REPOSITORY: pointer }
  await save(join(root, 'approved.json'), policy)
  return { route, draft }
}

async function commit(checkout, env, number) {
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: checkout,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  if (number === 1) {
    await mkdir(checkout)
    git('init', '--quiet', '--template=', '--initial-branch=main')
  }
  const file = 'revision-' + number + '.json'
  await save(join(checkout, file), { project, number })
  git('-c', 'core.autocrlf=false', 'add', '--', file)
  git(
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.invalid',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Revision ' + number,
  )
  return { project, commit: git('rev-parse', 'HEAD') }
}

async function localHub(root, env, blueprint) {
  const identity = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { [project]: { permissions, actions } },
  })
  const routes = {
    [repo + '.head.changed->' + desk + '.queue.open']: 'review',
    [desk + '.queue.created->' + desk + '.channel.post']: 'review',
  }
  await save(join(root, 'company.json'), blueprint)
  await save(join(root, 'hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      [project]: {
        policy: 'approved.json',
        root: 'company.json',
        trustedLocal: true,
        dualControl: true,
        routes,
      },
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
  const planner = randomBytes(32).toString('hex')
  const operator = randomBytes(32).toString('hex')
  let child, closed, url
  async function stop() {
    if (child?.pid && child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
  async function start() {
    await stop()
    child = spawn(process.execPath, [join(runtime, 'bin/orgkit.js'), 'hub', 'hub.json'], {
      cwd: root,
      env: { ...env, PLANNER: planner, OPERATOR: operator },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    closed = once(child, 'close')
    const [line] = await Promise.race([
      closed,
      once(child.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
    ])
    const match = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert.ok(match)
    url = 'http://127.0.0.1:' + match[1] + '/v1/projects/' + project + '/'
  }
  async function call(op, body = {}, status = 200, token = operator) {
    const response = await fetch(url + op, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, status)
    return response.json()
  }
  return { start, stop, call, planner }
}

async function verify({ editions, recheck }, { start, call, planner }, { route, draft }, checkout, env) {
  const [before, after] = editions.map((e) => e.blueprint)
  let migratedSteps, migratedWorkflows
  async function deploy(blueprint, index) {
    const plan = await call('plan', { root: blueprint, propose: true }, 200, planner)
    assert.equal(plan.dualControl, true)
    assert.equal(plan.blueprintSha256, sha(JSON.stringify(blueprint, null, 2) + '\n'))
    assert.deepEqual(plan.changes.map((c) => c.id).sort(), resources)
    const update = plan.changes.find((c) => c.id === channel)
    assert.equal(update.package, index === 0 ? 'acme/channel' : 'partner/channel')
    if (blueprint === draft) {
      assert.equal(update.operation, 'transfer')
      assert.equal(update.from, 'acme/channel')
      assert.equal(update.port, 'history')
      assert.equal(update.contract, history)
      assert.ok(update.separateSnapshot && update.retained)
      assert.deepEqual(update.migrationRoute, route)
      assert.ok(plan.changes.every((c) => c.id === channel || c.operation === 'check'))
      migratedSteps = structuredClone(plan.steps)
      migratedWorkflows = plan.workflows
      delete migratedSteps.find((s) => s.id === channel).transfer
    } else if (index === 1) {
      assert.deepEqual(plan.steps, migratedSteps)
      assert.deepEqual(plan.workflows, migratedWorkflows)
      assert.ok(plan.changes.every((c) => ['check', 'update'].includes(c.operation)))
    } else assert.ok(plan.changes.every((c) => c.operation === 'create'))
    const body = { review: plan.review }
    await call('apply', body, 403, planner)
    if (blueprint === draft) await recheck(0)
    await recheck(index)
    const result = await call('apply', body)
    assert.deepEqual(result.changes, plan.changes)
    assert.deepEqual(result.resources.map((r) => r.id).sort(), resources)
    assert.doesNotMatch(JSON.stringify(result), /"(?:notices|delivery|snapshot)":/)
    if (index === 1) {
      assert.deepEqual(result.outputs.queue, { opened: 1 })
      assert.deepEqual(result.outputs.channel, { tickets: 1, messages: 1 })
    }
  }

  const commits = new Set(),
    tickets = [],
    notices = [],
    approvals = []
  const readBack = async (port) =>
    (await call('invoke', { id: desk, port, action: 'recent', input: {} })).output
  async function verifyData() {
    assert.deepEqual(await readBack('queue'), tickets)
    assert.deepEqual(await readBack('channel'), notices)
  }
  async function approve(name, target, input) {
    const waiting = (await call('deliverypage', { status: 'waiting' })).items
    assert.equal(waiting.length, 1)
    const [job] = waiting
    assert.ok(!job.obsolete && job.attempts === 0)
    assert.equal(job.name, prefix + name)
    assert.equal(job.target, desk + '.' + target)
    assert.deepEqual(job.input, input)
    if (name === 'notify' && notices.length === 0) {
      // The old publisher's outstanding post still belongs to the old route.
      const refused = await call('plan', { root: draft, propose: true }, 400, planner)
      assert.equal(
        refused.error,
        'Resolve or reject outstanding deliveries on changing workflow routes before transfer',
      )
      await start()
      assert.deepEqual((await call('deliverypage', { status: 'waiting' })).items, waiting)
    }
    const decision = { id: job.id, decision: 'approve' }
    await call('decide', decision, 403, planner)
    assert.deepEqual(await call('dispatch'), [])
    await call('decide', decision)
    approvals.push(job.id)
    assert.deepEqual(await call('dispatch'), [{ id: job.id, status: 'done' }])
    assert.deepEqual(await call('dispatch'), [])
    await call('reconcile')
  }

  const first = await commit(checkout, env, 1)
  await start()
  await deploy(before, 0)
  for (const number of [1, 2]) {
    const current = number === 1 ? first : await commit(checkout, env, 2)
    if (number === 2) {
      assert.notEqual(current.commit, first.commit)
      await call('reconcile')
    }
    const head = await call('invoke', { id: repo, port: 'head', action: 'current', input: {} })
    assert.deepEqual(head.output, current)
    commits.add(head.output.commit)
    await verifyData()
    await approve('review', 'queue.open', current)
    const ticket = { ...current, number }
    tickets.unshift(ticket)
    const text = project + ' · Review ticket #' + number + ' opened for commit ' + current.commit + '.'
    await approve('notify', 'channel.post', { ...ticket, text })
    const [{ reference }] = await readBack('channel')
    assert.match(reference, number === 1 ? /^node-/ : /^sqlite-/)
    notices.unshift({ text, reference })
    await verifyData()
    if (number === 1) {
      await start()
      await verifyData()
      await deploy(draft, 1)
      await verifyData()
      // Drop the one-time transfer marker. Only the canonical signed edition
      // remains active, with identical step IDs, inputs, workflows and data.
      await deploy(after, 1)
      await start()
      await verifyData()
    }
  }
  await call('reconcile')
  assert.deepEqual(await call('dispatch'), [])
  await verifyData()
  const jobs = await call('deliveries')
  assert.deepEqual(jobs.map((j) => j.id).reverse(), approvals)
  assert.ok(jobs.every((j) => j.status === 'done' && j.approver === 'operator' && j.attempts === 1))
  assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
  const approved = []
  let cursor = 0
  for (;;) {
    const page = await call('audit', { after: cursor })
    for (const item of page.items) {
      if (item.operation === 'approveDelivery' && item.outcome === 'succeeded') {
        assert.equal(item.actor, 'operator')
        approved.push(item.target)
      }
    }
    if (page.items.length < 100) break
    assert.ok(page.cursor > cursor)
    cursor = page.cursor
  }
  assert.deepEqual(approved, approvals)
  const { review } = await call('plan', { destroy: true, propose: true }, 200, planner)
  const body = { review, confirm: project }
  await call('apply', body, 403, planner)
  await recheck(1)
  const result = await call('apply', body)
  assert.deepEqual(result.removed.sort(), resources)
  assert.deepEqual(await call('status'), [])
  return {
    commits: commits.size,
    tickets: tickets.length,
    notices: notices.length,
    approvals: approved.length,
    preservedReference: true,
    blockedOutstanding: true,
    canonicalRestored: true,
    restarts: 3,
    remaining: 0,
  }
}

export async function exerciseHistory(options) {
  const { root, editions } = options
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    TMP: root,
    TEMP: root,
    TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  let hub
  try {
    const checkout = join(root, 'checkout')
    const migration = await install(options, checkout)
    hub = await localHub(root, env, editions[0].blueprint)
    return await verify(options, hub, migration, checkout, env)
  } catch (error) {
    const line = error.stack?.match(/history-(hub|cutover)\.mjs:(\d+):/)
    throw Error(
      'Channel history trial failed' + (line ? ' at history-' + line[1] + '.mjs:' + line[2] : ''),
    )
  } finally {
    await hub?.stop()
  }
}
