import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { launchOffice } from '../tests/office-stack.js'

const folder = process.argv[2]
const config = resolve(folder, 'config.json')
const sources = await read(config)
const { api, apply, close } = await launchOffice(resolve(folder, 'stack'), config)
try {
  const owner = api('operator')
  const { root } = await owner('workspace')
  const { outputs } = await apply('company', root)
  assert.deepEqual(outputs.overview, { customers: 1, leads: 1, accounts: 3, privileged: 2, review: 1 })
  assert((await owner('status')).every((r) => r.healthy))
  const result = await owner('invoke', {
    id: 'crm',
    port: 'contacts',
    action: 'search',
    input: { query: 'ada' },
  })
  assert.equal(result.output.length, 1)
  assert.equal(result.output[0].region, 'Americas')
  const jobs = await owner('deliveries')
  assert.equal(jobs.length, 3)
  assert.deepEqual(await owner('dispatch', {}), [])
  const completed = {}
  for (const job of jobs) {
    assert.equal(job.status, 'waiting')
    assert.equal(job.destination, job.name === 'followup' ? sources.caldav.url : sources.webdav?.url)
    if (job.name === 'followup') assert.equal(job.input.rows, 1)
    await owner('decide', { id: job.id, decision: 'approve' })
    completed[job.name] = job.id
  }
  const done = await owner('dispatch', {})
  assert.equal(done.length, 3)
  assert.deepEqual(
    done.map((j) => j.status),
    ['done', 'done', 'done'],
  )
  await owner('reconcile', {})
  assert.equal((await owner('deliveries')).length, 3)
  assert.deepEqual(await owner('dispatch', {}), [])
  await apply('company')
  await write(resolve(folder, 'completed.json'), completed)
} finally {
  await close()
}
