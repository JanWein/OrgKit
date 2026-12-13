// Run from the unpacked runtime or a checkout with a built Studio.
import assert from 'node:assert/strict'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { client } from '../../core/client.js'
import { ensure, read } from '../../core/io.js'
import { launch } from './demo-services.mjs'

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4381' },
    check: { type: 'boolean' },
    example: { type: 'boolean' },
  },
})
const port = Number(values.port)
ensure(Number.isInteger(port) && port >= 1024 && port <= 65533, 'Choose three consecutive free ports')
ensure(!(values.check && values.example), 'Choose either --example or --check')
await access(new URL('../../dist/index.html', import.meta.url)).catch(() => {
  throw new Error('Use the prebuilt OrgKit runtime or run npm run build in your checkout')
})

async function exercise(url) {
  const planner = client(url, 'it', 'ORGKIT_PLANNER')
  const operator = client(url, 'it', 'ORGKIT_OPERATOR')
  const agent = client(url, 'it', 'ORGKIT_AGENT')
  const { root, sources, packages } = await planner('workspace')
  const offers = await planner('search', { query: 'inventory/version' })
  assert.deepEqual(offers.errors, [])
  assert(offers.total > 0)
  const request = await read(new URL('./requirements.json', import.meta.url))
  const proposal = await planner('recommend', request)
  assert.equal(proposal.valid, 1)
  assert.deepEqual(proposal.solutions[0].root.exports, { gitea: 'n1.gitea', nextcloud: 'n1.nextcloud' })
  const { manifest } = await planner('prepare', { root })
  const model = await planner('model', { root: manifest })
  assert.equal(model.systems.length, 5)
  assert.equal(model.workflows.filter((w) => w.approval).length, 2)
  await assert.rejects(planner('proposals'), /403/)

  // These test decisions are restricted to the generated local project.
  const { review } = await planner('plan', { root: manifest, propose: true })
  const result = await operator('apply', { review, confirm: 'it' })
  const { head, gitea, nextcloud } = result.outputs
  assert.match(head.commit, /^[a-f0-9]{40,64}$/)
  assert.deepEqual(gitea, { version: 'example-git' })
  assert.deepEqual(nextcloud, { version: 'example-cloud' })
  const recent = async (port) =>
    (await agent('invoke', { id: 'engineering', port, action: 'recent', input: {} })).output
  for (const [name, port] of [
    ['review', 'queue'],
    ['notify', 'channel'],
  ]) {
    const waiting = (await operator('deliveries')).filter((item) => item.status === 'waiting')
    assert.equal(waiting.length, 1)
    const [job] = waiting
    assert.equal(job.name, 'engineering/' + name)
    assert.equal(job.input.commit, head.commit)
    assert.deepEqual(await recent(port), [])
    const approval = { id: job.id, decision: 'approve' }
    await assert.rejects(agent('decide', approval), /403/)
    assert.deepEqual(await operator('dispatch', {}), [])
    await operator('decide', approval)
    assert.deepEqual(await operator('dispatch', {}), [{ id: job.id, status: 'done' }])
    await operator('reconcile', {})
  }
  assert.deepEqual(await operator('dispatch', {}), [])
  const tickets = await recent('queue')
  const messages = await recent('channel')
  assert.deepEqual(tickets, [{ ...head, number: 1 }])
  assert.equal(messages.length, 1)
  assert.equal(
    messages[0].text,
    head.project + ' · Review ticket #1 opened for commit ' + head.commit + '.',
  )
  assert.equal((await operator('status')).filter((s) => s.healthy).length, 5)
  const fresh = client(url, 'project', 'ORGKIT_OPERATOR')
  assert.deepEqual(await fresh('proposals'), [])
  assert.deepEqual(await fresh('deliveries'), [])
  const report = {
    sources: sources.length,
    packages: packages.length,
    systems: model.systems.length,
    approvals: 2,
    tickets: tickets.length,
    notices: messages.length,
  }
  if (values.check) {
    const plan = await planner('plan', { destroy: true, propose: true })
    const { removed } = await operator('apply', { review: plan.review, confirm: 'it' })
    assert.equal(removed.length, 5)
    report.removed = removed.length
  }
  return report
}

async function credentials(url, session) {
  const path = resolve(session, 'demo-access.txt')
  const info = [
    'OrgKit Studio · ' + url,
    'Private tokens for this temporary session. Use one role per tab.',
    '',
    'Planner',
    process.env.ORGKIT_PLANNER,
    '',
    'Operator',
    process.env.ORGKIT_OPERATOR,
    '',
    values.example
      ? 'Open it as operator to inspect the sample ticket and message.'
      : 'Open it for the IT blueprint.',
    'Open project in both tabs to run your own local exercise.',
  ]
  await writeFile(path, info.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
  console.log('OrgKit Studio ' + url)
  console.log('Private login file ' + path)
  console.log('Press Ctrl+C to stop the services and discard all temporary data.')
}

const servers = []
const stopped = new Promise((done) => {
  process.once('SIGINT', done)
  process.once('SIGTERM', done)
})
const session = await mkdtemp(resolve(tmpdir(), 'orgkit-it-studio-'))
try {
  const url = await launch(session, port, servers)
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' })
  assert.equal(response.status, 200)
  assert.match(await response.text(), /OrgKit/)
  if (values.check || values.example) console.log(JSON.stringify(await exercise(url)))
  if (!values.check) {
    await credentials(url, session)
    await stopped
  }
} finally {
  for (const server of servers.reverse()) await new Promise((done) => server.close(done))
  await rm(session, { recursive: true, force: true, maxRetries: 5 })
}
