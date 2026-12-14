// Run only from qualification/projects.py in a trusted, disposable test directory.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'
import { read, write } from '../../core/io.js'
import { launchOffice } from '../../tests/office-stack.js'
import { projects } from './setup.mjs'

async function trial() {
  const dir = resolve(process.argv[2])
  const settings = resolve(dir, 'checks.json')
  const config = await read(settings)
  assert.deepEqual(Object.keys(config).sort(), ['commitStatus', 'gitea'])
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/repos\/orgkitlab\/checks\/$/.test(config.gitea.url))
  assert.equal(config.gitea.credentialFile, 'gitea.secret')
  assert.deepEqual(config.commitStatus, {
    context: 'orgkit/verify',
    creator: 'orgkitlab',
    credentialFile: 'ci.secret',
  })

  const { api, apply, close } = await launchOffice(resolve(dir, 'checks-stack'), settings, projects)
  try {
    const owner = api('operator', 'project')
    const agent = api('agent', 'project')
    const { root } = await owner('workspace')
    assert.equal(root.workflows.review.on, 'check.result.passed')
    const { resources, outputs } = await apply('project', root)
    assert.equal(resources.length, 4)
    const status = (state) => ({
      ...outputs.head,
      context: 'orgkit/verify',
      creator: 'orgkitlab',
      state,
    })
    const readAction = async (id, port, action) =>
      (await agent('invoke', { id, port, action, input: {} })).output
    assert.deepEqual(outputs.result, status('pending'))
    assert.deepEqual(await owner('deliveries'), [])

    // Keep the external check pending past the 15-second lifetime of an adapter.
    await delay(16000)
    await owner('reconcile', {})
    assert.deepEqual(await readAction('check', 'result', 'current'), status('pending'))
    assert.deepEqual(await owner('deliveries'), [])
    assert.deepEqual(await owner('dispatch', {}), [])
    await write(resolve(dir, 'observed.json'), outputs.head.commit)
    assert.equal(await text(process.stdin), 'success')

    await owner('reconcile', {})
    assert.deepEqual(await readAction('check', 'result', 'current'), status('success'))
    await owner('reconcile', {})
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 1)
    const [job] = jobs
    assert.equal(job.name, 'review')
    assert.equal(job.status, 'waiting')
    assert.equal(job.target, 'tracker.queue.open')
    assert.deepEqual(job.input, outputs.head)
    assert.deepEqual(await owner('dispatch', {}), [])
    assert.deepEqual(await readAction('tracker', 'queue', 'recent'), [])
    await owner('decide', { id: job.id, decision: 'approve' })
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
    await owner('reconcile', {})
    const tickets = await readAction('tracker', 'queue', 'recent')
    assert.equal(tickets.length, 1)
    assert.equal(tickets[0].commit, outputs.head.commit)
    const deliveries = await owner('deliveries')
    assert.equal(deliveries.length, 2)
    const notice = deliveries.find((j) => j.name === 'notify')
    assert.equal(notice.status, 'waiting')
    assert.equal(notice.input.number, tickets[0].number)
    await owner('decide', { id: notice.id, decision: 'reject' })
    assert.deepEqual(await owner('dispatch', {}), [])
    assert.deepEqual(await readAction('team', 'channel', 'recent'), [])
    assert.equal((await apply('project')).removed.length, 4)
  } finally {
    await close()
  }
}

