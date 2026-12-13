import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { read, write } from '../core/io.js'
import { client } from '../core/client.js'
import { calendarStack } from '../examples/external/calendar-stack.mjs'
import { hub } from '../core/hub.js'
import { registry } from '../core/distribution.js'
import { worker } from '../core/worker.js'

const [mode, dir, port] = process.argv.slice(2)
const at = (name) => resolve(dir, name)
if (mode === 'create') {
  await calendarStack(dir, process.env.TEST_CALENDAR, at('../account.secret'), Number(port))
}
for (const v of ['OPERATOR', 'PLANNER', 'READER', 'WORKER', 'AGENT'])
  process.env['ORGKIT_' + v] = randomBytes(32).toString('hex')
const servers = []
try {
  for (const [name, start] of [
    ['registry', registry],
    ['worker', worker],
    ['hub', hub],
  ])
    servers.push(await start(at(name + '.json')))
  const api = (role) => client('http://127.0.0.1:' + port, 'sales', 'ORGKIT_' + role)
  const operator = api('OPERATOR')
  if (mode === 'create') {
    const { root } = await operator('workspace')
    const plan = await api('PLANNER')('plan', { root, propose: true })
    await operator('apply', { review: plan.review })
    const [job] = await operator('deliveries')
    assert.equal(job.destination, process.env.TEST_CALENDAR)
    assert.equal(job.status, 'waiting')
    await assert.rejects(api('AGENT')('decide', { id: job.id, decision: 'approve' }), /403/)
    await operator('decide', { id: job.id, decision: 'approve' })
    assert.equal((await operator('dispatch', {}))[0].status, 'failed')
    await write(at('job.json'), { id: job.id })
  } else {
    const { id } = await read(at('job.json'))
    const status = await operator('status')
    assert.equal(status.find((r) => r.id === 'inbox').healthy, mode !== 'revoked')
    await operator('decide', { id, decision: 'retry' })
    const [delivery] = await operator('dispatch', {})
    assert.equal(delivery.status, mode === 'revoked' ? 'failed' : 'done')
    if (mode === 'recover') {
      await operator('reconcile', {})
      assert.deepEqual(await operator('dispatch', {}), [])
      const jobs = await operator('deliveries')
      assert.equal(jobs.length, 1)
      assert.equal(jobs[0].attempts, 3)
      const plan = await api('PLANNER')('plan', { destroy: true, propose: true })
      const result = await operator('apply', { review: plan.review, confirm: 'sales' })
      assert.equal(result.removed.length, 5)
      assert.deepEqual(await operator('status'), [])
    }
  }
  console.log('Calendar workflow ' + mode + ' verified')
} finally {
  for (const s of servers.reverse()) await new Promise((ok) => s.close(ok))
}
