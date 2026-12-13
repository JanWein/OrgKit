// Exercise a disposable 1.4 project against a second, separately unpacked installation.
// Usage: node upgrade-project.mjs <old-runtime-directory> <new-runtime-directory>
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [old, next] = process.argv.slice(2)
const load = (folder, module) => import(pathToFileURL(resolve(folder, module)))
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
const write = (file, data) => writeFile(file, JSON.stringify(data), { mode: 0o600 })
assert.equal((await read(resolve(old, 'package.json'))).version, '1.4.0')
const version = (await read(resolve(next, 'package.json'))).version
assert.match(version, /^1\.(?:[5-9]|[1-9]\d+)\./)
const { projects } = await load(old, 'examples/projects/setup.mjs')
const base = await mkdtemp(resolve(tmpdir(), 'orgkit-transition-'))
const work = resolve(base, 'desk')
const repo = resolve(base, 'repo')
const connections = resolve(base, 'connections.json')
const git = (...args) =>
  execFileSync('git', args, {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: base,
      GIT_CONFIG_NOSYSTEM: '1',
    },
    windowsHide: true,
    encoding: 'utf8',
  })
const commit = (subject) => {
  git(
    '-C',
    repo,
    '-c',
    'user.name=OrgKit Test',
    '-c',
    'user.email=test@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    subject,
  )
  return git('-C', repo, 'rev-parse', 'HEAD').trim()
}
const active = []
const close = async () => {
  while (active.length) await new Promise((ok) => active.pop().close(ok))
}
const path = (file) => resolve(work, file + '.json')
const stack = async (folder) => {
  const { client } = await load(folder, 'core/client.js')
  const start = async (name, module) => {
    const service = (await load(folder, 'core/' + module + '.js'))[name]
    const server = await service(path(name))
    active.push(server)
    return 'http://127.0.0.1:' + server.address().port
  }
  const registry = await start('registry', 'distribution')
  const worker = await start('worker', 'worker')
  const policy = await read(path('policy'))
  if (folder === old) {
    for (const [name, source] of Object.entries(policy.sources)) source.location = registry + '/' + name
    for (const provider of Object.values(policy.providers)) provider.endpoint = worker + '/v1/execute'
    await write(path('policy'), policy)
    for (const [name, url] of Object.entries({ registry, worker }))
      await write(path(name), { ...(await read(path(name))), port: Number(new URL(url).port) })
  } else {
    assert(Object.values(policy.providers).every((p) => p.endpoint === worker + '/v1/execute'))
  }
  const hub = await start('hub', 'hub')
  const api = client(hub, 'project', 'ORGKIT_OPERATOR')
  const planner = client(hub, 'project', 'ORGKIT_PLANNER')
  const recent = async (id, port) =>
    (await api('invoke', { id, port, action: 'recent', input: {} })).output
  const apply = async () => {
    const { root, lock } = await planner('workspace')
    const { review } = await planner('plan', { root, lock, propose: true })
    return api('apply', { review, confirm: 'project' })
  }
  const approve = async (id) => api('decide', { id, decision: 'approve' })
  const send = async (id) => {
    await approve(id)
    assert.deepEqual(await api('dispatch', {}), [{ id, status: 'done' }])
    await api('reconcile', {})
  }
  return {
    api,
    apply,
    approve,
    send,
    tickets: () => recent('tracker', 'queue'),
    messages: () => recent('team', 'channel'),
  }
}
try {
  git('init', '--initial-branch=main', repo)
  const first = commit('First')
  await write(connections, { checkout: repo })
  const { variables } = await projects(work, connections)
  for (const key of variables) process.env[key] = randomBytes(32).toString('hex')
  for (const name of ['registry', 'worker', 'hub'])
    await write(path(name), { ...(await read(path(name))), port: 0 })
  const v14 = await stack(old)
  await v14.apply()
  const [ticket] = await v14.api('deliveries')
  assert.equal(ticket.input.commit, first)
  await v14.send(ticket.id)
  const notice = (await v14.api('deliveries')).find((x) => x.name === 'notify')
  await v14.approve(notice.id)
  const previous = await v14.tickets()
  assert.equal(previous.length, 1)
  assert.deepEqual(await v14.messages(), [])
  await close()
  const v15 = await stack(next)
  assert.deepEqual(await v15.tickets(), previous)
  const [legacy] = (await v15.api('deliverypage', { status: 'pending' })).items
  assert.equal(legacy.id, notice.id)
  assert.equal(legacy.obsolete, true)
  assert.deepEqual(await v15.api('dispatch', {}), [{ id: notice.id, status: 'failed' }])
  await assert.rejects(v15.api('decide', { id: notice.id, decision: 'retry' }), /obsolete/)
  await v15.api('decide', { id: notice.id, decision: 'reject' })
  assert.deepEqual(await v15.messages(), [])
  const second = commit('Second')
  assert.notEqual(first, second)
  await v15.api('reconcile', {})
  const waiting = async () => {
    const { items } = await v15.api('deliverypage', { status: 'waiting' })
    assert.equal(items.length, 1)
    assert.equal(items[0].obsolete, false)
    assert.equal(items[0].input.commit, second)
    return items[0]
  }
  const current = await waiting()
  assert.equal(current.name, 'review')
  await v15.approve(current.id)
  await v15.apply()
  assert.deepEqual(await v15.api('dispatch', {}), [{ id: current.id, status: 'done' }])
  await v15.api('reconcile', {})
  const team = await waiting()
  assert.equal(team.name, 'notify')
  await v15.send(team.id)
  const retained = await v15.tickets()
  assert.deepEqual(retained.map((x) => x.commit).sort(), [first, second].sort())
  const sent = await v15.messages()
  assert.equal(sent.length, 1)
  assert(sent[0].text.includes(second))
  assert(!sent[0].text.includes(first))
  await close()
  const restarted = await stack(next)
  assert.deepEqual(await restarted.tickets(), retained)
  assert.deepEqual(await restarted.messages(), sent)
  assert.deepEqual(await restarted.api('dispatch', {}), [])
  assert.equal((await restarted.api('deliverypage', { status: 'rejected' })).items[0].id, notice.id)
  console.log(
    JSON.stringify({
      from: '1.4.0',
      to: version,
      commits: 2,
      tickets: 2,
      oldNoticeBlocked: true,
      newNotices: 1,
      afterRestart: true,
    }),
  )
} finally {
  await close()
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
