import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { link, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { authorize } from '../core/compose.js'
import { registry } from '../core/distribution.js'
import { executeLocal } from '../core/execute.js'
import { read, write } from '../core/io.js'
import { worker } from '../core/worker.js'
import { projects } from '../examples/projects/setup.mjs'
import { scratch } from './support.js'

const secret = () => randomBytes(32).toString('hex')
const condition = { creator: 'robot', context: 'orgkit/verify' }
const head = { project: 'project-demo', commit: 'a'.repeat(40) }
const repo = 'acme/checkout'
const record = {
  status: 'success',
  context: condition.context,
  creator: { login: condition.creator },
  description: 'private build log',
}
const page = {
  sha: head.commit,
  repository: { full_name: repo },
  total_count: 1,
  statuses: [record],
}
const checkRoute = '/api/v1/repos/' + repo + '/commits/' + head.commit + '/status?limit=50&page=1'

async function installation(t) {
  const parent = await scratch(t)
  const base = resolve(parent, 'stack')
  const config = resolve(parent, 'config.json')
  const git = secret()
  const ci = secret()
  const endpoint = { page, headers: {}, hits: 0, denied: 0 }
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json')
    const auth = req.headers.authorization
    if (req.method === 'GET' && auth === 'token ' + ci && req.url === checkRoute) {
      endpoint.hits++
      res.writeHead(endpoint.code || 200, endpoint.headers)
      return res.end(JSON.stringify(endpoint.page))
    }
    if (req.method === 'GET') {
      const prefix = '/api/v1/repos/' + repo + '/'
      if (auth === 'token ' + ci && req.url === prefix + 'commits?limit=1&page=1')
        return res.end(JSON.stringify([{ sha: head.commit }]))
      if (auth === 'token ' + git && req.url === prefix + 'issues?limit=1&type=issues')
        return res.end('[]')
    }
    endpoint.denied++
    res.writeHead(403).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/repos/' + repo + '/'
  await writeFile(resolve(parent, 'ci.secret'), ci, { mode: 0o600 })
  await writeFile(resolve(parent, 'git.secret'), git, { mode: 0o600 })
  await write(config, {
    gitea: { url, credentialFile: 'git.secret' },
    commitStatus: { ...condition, credentialFile: 'ci.secret' },
  })
  const { variables } = await projects(base, config)
  const catalog = {
    base: resolve(base, 'publisher'),
    policy: await read(resolve(base, 'publisher/policy.json')),
  }
  const grant = () => authorize(catalog, 'forge/gitea-status', 'forge/gitea-status')
  return { base, endpoint, variables, grant }
}

test('the optional commit reader accepts a single complete result for the chosen repository, SHA, context and issuer', async (t) => {
  const { endpoint, grant } = await installation(t)
  const work = await scratch(t)
  const local = await grant()
  const request = (data) =>
    executeLocal(
      local,
      {
        apiVersion: 'orgkit/provider-v1',
        package: 'forge/gitea-status',
        version: '1.0.0',
        id: 'check',
        ...data,
      },
      work,
    )
  const poll = (operationId = randomUUID(), target = head) =>
    request({ op: 'apply', operationId, inputs: {}, dependencies: { head: target } })
  const cases = [
    [{ total_count: 0, statuses: null }, 'missing'],
    [{ sha: 'b'.repeat(40) }, 'unverified'],
    [{ repository: { full_name: 'acme/other' } }, 'unverified'],
    [{ statuses: [{ ...record, context: 'other' }] }, 'missing'],
    [{ statuses: [{ ...record, creator: { login: 'other' } }] }, 'unverified'],
    [{ statuses: [{ ...record, creator: null }] }, 'unverified'],
    [{ statuses: [record, record], total_count: 2 }, 'unverified'],
    [{ statuses: [{ ...record, status: 'unknown' }] }, 'unverified'],
    [{ total_count: 2 }, 'unverified'],
    ...['failure', 'pending', 'error', 'skipped', 'running', 'warning'].map((status) => [
      { statuses: [{ ...record, status }] },
      status,
    ]),
  ]
  for (const [changes, state] of cases) {
    endpoint.page = { ...page, state: 'success', ...changes }
    const observation = await poll()
    assert.deepEqual(observation.outputs.result, { ...head, ...condition, state })
    assert.deepEqual(observation.events, [])
  }
  endpoint.page = page
  endpoint.headers = { 'x-total-count': '2' }
  assert.equal((await poll()).outputs.result.state, 'unverified')
  endpoint.headers = { link: '</more>; rel="next"' }
  assert.equal((await poll()).outputs.result.state, 'unverified')
  endpoint.headers = { location: '/elsewhere' }
  endpoint.code = 302
  assert.equal((await poll()).outputs.result.state, 'unavailable')
  assert.equal((await request({ op: 'status' })).healthy, false)
  endpoint.headers = {}
  endpoint.code = 200
  await assert.rejects(poll(randomUUID(), { ...head, commit: 'x'.repeat(40) }))
  endpoint.page = {
    ...page,
    state: 'failure',
    total_count: 2,
    statuses: [{ context: 'other', status: 'failure' }, record],
  }
  endpoint.headers = { 'x-total-count': '2' }
  const id = randomUUID()
  const passed = await poll(id)
  assert.deepEqual(passed.events, [{ port: 'result', event: 'passed', data: head }])
  assert.deepEqual(passed.outputs.result, { ...head, ...condition, state: 'success' })
  assert.doesNotMatch(JSON.stringify(passed), /private build log/)
  const before = endpoint.hits
  endpoint.code = 503
  assert.deepEqual(await poll(id), passed)
  assert.equal(endpoint.hits, before)
  assert.equal((await poll()).outputs.result.state, 'unavailable')
  endpoint.code = 200
  assert.deepEqual((await poll()).events, [])
  assert.equal(endpoint.denied, 0)
  assert.equal(endpoint.hits, cases.length + 6)
  await write(resolve(local.inventoryRoot, 'rule.json'), { ...condition, creator: 'someone-else' })
  await assert.rejects(grant(), /inventory changed/)
})

test('commit monitoring needs a dedicated Gitea read credential and operator rule', async (t) => {
  const dir = await scratch(t)
  const file = resolve(dir, 'config.json')
  const gitea = { url: 'https://git.example.org/api/v1/repos/demo/team/', credentialFile: 'git.secret' }
  await writeFile(resolve(dir, 'git.secret'), secret(), { mode: 0o600 })
  await link(resolve(dir, 'git.secret'), resolve(dir, 'alias.secret'))
  const commitStatus = { ...condition, credentialFile: 'git.secret' }
  for (const values of [
    { commitStatus },
    { gitea, commitStatus },
    { gitea, commitStatus: { ...commitStatus, credentialFile: 'alias.secret' } },
    { gitea, commitStatus: { ...commitStatus, creator: '' } },
    { gitea, commitStatus: { ...commitStatus, context: ' ' } },
    { gitea, commitStatus: { ...commitStatus, url: 'https://elsewhere.example.org/' } },
  ]) {
    await write(file, values)
    await assert.rejects(projects(resolve(dir, 'absent'), file), /read credential/)
  }
})

test('a fresh Hub recovers a successful CI result from the worker after a failed event commit', async (t) => {
  const { base, endpoint, variables } = await installation(t)
  const prior = new Map(variables.map((name) => [name, process.env[name]]))
  const services = []
  let child
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return
    const exit = once(child, 'close')
    child.kill()
    await exit
  }
  async function launchHub() {
    child = spawn(process.execPath, [resolve('bin/orgkit.js'), 'hub', resolve(base, 'hub.json')], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMPDIR: process.env.TMPDIR,
        ...Object.fromEntries(variables.map((name) => [name, process.env[name]])),
      },
    })
    const [output] = await Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
      once(child, 'close'),
    ])
    const port = String(output).match(/port (\d+)/)?.[1]
    assert.ok(port, 'Hub failed to start')
    return (role) => client('http://127.0.0.1:' + port, 'project', 'ORGKIT_' + role)
  }
  try {
    for (const name of variables) process.env[name] = secret()
    for (const [name, start] of [
      ['registry', registry],
      ['worker', worker],
      ['hub', null],
    ]) {
      const file = resolve(base, name + '.json')
      await write(file, { ...(await read(file)), port: 0 })
      if (start) services.push(await start(file))
    }
    const path = resolve(base, 'policy.json')
    const policy = await read(path)
    policy.sources.forge.location = 'http://127.0.0.1:' + services[0].address().port + '/forge'
    for (const provider of Object.values(policy.providers))
      provider.endpoint = 'http://127.0.0.1:' + services[1].address().port + '/v1/execute'
    await write(path, policy)
    const api = await launchHub()
    const planner = api('PLANNER')
    const operator = api('OPERATOR')
    const { root } = await planner('workspace')
    assert.equal(root.workflows.review.on, 'check.result.passed')
    endpoint.page = { ...page, statuses: [{ ...record, status: 'pending' }] }
    const { review } = await planner('plan', { root, propose: true })
    const result = await operator('apply', { review })
    assert.equal(result.outputs.result.state, 'pending')
    assert.deepEqual(await operator('deliveries'), [])
    const file = resolve(base, 'control/project-project/events.sqlite')
    const trigger = (sql) => {
      const db = new DatabaseSync(file)
      try {
        db.exec(sql)
      } finally {
        db.close()
      }
    }
    trigger("CREATE TRIGGER stop_event BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'pause'); END")
    endpoint.page = page
    await assert.rejects(operator('reconcile', {}), /HTTP 400/)
    assert.equal(endpoint.hits, 2)
    assert.deepEqual(await operator('deliveries'), [])
    await stop()
    trigger('DROP TRIGGER stop_event')
    const restarted = await launchHub()
    const owner = restarted('OPERATOR')
    await owner('reconcile', {})
    assert.equal(endpoint.hits, 2)
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 1)
    assert.equal(jobs[0].status, 'waiting')
    assert.equal(jobs[0].target, 'tracker.queue.open')
    assert.deepEqual(jobs[0].input, head)
    const agent = restarted('AGENT')
    assert.deepEqual(
      (await agent('invoke', { id: 'check', port: 'result', action: 'current', input: {} })).output,
      {
        ...head,
        ...condition,
        state: 'success',
      },
    )
    await assert.rejects(agent('decide', { id: jobs[0].id, decision: 'approve' }), /403/)
    await owner('reconcile', {})
    assert.equal(endpoint.hits, 3)
    assert.equal((await owner('deliveries')).length, 1)
    assert.deepEqual(await owner('dispatch', {}), [])
    await owner('decide', { id: jobs[0].id, decision: 'reject' })
    assert.equal(endpoint.denied, 0)
    const destroy = await restarted('PLANNER')('plan', { destroy: true, propose: true })
    assert.equal(
      (await owner('apply', { review: destroy.review, confirm: 'project' })).removed.length,
      4,
    )
  } finally {
    await stop()
    for (const server of services.reverse()) await new Promise((done) => server.close(done))
    for (const [name, value] of prior) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
