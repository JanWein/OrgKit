import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { authorize } from '../core/compose.js'
import { executeLocal } from '../core/execute.js'
import { write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { projects } from '../examples/projects/setup.mjs'
import { scratch } from './support.js'

const id = 'projects/billing/desk/tracker'
const head = { project: 'Billing', commit: 'a'.repeat(40) }
const changed = 'b'.repeat(40)
const expected = { context: 'orgkit/verify', creator: 'ci-user' }
const delivery = 'c'.repeat(64)
const repository = 'acme/billing'
const prefix = '/api/v1/repos/' + repository + '/'
const readHead = 'GET commits?limit=1&page=1'
const readStatus = 'GET commits/' + head.commit + '/status?limit=50&page=1'
const search = 'GET issues?state=all&type=issues&limit=50&page=1'
const firstWrite = [readHead, readStatus, 'POST issues']
const receipt = { ...head, number: 1 }
const success = { context: expected.context, creator: { login: expected.creator }, status: 'success' }

async function issueServer(t) {
  const calls = []
  const service = { sha: head.commit, statuses: [success], issues: [] }
  const server = createServer(async (req, res) => {
    const route = req.method + ' ' + req.url.slice(prefix.length)
    calls.push(route)
    const send = (value, code = 200) =>
      res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
    if (!req.url.startsWith(prefix) || req.headers.authorization !== 'token ' + service.token)
      return send({}, 403)
    if (route === readHead) return send([{ sha: service.sha }])
    if (route === readStatus)
      return send({
        sha: head.commit,
        repository: { full_name: repository },
        total_count: service.statuses.length,
        statuses: service.statuses,
      })
    if (route === search || route === 'GET issues?limit=1&type=issues') return send(service.issues)
    if (route === 'GET issues/1' && service.issues.length) return send(service.issues[0])
    if (route !== 'POST issues') return send({}, 404)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (service.reject) return send({}, 503)
    const issue = { ...JSON.parse(Buffer.concat(chunks)), number: service.issues.length + 1 }
    service.issues.push(issue)
    if (service.disconnect) return res.destroy()
    return send(issue, 201)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const destination = 'http://127.0.0.1:' + server.address().port + prefix
  return { calls, service, destination }
}

async function fixture(t) {
  const dir = await scratch(t)
  const bundle = resolve(dir, 'bundle')
  const state = resolve(dir, 'state')
  const monitor = resolve(dir, 'reader')
  await mkdir(resolve(bundle, 'status'), { recursive: true })
  await mkdir(state)
  await mkdir(monitor)
  await copyFile(resolve('sdk/provider.mjs'), resolve(bundle, 'sdk.mjs'))
  for (const name of ['checked-issues.mjs', 'status/provider.mjs']) {
    await copyFile(new URL('../examples/projects/' + name, import.meta.url), resolve(bundle, name))
  }
  const { calls, service, destination } = await issueServer(t)
  const rule = { project: head.project, destination, ...expected }
  const ruleFile = resolve(bundle, 'rule.json')
  const configure = (rules) => writeFile(ruleFile, JSON.stringify({ rules }))
  await configure({ [id]: rule })
  const grant = async (file, token) => {
    const secret = resolve(dir, token + '.secret')
    await writeFile(secret, token, { mode: 0o600 })
    return { file, destination, runner: 'node', secretFiles: { TOKEN: secret } }
  }
  const request = { apiVersion: 'orgkit/provider-v1', version: '1.0.0' }
  const observe = (head) => ({
    op: 'apply',
    operationId: randomUUID(),
    inputs: {},
    dependencies: { head },
  })

  // Capture a successful CI event before the reviewer acts. The monitor
  // and writer run with separate state directories and synthetic tokens.
  await copyFile(resolve(bundle, 'status/provider.mjs'), resolve(monitor, 'provider.mjs'))
  const checkId = 'projects/billing/check'
  await writeFile(resolve(monitor, 'rule.json'), JSON.stringify({ rules: { [checkId]: expected } }))
  service.token = 'reader'
  const prior = await executeLocal(
    await grant(resolve(monitor, 'provider.mjs'), service.token),
    { ...request, id: checkId, package: 'forge/gitea-status', ...observe(head) },
    monitor,
  )
  assert.deepEqual(prior.events, [{ port: 'result', event: 'passed', data: head }])
  service.token = 'writer'
  const writer = await grant(resolve(bundle, 'checked-issues.mjs'), service.token)
  const run = (fields) =>
    executeLocal(writer, { ...request, id, package: 'forge/gitea-issues', ...fields }, state)
  const apply = (revision = head) => run(observe(revision))
  const open = (input = head) => run({ op: 'invoke', port: 'queue', action: 'open', delivery, input })
  assert.deepEqual((await apply()).outputs.queue, { opened: 0 })
  assert.deepEqual(calls.splice(0), [readStatus, 'GET issues?limit=1&type=issues'])
  return { calls, service, open, apply, configure, ruleFile, rule }
}

test('a prior pass cannot authorize a different project, stale revision or non-passing CI result', async (t) => {
  const { calls, service, open, apply } = await fixture(t)
  const different = { ...head, project: 'Stock' }
  await assert.rejects(apply(different))
  await assert.rejects(open(different))
  assert.deepEqual(calls, [])
  service.sha = changed
  await assert.rejects(open())
  assert.deepEqual(calls.splice(0), [readHead])
  service.sha = head.commit
  for (const statuses of [
    [{ ...success, status: 'failure' }],
    [{ ...success, status: 'pending' }],
    [{ ...success, status: 'unknown' }],
    [{ ...success, creator: { login: 'other' } }],
    [{ ...success, context: 'other' }],
    [success, success],
    [],
  ]) {
    service.statuses = statuses
    await assert.rejects(open())
    assert.deepEqual(calls.splice(0), [readHead, readStatus])
  }
  // A blocked delivery has made no POST attempt. Its explicit retry is safe.
  service.statuses = [success]
  assert.deepEqual((await open()).output, receipt)
  assert.deepEqual(calls.splice(0), [...firstWrite, 'GET issues/1'])
  assert.equal(service.issues.length, 1)
  assert.ok(service.issues[0].body.endsWith('orgkit-delivery-' + delivery))
  service.sha = changed
  await assert.rejects(open({ ...head, commit: changed }))
  assert.deepEqual((await open()).output, receipt)
  assert.deepEqual(calls, [])
  assert.equal((await apply()).events.length, 1)
  assert.equal((await apply()).events.length, 0)
})

async function recoverLostResponse({ calls, service, open }) {
  service.disconnect = true
  await assert.rejects(open())
  assert.deepEqual(calls.splice(0), firstWrite)
  assert.equal(service.issues.length, 1)
  service.disconnect = false
  service.sha = changed
  service.statuses = [{ ...success, status: 'failure' }]
  assert.deepEqual((await open()).output, receipt)
  assert.deepEqual(calls.splice(0), [search])
  assert.deepEqual((await open()).output, receipt)
  assert.deepEqual(calls, [])
  assert.equal(service.issues.length, 1)
}

test('a lost POST response permits only readback, even after HEAD and CI have changed', async (t) => {
  await recoverLostResponse(await fixture(t))
})

test('an installed single-project writer binds its route and recovers a lost issue response', async (t) => {
  const dir = await scratch(t)
  const { calls, service, destination } = await issueServer(t)
  const state = resolve(dir, 'state')
  const stack = resolve(dir, 'stack')
  const settings = resolve(dir, 'connections.json')
  await mkdir(state)
  service.token = 'writer'
  await writeFile(resolve(dir, 'issues.secret'), service.token, { mode: 0o600 })
  await writeFile(resolve(dir, 'ci.secret'), 'reader', { mode: 0o600 })
  await write(settings, {
    gitea: { url: destination, credentialFile: 'issues.secret' },
    commitStatus: { ...expected, credentialFile: 'ci.secret' },
  })
  await projects(stack, settings)
  const catalog = await openCatalog(resolve(stack, 'publisher/policy.json'))
  const name = 'forge/gitea-issues'
  const writer = await authorize(catalog, name, name, 'tracker')
  assert.deepEqual(writer.releases, [catalog.packages.get(name + '@1.0.0').sha256])
  const request = { apiVersion: 'orgkit/provider-v1', version: '1.0.0', package: name, id: 'tracker' }
  await executeLocal(
    writer,
    { ...request, op: 'apply', operationId: randomUUID(), inputs: {}, dependencies: { head } },
    state,
  )
  assert.deepEqual(calls.splice(0), ['GET issues?limit=1&type=issues'])
  const action = { ...request, op: 'invoke', port: 'queue', action: 'open', delivery, input: head }
  await assert.rejects(executeLocal(writer, { ...action, id: 'desk/tracker' }, state))
  const other = { ...writer, destination: destination.replace('/billing/', '/other/') }
  await assert.rejects(executeLocal(other, action, state))
  assert.deepEqual(calls, [])
  const open = () => executeLocal(writer, action, state)
  for (const wrong of [{ creator: { login: 'other' } }, { context: 'other' }]) {
    service.statuses = [{ ...success, ...wrong }]
    await assert.rejects(open())
    assert.deepEqual(calls.splice(0), [readHead, readStatus])
  }
  service.statuses = [success]
  await recoverLostResponse({ calls, service, open })
})

test('a failed POST with no matching issue is never reissued, even if CI still passes', async (t) => {
  const { calls, service, open } = await fixture(t)
  service.reject = true
  await assert.rejects(open())
  assert.deepEqual(calls.splice(0), firstWrite)
  service.reject = false
  await assert.rejects(open())
  assert.deepEqual(calls.splice(0), [search])
  service.sha = changed
  await assert.rejects(open())
  assert.deepEqual(calls, [search])
  assert.deepEqual(service.issues, [])
})

test('a missing or mismatched writer rule blocks dispatch before any service call', async (t) => {
  const { calls, configure, rule, ruleFile, open } = await fixture(t)
  for (const rules of [
    { 'projects/stock/desk/tracker': rule },
    { [id]: { ...rule, project: 'Stock' } },
    { [id]: { ...rule, destination: rule.destination.replace('/billing/', '/other/') } },
    { [id]: { ...rule, creator: '' } },
  ]) {
    await configure(rules)
    await assert.rejects(open())
  }
  await rm(ruleFile)
  await assert.rejects(open())
  assert.deepEqual(calls, [])
})
