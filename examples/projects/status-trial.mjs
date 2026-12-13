// Run only from qualification/projects.py in a trusted, disposable test directory.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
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

try {
  await trial()
} catch (error) {
  // Avoid printing adapter responses, access tokens or full commit IDs on failed assertions.
  const line = error.stack?.match(/status-trial\.mjs:(\d+):/)?.[1]
  console.error('Gitea status trial failed' + (line ? ' at line ' + line : ''))
  process.exitCode = 1
}
