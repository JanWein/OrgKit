import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, sha, write } from '../core/io.js'
import { demo } from '../core/setup.js'
import { scratch } from './support.js'
import { permissions } from './team.js'

const target = 'inbox.queue.open'
const other = 'archive.queue.open'
const stale = /Deliveries changed/
const blocked = /Resolve or reject outstanding deliveries/
const address = (server) => 'http://127.0.0.1:' + server.address().port
const hidden = (response) => assert.ok(!Object.hasOwn(response, 'deliveryImpact'))
const impact = (change, counts, attempted = 0) => ({
  name: 'followup',
  target,
  change,
  counts,
  attempted,
})

async function setup(t, { second = false, remote = false, batch = 1, protectDeliveries } = {}) {
  const servers = []
  const keys = {}
  t.after(async () => {
    for (const server of servers.reverse()) await new Promise((done) => server.close(done))
    for (const name of Object.values(keys)) delete process.env[name]
  })
  const base = await scratch(t)
  const { policy } = await demo(base)
  const grants = await read(policy)
  // Reconciliation emits fresh events with identical payloads, without changing
  // the revision, resource configuration, or any of the Hub's files directly.
  const emitter = [
    "import {readFileSync} from 'node:fs'",
    "const {op} = JSON.parse(readFileSync(0,'utf8'))",
    "const data = {file:'private-report.csv',rows:2}",
    "const event = {port:'file',event:'exported',data}",
    'const events = Array(' + batch + ').fill(event)',
    "console.log(JSON.stringify(op === 'apply' ? {ok:true,outputs:{file:data},events} : {ok:true,healthy:true}))",
  ].join('\n')
  await writeFile(resolve(base, 'reports.mjs'), emitter)
  grants.providers['relay/workflows'] = {
    runner: 'node',
    file: 'reports.mjs',
    sha256: sha(emitter),
    packages: ['relay/export'],
  }
  const posts = []
  if (remote) {
    const receiver = createServer((req, res) => {
      req.resume()
      posts.push(req.method)
      if (posts.length <= 2) return res.writeHead(503).end()
      res
        .writeHead(202, {
          location: '/tasks/operations/' + req.headers['idempotency-key'],
          'retry-after': '3600',
        })
        .end()
    })
    receiver.listen(0, '127.0.0.1')
    await once(receiver, 'listening')
    servers.push(receiver)
    const TOKEN = resolve(base, 'receiver.secret')
    await writeFile(TOKEN, randomUUID(), { mode: 0o600 })
    Object.assign(grants.providers['north/tasks'], {
      destination: address(receiver) + '/tasks/',
      secretFiles: { TOKEN },
    })
  }
  await write(policy, grants)

  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/reports',
    version: '1.0.0',
    title: 'Reports',
    nodes: {
      sales: { use: 'atlas/sqlite-crm@1.1.0' },
      export: { use: 'relay/export@2.0.0', bindings: { source: 'sales.contacts' } },
      inbox: { use: 'north/inbox@1.0.0' },
    },
    workflows: { followup: { on: 'export.file.exported', invoke: target, approval: true, attempts: 1 } },
  }
  if (second) {
    root.nodes.archive = structuredClone(root.nodes.inbox)
    root.workflows.archive = { ...root.workflows.followup, invoke: other }
  }
  await write(resolve(base, 'draft.json'), root)
  const identities = {}
  for (const [role, scope] of Object.entries({
    owner: { permissions, actions: [target, other] },
    planner: { permissions: ['catalog', 'plan', 'destroy'], actions: [target, other] },
    operator: { permissions: ['plan', 'deploy', 'destroy', 'deliveries'], actions: [target] },
    restricted: {
      permissions: ['plan', 'deploy', 'destroy', 'deliveries'],
      actions: ['export.file.summary'],
    },
  })) {
    const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
    process.env[tokenEnv] = randomBytes(32).toString('hex')
    keys[role] = tokenEnv
    identities[role] = { tokenEnv, projects: { sales: scope } }
  }
  const config = resolve(base, 'hub.json')
  const routes = Object.fromEntries(
    Object.values(root.workflows).map(({ on, invoke }) => [on + '->' + invoke, 'review']),
  )
  await write(config, {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    identities,
    projects: {
      sales: {
        policy,
        root: 'draft.json',
        trustedLocal: true,
        dualControl: true,
        protectDeliveries,
        routes,
      },
    },
  })
  const server = await hub(config)
  servers.push(server)
  const api = Object.fromEntries(
    Object.entries(keys).map(([role, env]) => [role, client(address(server), 'sales', env)]),
  )
  const propose = (root, call = api.planner) => call('plan', { root, propose: true })
  const apply = ({ review }, call = api.owner) => call('apply', { review, confirm: 'sales' })
  const proposal = async ({ review }, call = api.owner) =>
    (await call('proposals')).find((p) => p.review === review)
  const decide = (id, decision) => api.owner('decide', { id, decision })
  const initial = await propose(root)
  hidden(initial)
  await apply(initial)
  return { ...api, root, propose, apply, proposal, decide, posts }
}

