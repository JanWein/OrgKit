import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { read, write, sha } from '../core/io.js'
import { client } from '../core/client.js'
import { keygen, publish } from '../core/registry.js'
import { initStack } from '../core/stack.js'
import { hub } from '../core/hub.js'
import { registry } from '../core/distribution.js'
import { worker } from '../core/worker.js'

const [mode, dir, port] = process.argv.slice(2)
const at = (name) => resolve(dir, name)
if (mode === 'create') {
  await initStack(dir, Number(port))
  const config = await read(at('hub.json'))
  const project = config.projects.sales
  project.dualControl = true
  delete project.deliverySeconds
  delete project.reconcileSeconds
  await write(at('hub.json'), config)
  const { privateKey } = await keygen(at('publisher/keys/calendar'))
  const manifest = await read('examples/external/calendar.json')
  await publish(manifest, at('publisher/registries/calendar'), privateKey)
  const file = resolve('examples/external/caldav.py')
  const pin = sha(await readFile(file))
  const shared = { sha256: pin, packages: [manifest.name], actions: ['north/queue#open'], flows: [] }
  const workerPolicy = await read(at('publisher/policy.json'))
  workerPolicy.sources.calendar = { location: 'registries/calendar', publicKey: 'keys/calendar.pub' }
  workerPolicy.providers[manifest.provider] = {
    ...shared,
    runner: 'python',
    file,
    secrets: { ENDPOINT: 'TEST_CALENDAR' },
    secretFiles: { CREDENTIAL: at('../account.secret') },
  }
  await write(at('publisher/policy.json'), workerPolicy)
  const operator = await read(at('policy.json'))
  operator.sources.calendar = {
    location: 'publisher/registries/calendar',
    publicKey: 'publisher/keys/calendar.pub',
  }
  const { endpoint, tokenEnv } = operator.providers['north/tasks']
  operator.providers[manifest.provider] = { ...shared, runner: 'remote', endpoint, tokenEnv }
  await write(at('policy.json'), operator)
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
    const root = await read('examples/follow-up.json')
    root.nodes.inbox.use = 'calendar/tasks@1.0.0'
    root.workflows.followup.attempts = 1
    const plan = await api('PLANNER')('plan', { root, propose: true })
    await operator('apply', { review: plan.review })
    const [job] = await operator('deliveries')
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
      const plan = await operator('plan', { destroy: true, propose: true })
      // An operator teardown also needs another identity in dual-control mode.
      const cfg = await read(at('hub.json'))
      assert(cfg.projects.sales.dualControl && plan.proposed)
      await operator('reject', { review: plan.review })
    }
  }
  console.log('Calendar workflow ' + mode + ' verified')
} finally {
  for (const s of servers.reverse()) await new Promise((ok) => s.close(ok))
}
