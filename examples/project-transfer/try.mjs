// SPDX-License-Identifier: MIT
// A recipient uses only Node built-ins, the CLI and the Hub HTTP API.
// Use a trusted runtime. The sample hash and public keys travel together for this exercise.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { installReviewed, read, save, testedCommit, withHub } from './operator.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { port: { type: 'string' }, check: { type: 'boolean' } },
})
assert(positionals.length <= 1, 'Use try.mjs [runtime] [--check] [--port 4410]')
const port = Number(values.port ?? (values.check ? 0 : 4410))
assert(Number.isInteger(port) && port >= 0 && port <= 65535)
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('../..', import.meta.url)))
const sample = (name) => fileURLToPath(new URL('sample/' + name, import.meta.url))
const cli = resolve(runtime, 'bin/orgkit.js')
if (!values.check) await access(resolve(runtime, 'dist/index.html'))
const base = await mkdtemp(resolve(tmpdir(), 'orgkit-transfer-'))
const file = (name) => resolve(base, name)
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  GIT_CONFIG_NOSYSTEM: '1',
  TMPDIR: base,
  TEMP: base,
  TMP: base,
}
const options = { cwd: base, env, windowsHide: true, encoding: 'utf8', timeout: 60000 }
const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], options))

async function receive() {
  const sha = (await readFile(sample('SHA256.txt'), 'utf8')).trim()
  const trust = ['--policy', sample('trust.json'), '--sha256', sha]
  const args = ['unpack-blueprint', sample('review.json'), 'out', ...trust]
  const preview = run(...args)
  assert.equal(preview.root, 'lab/review@1.0.0')
  assert.equal(preview.providerGrantsAdded, 0)
  const { output } = run(...args, '--review', preview.review)
  return installReviewed({ ...context, receive: run, adapters: preview.adapters }, output)
}

async function configure(policy) {
  const root = await read(sample('company.json'))
  assert.deepEqual(root.nodes, { technik: { use: 'lab/review@1.0.0' } })
  const manual = { ...root, name: 'workspace/werkstatt', title: 'Eigene Ticketfreigabe' }
  await save(file('manual.json'), manual)
  const common = {
    policy,
    dualControl: true,
    trustedLocal: true,
    routes: {
      'technik/check.result.passed->technik/desk.queue.open': 'review',
      'technik/desk.queue.created->technik/desk.channel.post': 'review',
    },
  }
  function account(tokenEnv, permissions, actions = []) {
    const access = { permissions: ['catalog', 'plan', 'history', ...permissions], actions }
    if (values.check) access.permissions.push('destroy')
    return { tokenEnv, projects: { beispiel: access, werkstatt: access } }
  }
  const reads = ['head.current', 'result.current', 'queue.recent', 'channel.recent']
  const actions = [
    ...reads.map((op) => 'technik.' + op),
    'technik/desk.queue.open',
    'technik/desk.channel.post',
  ]
  const permissions = ['deploy', 'status', 'deliveries', 'reconcile', 'audit', 'events']
  await save(file('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port,
    storage: 'control',
    projects: {
      beispiel: { ...common, root: sample('company.json') },
      werkstatt: { ...common, root: 'manual.json' },
    },
    identities: {
      planner: account('PLANNER', []),
      operator: account('OPERATOR', permissions, actions),
    },
  })
}

async function exercise({ api, planner }, project, commit) {
  const call = api(project)
  const action = async (port, action = 'recent') =>
    (await call('invoke', { id: 'technik', port, action, input: {} })).output
  const { root, packages } = await call('workspace', {}, planner)
  // The receiving organization explicitly adopts the signed blueprint's domain model.
  const item = packages.find(({ manifest }) => manifest.name === 'lab/review')
  root.metadata['orgkit.domains'] = item.manifest.metadata['orgkit.domains']
  const model = await call('model', { root }, planner)
  assert.equal(model.systems.length, 4)
  assert.equal(model.workflows.filter((w) => w.approval).length, 2)
  assert(JSON.stringify(model).includes('urn:example:roles:quality-lead'))
  const { review } = await call('plan', { root, propose: true }, planner)
  const { resources } = await call('apply', { review })
  assert.equal(resources.length, 4)
  const result = await action('result', 'current')
  assert.equal(result.commit, commit)
  assert.equal(result.state, 'success')
  const manual = project === 'werkstatt'
  const waiting = async () => (await call('deliverypage', { status: 'waiting' })).items
  for (const [rule, port] of Object.entries({ review: 'queue', notify: 'channel' })) {
    const jobs = await waiting()
    assert.equal(jobs.length, 1)
    const [{ id, name, input }] = jobs
    assert.equal(name, 'technik/' + rule)
    assert.equal(input.commit, commit)
    assert.deepEqual(await action(port), [])
    const decision = { id, decision: 'approve' }
    await call('decide', decision, planner, 403)
    assert.deepEqual(await call('dispatch'), [])
    if (manual) break
    await call('decide', decision)
    assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
    await call('reconcile')
  }
  const tickets = await action('queue')
  const messages = await action('channel')
  assert.equal(tickets.length, manual ? 0 : 1)
  assert.equal(messages.length, tickets.length)
  if (!manual) {
    assert.equal(tickets[0].commit, commit)
    assert(messages[0].text.includes(commit))
  }
  const pending = (await waiting()).length
  assert.equal(pending, manual ? 1 : 0)
  if (values.check) {
    const plan = await call('plan', { destroy: true, propose: true }, planner)
    const { removed } = await call('apply', { review: plan.review, confirm: project })
    assert.equal(removed.length, 4)
  }
  return { tickets: tickets.length, notices: messages.length, waiting: pending }
}

const context = { runtime, recipient: base, env }
const stop = new Promise((done) => {
  process.once('SIGINT', done)
  process.once('SIGTERM', done)
})
try {
  const policy = await receive()
  const commit = await testedCommit(context)
  await configure(policy)
  await withHub(context, 'hub.json', async (session) => {
    const { url, operator, planner, exited } = session
    const example = await exercise(session, 'beispiel', commit)
    const manual = await exercise(session, 'werkstatt', commit)
    console.log(JSON.stringify({ components: 4, check: 'success', example, manual }))
    if (!values.check) {
      const card = file('Zugang.txt')
      await save(
        card,
        [url, 'Operator', operator, '', 'Planner', planner, '', 'Geprüfter Git-Commit', commit].join(
          '\n',
        ),
      )
      console.log(url + '\n' + card + '\nCtrl+C to discard this local demo.')
      await Promise.race([stop, exited])
    }
  })
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
