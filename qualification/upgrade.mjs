import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { read, write } from '../core/io.js'
import { backup, restore, inventory } from '../core/artifacts.js'
import { client } from '../core/client.js'

const previous = resolve(process.argv[2])
assert.equal((await read(resolve(previous, 'package.json'))).version, '0.3.0')
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-upgrade-'))
const dir = resolve(temp, 'stack')
const port = '47610'
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMPDIR: process.env.TMPDIR,
}
for (const role of ['PLANNER', 'READER', 'WORKER', 'OPERATOR', 'AGENT'])
  env['ORGKIT_' + role] = randomBytes(32).toString('hex')
process.env.ORGKIT_TRIAL = env.ORGKIT_OPERATOR
const api = client('http://127.0.0.1:' + port, 'sales', 'ORGKIT_TRIAL')
async function session(version, run) {
  const child = spawn(
    process.execPath,
    [resolve(version, 'bin/orgkit.js'), 'team', dir, '--port', port],
    { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true },
  )
  try {
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('Team startup timeout')), 30000)
      child.once('error', (e) => {
        clearTimeout(timer)
        fail(e)
      })
      child.once('exit', () => {
        clearTimeout(timer)
        fail(Error('Team stopped before startup'))
      })
      child.stdout.on('data', (data) => {
        if (data.toString().includes('running at')) {
          clearTimeout(timer)
          ok()
        }
      })
    })
    await run()
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit')
      child.kill()
      await ended
    }
  }
}
try {
  await promisify(execFile)(
    process.execPath,
    [resolve(previous, 'bin/orgkit.js'), 'init-stack', dir, '--port', port],
    { env, windowsHide: true },
  )
  const file = resolve(dir, 'hub.json')
  const config = await read(file)
  delete config.projects.sales.deliverySeconds
  delete config.projects.sales.reconcileSeconds
  await write(file, config)
  const root = await read(resolve(previous, 'examples/follow-up.json'))
  let id, lock, tail
  await session(previous, async () => {
    const plan = await api('plan', { root })
    lock = plan.lock
    await api('apply', { review: plan.review })
    id = (await api('deliveries'))[0].id
    const dbPath = (await inventory(resolve(dir, 'workloads'))).find(([file]) =>
      file.endsWith('/crm.sqlite'),
    )[0]
    const db = new DatabaseSync(resolve(dir, 'workloads', dbPath))
    try {
      db.exec("UPDATE contacts SET name='Legacy entry' WHERE id='c01'")
    } finally {
      db.close()
    }
    await api('reconcile', {})
    tail = (await api('audit')).items.at(-1).hash
  })
  const stores = resolve(dir, 'stores.json')
  const image = resolve(temp, 'old')
  await write(stores, { control: 'control', workloads: 'workloads' })
  const { sha256 } = await backup(stores, image)
  const check = async () => {
    assert.equal((await api('audit')).items.at(-1).hash, tail)
    assert.equal((await api('history')).revisions[0].n, 1)
    assert.deepEqual((await api('workspace')).lock, lock)
    assert.equal((await api('status')).filter((r) => r.healthy).length, 5)
    assert((await api('deliveries')).some((job) => job.status === 'waiting' && job.id === id))
    assert.equal(
      (
        await api('invoke', {
          id: 'sales',
          port: 'contacts',
          action: 'search',
          input: { query: 'legacy' },
        })
      ).output[0].id,
      'c01',
    )
  }
  await session('.', async () => {
    await check()
    await api('reconcile', {})
    await api('decide', { id, decision: 'approve' })
    assert.equal((await api('dispatch', {}))[0].status, 'done')
    assert((await api('plan', { root, lock })).changes.every((c) => c.operation === 'check'))
  })
  const copy = resolve(temp, 'rehearsal')
  await restore(image, copy, sha256)
  for (const [name, folder] of [
    ['hub', 'control'],
    ['worker', 'workloads'],
  ]) {
    const path = resolve(dir, name + '.json')
    await write(path, { ...(await read(path)), storage: resolve(copy, folder) })
  }
  // The old application reads the unmodified checkpoint in isolation. Do not replay external effects.
  await session(previous, check)
  console.log(
    '0.3.0 upgrade and isolated restore verified with a modified record, original lock, audit chain and outstanding delivery.',
  )
} finally {
  delete process.env.ORGKIT_TRIAL
  await rm(temp, { recursive: true, force: true })
}