async function dispatchTrial() {
  const dir = resolve(process.argv[2])
  const settings = resolve(dir, 'dispatch.json')
  const config = await read(settings)
  assert.match(config.gitea.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/repos\/orgkitlab\/dispatch\/$/)
  assert.match(
    config.matrix.url,
    /^http:\/\/127\.0\.0\.1:\d+\/_matrix\/client\/v3\/rooms\/%21[\w.-]+(?:%3Alocalhost)?\/$/,
  )
  assert.deepEqual(config, {
    layout: 'engineering',
    gitea: { url: config.gitea.url, credentialFile: 'gitea.secret' },
    matrix: { url: config.matrix.url, credentialFile: 'matrix.secret' },
    commitStatus: { context: 'orgkit/verify', creator: 'orgkitlab', credentialFile: 'ci.secret' },
  })

  const { api, apply, close } = await launchOffice(resolve(dir, 'dispatch-stack'), settings, projects)
  const controller = createInterface({ input: process.stdin, terminal: false })
  const signals = controller[Symbol.asyncIterator]()
  const checkpoint = async (name, data, reply) => {
    await write(resolve(dir, name + '.json'), data)
    assert.deepEqual(await signals.next(), { value: reply, done: false })
  }
  try {
    const owner = api('operator', 'engineering')
    const agent = api('agent', 'engineering')
    const recent = async (port) =>
      (await agent('invoke', { id: 'desk', port, action: 'recent', input: {} })).output
    const { root } = await owner('workspace')
    assert.equal(root.workflows.review.on, 'check.result.passed')
    const { outputs } = await apply('engineering', root)
    const { project, commit } = outputs.head
    assert.equal(outputs.result.state, 'success')
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 1)
    const [job] = jobs
    assert.equal(job.target, 'desk.queue.open')
    assert.equal(job.status, 'waiting')
    assert.deepEqual(job.input, outputs.head)
    assert.equal(job.destination, config.gitea.url)
    await owner('decide', { id: job.id, decision: 'approve' })
    const approval = { commit, id: job.id }
    await checkpoint('dispatch-approved', approval, 'regressed')

    // Deliberately skip reconciliation. The worker must discover the new failure.
    const cached = await agent('invoke', { id: 'check', port: 'result', action: 'current', input: {} })
    assert.deepEqual(cached.output, outputs.result)
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'failed' }])
    const failed = await owner('deliveries')
    assert.equal(failed.length, 1)
    assert.equal(failed[0].id, job.id)
    assert.equal(failed[0].attempts, 1)
    assert.equal(failed[0].status, 'failed')
    assert.deepEqual(await recent('queue'), [])
    assert.deepEqual(await recent('channel'), [])
    await checkpoint('dispatch-blocked', approval, 'restored')

    assert.deepEqual(await owner('dispatch', {}), [])
    const retry = { id: job.id, decision: 'retry' }
    await assert.rejects(agent('decide', retry), /403/)
    await owner('decide', retry)
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
    await owner('reconcile', {})
    const deliveries = await owner('deliveries')
    assert.equal(deliveries.length, 2)
    assert.equal(deliveries.find((j) => j.id === job.id).attempts, 2)
    const notice = deliveries.find((j) => j.name === 'notify')
    assert.equal(notice.target, 'desk.channel.post')
    assert.equal(notice.status, 'waiting')
    assert.equal(notice.destination, config.matrix.url)
    const { number } = notice.input
    const message = project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
    assert.deepEqual(notice.input, { ...outputs.head, number, text: message })
    assert.deepEqual(await recent('queue'), [{ ...outputs.head, number }])
    assert.deepEqual(await recent('channel'), [])
    assert.deepEqual(await owner('dispatch', {}), [])
    await checkpoint('dispatch-ticket', { ...approval, number }, 'notify')

    await owner('decide', { id: notice.id, decision: 'approve' })
    assert.deepEqual(await owner('dispatch', {}), [{ id: notice.id, status: 'done' }])
    await owner('reconcile', {})
    assert.equal((await owner('deliveries')).length, 2)
    assert.deepEqual(await owner('dispatch', {}), [])
    const messages = await recent('channel')
    assert.equal(messages.length, 1)
    assert.equal(messages[0].text, message)
    assert.equal((await apply('engineering')).removed.length, 4)
    await write(resolve(dir, 'dispatch-event.json'), messages[0].reference)
  } finally {
    controller.close()
    await close()
  }
}

try {
  if (process.argv[3] === '--dispatch') await dispatchTrial()
  else await trial()
} catch (error) {
  // Avoid printing adapter responses, access tokens or full commit IDs on failed assertions.
  const line = error.stack?.match(/status-trial\.mjs:(\d+):/)?.[1]
  console.error('Gitea status trial failed' + (line ? ' at line ' + line : ''))
  process.exitCode = 1
}
