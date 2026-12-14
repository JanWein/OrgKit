// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { reviewActivation } from '../core/activation.js'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { read, write } from '../core/io.js'
import { activationFixture, provider } from './activation-fixture.js'
import { permissions } from './team.js'

// Each instance keeps its own invocation count. Record all adapter calls so a
// refused operation cannot pass by hiding the provider's response.
const program = String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const { op, id, action } = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync('calls', op + '\n')
let count = existsSync('count') ? Number(readFileSync('count', 'utf8')) : 0
const result = { ok: true }
if (op === 'apply') {
  result.outputs = { tickets: count }
  if (id === 'web/desk' && !existsSync('sent')) {
    result.events = [{ port: 'tickets', event: 'changed', data: 7 }]
    writeFileSync('sent', 'yes')
  }
}
if (op === 'invoke') {
  if (action === 'open') writeFileSync('count', String(++count))
  result.output = count
}
if (op === 'status') result.healthy = true
console.log(JSON.stringify(result))
`

async function approve(options) {
  const { review } = await reviewActivation(options)
  const { activation } = await reviewActivation({ ...options, approve: review })
  assert.equal(activation.review, review)
  return activation
}

const recent = { id: 'mobile', port: 'issues', action: 'recent', input: 0 }

async function project(t, noWorkflow = false) {
  const tokenEnv = 'ACTIVATION_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  const reviewerEnv = tokenEnv + '_REVIEWER'
  process.env[reviewerEnv] = randomBytes(32).toString('hex')
  let server
  const stop = async () => {
    if (server?.listening) await new Promise((done) => server.close(done))
  }
  // Close the SQLite writer before the fixture removes its temporary directory.
  t.after(async () => {
    delete process.env[tokenEnv]
    delete process.env[reviewerEnv]
    await stop()
  })
  const { file, options, propose } = await activationFixture(t, true, { program, noWorkflow })
  const policy = await propose((grant) => {
    grant.readOnly = ['forge/queue#recent']
    grant.actions = [...grant.readOnly, ...(noWorkflow ? [] : ['forge/queue#open'])]
  })
  const desk = {
    policy: options.candidate,
    root: options.root,
    activation: await approve(options),
    trustedLocal: true,
    routes: { 'web.issues.changed->mobile.issues.open': 'review' },
  }
  const actions = ['mobile.issues.open', 'mobile.issues.recent']
  const reviewer = {
    permissions: ['plan', 'deploy', 'write'],
    actions: ['mobile.issues.open', 'web/desk.tickets.open', 'web.issues.unknown'],
  }
  const connect = (env) => client('http://127.0.0.1:' + server.address().port, 'desk', env)
  const start = async (operatorActions = actions, reviewerActions = reviewer.actions) => {
    await stop()
    const config = file('hub.json')
    await write(config, {
      apiVersion: 'orgkit/hub-v1',
      storage: 'control',
      projects: { desk },
      identities: {
        operator: { tokenEnv, projects: { desk: { permissions, actions: operatorActions } } },
        reviewer: {
          tokenEnv: reviewerEnv,
          projects: { desk: { ...reviewer, actions: reviewerActions } },
        },
      },
    })
    server = await hub(config)
    return connect(tokenEnv)
  }
  const calls = async () => {
    const { resources } = await read(file('control/project-desk/state.json'))
    assert.equal(resources.length, 2)
    return Promise.all(
      resources.map(({ key }) =>
        readFile(file('control/project-desk/resources/' + key + '/calls'), 'utf8'),
      ),
    )
  }
  const root = await read(options.root)
  async function replace(nodes = root.nodes) {
    // Same releases and actions, but a separately reviewed draft and installation.
    const next = { ...root, title: 'Revised desk', nodes }
    const request = {
      ...options,
      root: file('revised.json'),
      destination: file('replacement'),
      candidate: file('replacement.json'),
      review: undefined,
    }
    await write(request.root, next)
    const { review } = await installBlueprint(request)
    const { output } = await installBlueprint({ ...request, review })
    const candidate = await read(output)
    const { actions, readOnly } = policy.providers[provider]
    Object.assign(candidate.providers[provider], { actions, readOnly })
    await write(request.candidate, candidate)
    desk.root = request.root
    desk.policy = request.candidate
    desk.activation = await approve({ ...request, review })
    return next
  }
  return { file, desk, policy, options, start, peer: () => connect(reviewerEnv), calls, replace, root }
}

test('a fresh policy approval alone cannot switch an active project with the same blueprint and code', async (t) => {
  const { start, root, desk, policy, options, calls } = await project(t)
  let api = await start()
  await api('apply', { review: (await api('plan', { root })).review })
  const [job] = await api('deliveries')
  const before = await calls()
  const initial = desk.activation
  const changed = structuredClone(policy)
  changed.providers[provider].readOnly = []
  await write(desk.policy, changed)
  desk.activation = await approve(options)
  assert.equal(desk.activation.blueprint, initial.blueprint)
  assert.equal(desk.activation.selections, initial.selections)
  assert.notEqual(desk.activation.review, initial.review)
  api = await start()
  await assert.rejects(api('decide', { id: job.id, decision: 'approve' }), /activation/i)
  await assert.rejects(api('dispatch', {}), /activation/i)
  await assert.rejects(api('reconcile', {}), /activation/i)
  await assert.rejects(api('status'), /activation/i)
  await assert.rejects(api('actions'), /activation/i)
  await assert.rejects(api('invoke', recent), /activation/i)
  assert.deepEqual(await calls(), before)
  const next = await api('plan', { root, propose: true })
  assert(!JSON.stringify(await api('proposals')).includes(desk.activation.review))
  assert.equal((await api('apply', { review: next.review })).revision, 2)
  assert.equal((await api('actions')).find((x) => x.action === 'recent').effect, 'write')
  await assert.rejects(api('invoke', recent), /write permission/i)
})

test('the activation review in a proposal uses each reader’s own actions and direct write permission', async (t) => {
  const { start, root, peer } = await project(t)
  const operator = await start()
  const reviewer = peer()
  const submitted = await operator('plan', { root, propose: true })
  const own = {
    actions: [
      { key: 'mobile.issues.open', effect: 'write', direct: false },
      { key: 'mobile.issues.recent', effect: 'read', direct: true },
    ],
    truncated: false,
  }
  const other = {
    actions: [
      { key: 'mobile.issues.open', effect: 'write', direct: true },
      { key: 'web/desk.tickets.open', effect: 'write', direct: true },
    ],
    truncated: false,
  }
  assert.deepEqual(submitted.activationReview, own)
  assert.deepEqual((await reviewer('plan', { root })).activationReview, other)
  const [proposal] = await reviewer('proposals')
  assert.equal(proposal.review, submitted.review)
  assert.deepEqual(proposal.activationReview, other)
  assert.deepEqual((await operator('proposals'))[0].activationReview, own)
  await reviewer('apply', { review: submitted.review })
  const writeAction = { ...recent, action: 'open', confirm: 'mobile.issues.open' }
  await assert.rejects(operator('invoke', writeAction), /write permission/i)
  assert.equal((await reviewer('invoke', writeAction)).output, 1)
  assert.equal((await operator('invoke', recent)).output, 1)
  await assert.rejects(reviewer('invoke', recent), /Action denied/)
  const teardown = await operator('plan', { destroy: true, propose: true })
  assert.equal(teardown.activationReview, undefined)
  assert.equal((await reviewer('proposals'))[0].activationReview, undefined)
})

test('the 100-action limit counts only distinct visible operations for each proposal reader', async (t) => {
  const { start, root, peer, replace } = await project(t)
  // Each nested desk supplies two actions via both a leaf and a public alias.
  const nodes = { ...root.nodes }
  for (let i = 0; i < 24; i++) nodes['team' + i] = root.nodes.web
  const draft = await replace(nodes)
  const keys = Object.keys(nodes)
    .flatMap((id) =>
      ['open', 'recent'].flatMap((action) => [id + '/desk.tickets.' + action, id + '.issues.' + action]),
    )
    .sort()
  const first = keys.slice(0, 100)
  // A duplicate and an unknown action cannot trigger the overflow flag.
  const operator = await start([keys[0], 'web.issues.unknown', ...first.reverse()], keys.slice(0, 101))
  const plan = await operator('plan', { root: draft, propose: true })
  const [proposal] = await peer()('proposals')
  assert.equal(proposal.review, plan.review)
  assert.equal(plan.activationReview.truncated, false)
  assert.equal(proposal.activationReview.truncated, true)
  for (const { activationReview } of [plan, proposal])
    assert.deepEqual(
      activationReview.actions.map((a) => a.key),
      keys.slice(0, 100),
    )
})

test('the Hub binds all activation fields and the candidate policy location', async (t) => {
  const { start, file, desk, policy, root } = await project(t)
  const approved = desk.activation
  for (const key of ['installation', 'blueprint', 'selections', 'review']) {
    desk.activation = { ...approved, [key]: '0'.repeat(64) }
    const api = await start()
    await assert.rejects(api('workspace'), /activation/i)
  }
  desk.activation = approved
  desk.policy = file('same-bytes.json')
  await write(desk.policy, policy)
  const api = await start()
  await assert.rejects(api('plan', { root }), /activation/i)
})

test('a later operator withdrawal overrides the original activation without editing its candidate', async (t) => {
  const { start, file, desk, policy, root } = await project(t)
  const api = await start()
  const { review } = await api('plan', { root })
  const baseline = file('revocations.json')
  const { fingerprint } = policy.sources.forge
  const revoked = [policy.providers[provider].origin.release]
  await write(baseline, {
    apiVersion: 'orgkit/revocations-v1',
    publishers: [{ namespace: 'forge', fingerprint, revoked }],
  })
  const previous = process.env.ORGKIT_REVOCATIONS
  try {
    process.env.ORGKIT_REVOCATIONS = baseline
    await assert.rejects(api('apply', { review }), /activation/i)
    await assert.rejects(api('status'), /activation/i)
    assert.deepEqual(await read(desk.policy), policy)
  } finally {
    if (previous === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = previous
  }
})

test('a pinned Hub rejects other drafts and a changed registry before any catalog request', async (t) => {
  const { start, root, desk, policy } = await project(t)
  const api = await start()
  const changed = { ...root, title: 'Unreviewed desk' }
  await assert.rejects(api('plan', { root: changed }), /activation/i)
  const { review, lock } = await api('plan', { root })
  const changedLock = structuredClone(lock)
  const ref = Object.keys(changedLock.selections)[0]
  changedLock.selections[ref].sha256 = 'f'.repeat(64)
  await assert.rejects(api('plan', { root, lock: changedLock }), /activation/i)
  changedLock.selections[ref] = null
  await assert.rejects(api('plan', { root, lock: changedLock }), /activation/i)
  let requests = 0
  const registry = createServer((_, response) => {
    requests++
    response.writeHead(503).end()
  })
  await new Promise((done) => registry.listen(0, '127.0.0.1', done))
  t.after(() => new Promise((done) => registry.close(done)))
  const replaced = structuredClone(policy)
  replaced.sources.forge.location = 'http://127.0.0.1:' + registry.address().port
  await write(desk.policy, replaced)
  for (const [route, body] of [
    ['workspace'],
    ['plan', { root }],
    ['design', { root }],
    ['model', { root }],
    ['prepare', { root }],
    ['apply', { review }],
    ['plan', { destroy: true }],
    ['status'],
  ])
    await assert.rejects(api(route, body), /activation/i)
  await assert.rejects(api('reviewupdate', { root }), /catalog|activation/i)
  assert.equal(requests, 0)
  await write(desk.policy, policy)
  assert.deepEqual(await api('status'), [])
})

test('a pending delivery survives policy drift and restart without calling the adapter until restored', async (t) => {
  const { start, root, desk, policy, calls } = await project(t)
  let api = await start()
  await api('apply', { review: (await api('plan', { root })).review })
  const [job] = await api('deliveries')
  assert.equal(job.status, 'waiting')
  const decision = { id: job.id, decision: 'approve' }
  const before = await calls()
  // Changing read permissions leaves the adapter bytes and connections intact.
  const drift = structuredClone(policy)
  drift.providers[provider].readOnly = []
  await write(desk.policy, drift)
  await assert.rejects(api('decide', decision), /activation/i)
  await assert.rejects(api('status'), /activation/i)
  await assert.rejects(api('plan', { destroy: true }), /activation/i)
  await write(desk.policy, policy)
  await api('decide', decision)
  await write(desk.policy, drift)
  api = await start()
  await assert.rejects(api('dispatch', {}), /activation/i)
  await assert.rejects(api('reconcile', {}), /activation/i)
  await assert.rejects(api('invoke', recent), /activation/i)
  assert.deepEqual(await calls(), before)
  await write(desk.policy, policy)
  assert.deepEqual(await api('dispatch', {}), [{ id: job.id, status: 'done' }])
  await api('reconcile', {})
  assert.deepEqual(await api('dispatch', {}), [])
  assert.equal((await api('invoke', recent)).output, 1)
  const { review } = await api('plan', { destroy: true })
  assert.equal((await api('apply', { review, confirm: 'desk' })).removed.length, 2)
})

test('an activated replacement draft cannot use actions of the previous revision even without workflows', async (t) => {
  const { start, root, calls, replace } = await project(t, true)
  let api = await start()
  await api('apply', { review: (await api('plan', { root })).review })
  assert.equal((await api('invoke', recent)).output, 0)
  const before = await calls()
  // Approve the same releases under a new root. Only a new deployment can
  // switch the active revision, even if the command and script are unchanged.
  const next = await replace()
  api = await start()
  await assert.rejects(api('status'), /activation/i)
  await assert.rejects(api('plan', { destroy: true }), /activation/i)
  await assert.rejects(api('actions'), /activation/i)
  await assert.rejects(api('invoke', recent), /activation/i)
  await assert.rejects(api('reconcile', {}), /activation/i)
  await assert.rejects(api('plan', { revision: 1 }), /activation/i)
  assert.deepEqual(await calls(), before)
  const replacement = await api('plan', { root: next })
  assert.equal((await api('apply', { review: replacement.review })).revision, 2)
  assert.equal((await api('invoke', recent)).output, 0)
})

test('an interrupted first deployment keeps its activation boundary before any revision is recorded', async (t) => {
  const { start, root, desk, calls, replace, file } = await project(t, true)
  const initial = structuredClone(desk)
  let api = await start()
  const { review } = await api('plan', { root })
  // Fail only the revision commit, after both local adapters finished.
  const db = new DatabaseSync(file('control/control.sqlite'))
  try {
    db.exec(
      "CREATE TRIGGER blocked BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT,'interruption'); END",
    )
    await assert.rejects(api('apply', { review }), /HTTP 400/)
    db.exec('DROP TRIGGER blocked')
  } finally {
    db.close()
  }
  const { revisions, recovery } = await api('history')
  assert.deepEqual(revisions, [])
  const request = { recovery: recovery.id }
  const before = await calls()
  await replace()
  api = await start()
  await assert.rejects(api('plan', request), /activation/i)
  await assert.rejects(api('status'), /activation/i)
  await assert.rejects(api('plan', { destroy: true }), /activation/i)
  await assert.rejects(api('actions'), /activation/i)
  assert.deepEqual(await calls(), before)
  Object.assign(desk, initial)
  api = await start()
  const resumed = await api('plan', request)
  assert.equal((await api('apply', { review: resumed.review })).revision, 1)
  assert.equal((await api('invoke', recent)).output, 0)
})