test('Plans and dual-control proposals filter impact for each caller while tracking all affected jobs', async (t) => {
  const { owner, operator, restricted, root, propose, proposal, apply, decide } = await setup(t, {
    second: true,
  })
  const jobs = (await owner('deliverypage', {})).items
  assert.equal(jobs.length, 2)
  const archive = jobs.find((job) => job.target === other)
  const inbox = jobs.find((job) => job.target === target)
  assert.equal(inbox.input.file, 'private-report.csv')
  const removed = { ...root, workflows: {} }
  const blind = await propose(removed)
  const limited = await proposal(blind, operator)
  const full = await proposal(blind)
  const waiting = impact('removed', { waiting: 1 })
  hidden(blind)
  hidden(await restricted('plan', { root: removed }))
  hidden(await proposal(blind, restricted))
  assert.deepEqual(limited.deliveryImpact, [waiting])
  assert.deepEqual(await operator('deliverypage', {}), { items: [inbox], next: null })
  assert.deepEqual(
    full.deliveryImpact.sort((a, b) => a.name.localeCompare(b.name)),
    [{ ...waiting, name: 'archive', target: other }, waiting],
  )
  for (const item of [blind, limited, full]) {
    assert.ok(!Object.hasOwn(item, 'protectDeliveries'))
    const text = JSON.stringify(item)
    assert.doesNotMatch(text, /private-report|deliveryDigest|deliveryFingerprint/)
    for (const job of jobs)
      for (const value of [job.id, job.event, job.signature]) assert.ok(!text.includes(value))
  }
  await decide(archive.id, 'approve')
  await assert.rejects(apply(blind, restricted), stale)
  await assert.rejects(apply(blind, operator), stale)

  // Dispatch on a different, unchanged route must not invalidate this proposal.
  const changed = structuredClone(root)
  changed.workflows.followup.attempts = 2
  const next = await propose(changed, operator)
  assert.deepEqual(next.deliveryImpact, [impact('changed', { waiting: 1 })])
  await assert.rejects(apply(next, operator), /different operator/)
  assert.deepEqual(await owner('dispatch', {}), [{ id: archive.id, status: 'done' }])
  assert.equal((await apply(next)).revision, 2)
  const current = await owner('deliveries')
  assert.equal(current.find((j) => j.id === inbox.id).obsolete, true)
  assert.equal(current.find((j) => j.id === archive.id).status, 'done')
  // Only the fresh follow-up appears, even with an unfinished job under its previous epoch.
  assert.deepEqual((await operator('plan', { root: removed })).deliveryImpact, [waiting])
  for (const job of current.filter((j) => !j.obsolete && j.status === 'waiting'))
    await decide(job.id, 'reject')
  hidden(await owner('plan', { root: removed }))
})

test('An upstream rebind detects a late arrival, identical-count substitution and approval before apply', async (t) => {
  const { owner, root, propose, apply, proposal, decide } = await setup(t)
  const [original] = await owner('deliveries')
  const rebound = structuredClone(root)
  rebound.nodes.sales.inputs = { region: 'Europe' }
  const first = await propose(rebound)
  const affected = [impact('changed', { waiting: 1 })]
  assert.deepEqual((await proposal(first)).deliveryImpact, affected)
  await decide(original.id, 'reject')
  const empty = await propose(rebound)
  hidden(await proposal(empty))
  await owner('reconcile', {})
  const [fresh] = await owner('deliveries')
  assert.notEqual(fresh.id, original.id)
  assert.deepEqual(fresh.input, original.input)
  const latest = await propose(rebound)
  assert.deepEqual((await proposal(latest)).deliveryImpact, affected)
  await assert.rejects(apply(first), stale)
  await assert.rejects(apply(empty), stale)
  const unchanged = await propose({ ...root, title: 'Updated title' })
  hidden(await proposal(unchanged))
  await decide(fresh.id, 'approve')
  await assert.rejects(apply(latest), stale)
  assert.deepEqual((await owner('plan', { root: rebound })).deliveryImpact, [
    impact('changed', { pending: 1 }),
  ])
  const history = await owner('history')
  assert.ok(!history.paused)
  assert.equal(history.revisions.length, 1)
  assert.equal((await apply(unchanged)).revision, 2)
  assert.deepEqual(await owner('dispatch', {}), [{ id: fresh.id, status: 'done' }])
})

test('Strict projects block ordinary changes and destroy until terminal, and detect retries with identical counts', async (t) => {
  const { owner, operator, restricted, root, propose, apply, decide, proposal, posts } = await setup(t, {
    protectDeliveries: true,
    remote: true,
  })
  const [job] = (await owner('deliverypage', {})).items
  assert.match(job.destination, /^http:\/\/127\.0\.0\.1:\d+\/tasks\/$/)
  const destroy = () => operator('plan', { destroy: true, propose: true })
  const check = async (status, attempted) => {
    const plan = await destroy()
    const expected = [{ ...impact('removed', { [status]: 1 }, attempted), destination: job.destination }]
    for (const view of [plan, await proposal(plan)]) {
      assert.equal(view.protectDeliveries, true)
      assert.deepEqual(view.deliveryImpact, expected)
      assert.doesNotMatch(JSON.stringify(view), /private-report|receiver\.secret|Action failed/)
    }
    const limited = await proposal(plan, restricted)
    hidden(limited)
    assert.ok(!JSON.stringify(limited).includes(job.destination))
    await assert.rejects(apply(plan), blocked)
    return plan
  }
  const retire = await propose({ ...root, workflows: {} })
  assert.equal(retire.protectDeliveries, true)
  await assert.rejects(apply(retire, restricted), blocked)
  await check('waiting', 0)
  await decide(job.id, 'approve')
  const dispatch = async (status) =>
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status }])
  await dispatch('failed')
  const failed = await check('failed', 1)
  await decide(job.id, 'retry')
  await dispatch('failed')
  assert.equal((await owner('deliveries'))[0].attempts, 2)
  await assert.rejects(apply(failed), stale)
  await decide(job.id, 'retry')
  await dispatch('checking')
  const checking = await check('checking', 1)
  assert.equal((await owner('workspace')).revision, 1)
  assert.ok(!(await owner('history')).paused)
  await decide(job.id, 'reject')
  await assert.rejects(apply(checking), stale)
  const final = await destroy()
  hidden(final)
  hidden(await proposal(final))
  assert.equal((await apply(final)).revision, 2)
  assert.deepEqual(await owner('status'), [])
  assert.deepEqual(posts, ['POST', 'POST', 'POST'])
})

test('Delivery impact includes unfinished jobs outside both the current page and the legacy list', async (t) => {
  const { owner, root, propose, proposal, apply, decide } = await setup(t, { batch: 60 })
  await owner('reconcile', {})
  assert.equal((await owner('deliveries')).length, 100)
  const plan = await propose({ ...root, workflows: {} })
  assert.deepEqual((await proposal(plan)).deliveryImpact, [impact('removed', { waiting: 120 })])
  let page = await owner('deliverypage', {})
  while (page.next) page = await owner('deliverypage', { before: page.next })
  await decide(page.items.at(-1).id, 'reject')
  await assert.rejects(apply(plan), stale)
})
