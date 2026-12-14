import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { initStack } from '../core/stack.js'
import { read, write } from '../core/io.js'
import { client } from '../core/client.js'
import { scratch } from './support.js'
import { backup, restore } from '../core/artifacts.js'
import { appendFile } from 'node:fs/promises'

test('three independent CLI services deploy and decommission over authenticated HTTP', async (t) => {
  const dir = resolve(await scratch(t), '.orgkit', 'cluster')
  const { variables } = await initStack(dir)
  const secrets = Object.fromEntries(variables.map((v) => [v, randomBytes(32).toString('hex')]))
  const children = []
  async function start(cmd, vars, port = 0) {
    const file = resolve(dir, cmd + '.json')
    await write(file, { ...(await read(file)), port })
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMPDIR: process.env.TMPDIR,
    }
    for (const v of vars) env[v] = secrets[v]
    const child = spawn(process.execPath, [resolve('bin/orgkit.js'), cmd, file], {
      windowsHide: true,
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    children.push(child)
    return new Promise((ok, fail) => {
      const timeout = setTimeout(() => fail(new Error(cmd + ' timed out')), 20000)
      child.once('error', fail)
      child.once('exit', () => {
        clearTimeout(timeout)
        fail(new Error(cmd + ' exited'))
      })
      child.stdout.on('data', (data) => {
        const match = /port (\d+)/.exec(data.toString())
        if (match) {
          clearTimeout(timeout)
          ok('http://127.0.0.1:' + match[1])
        }
      })
    })
  }
  try {
    const registry = await start('registry', ['ORGKIT_READER'])
    const worker = await start('worker', ['ORGKIT_WORKER'])
    const path = resolve(dir, 'policy.json'),
      policy = await read(path)
    for (const [ns, source] of Object.entries(policy.sources)) source.location = registry + '/' + ns
    for (const grant of Object.values(policy.providers)) grant.endpoint = worker + '/v1/execute'
    await write(path, policy)
    const hub = await start('hub', variables)
    process.env.ORGKIT_TRIAL = secrets.ORGKIT_OPERATOR
    const api = client(hub, 'sales', 'ORGKIT_TRIAL')
    const { root } = await api('workspace')
    assert.equal((await api('projects')).canReviewDeliveries, true)
    const { review, protectDeliveries } = await api('plan', { root })
    assert.equal(protectDeliveries, true)
    const deployment = await api('apply', { review })
    assert.equal(
      deployment.resources.every((r) => r.location === 'remote'),
      true,
    )
    assert.equal(deployment.outputs.file.rows, 3)
    assert.equal((await api('events')).items[0].data.rows, 3)
    assert.equal(
      (await api('invoke', { id: 'export', port: 'file', action: 'summary', input: {} })).output.rows,
      3,
    )
    assert.equal((await api('status')).filter((r) => r.healthy).length, 4)
    const config = resolve(dir, 'stores.json')
    const archive = resolve(dir, 'archive')
    for (const store of ['control', 'workloads']) {
      await write(config, { [store]: store })
      await assert.rejects(backup(config, archive), /Storage in use/)
    }
    for (const child of children.slice(1).reverse()) {
      const ended = once(child, 'exit')
      child.kill()
      await ended
    }
    await write(config, { control: 'control', workloads: 'workloads' })
    const destination = resolve(dir, 'recovered')
    const { sha256 } = await backup(config, archive)
    await assert.rejects(restore(archive, destination, 'wrong'), /trusted backup/)
    await restore(archive, destination, sha256)
    await assert.rejects(restore(archive, destination, sha256), { code: 'EEXIST' })
    await appendFile(resolve(archive, 'control/control.sqlite'), 'changed')
    await assert.rejects(restore(archive, resolve(dir, 'untrusted'), sha256), /Backup data changed/)
    for (const [cmd, storage] of [
      ['worker', 'workloads'],
      ['hub', 'control'],
    ]) {
      const path = resolve(dir, cmd + '.json')
      await write(path, { ...(await read(path)), storage: resolve(destination, storage) })
    }
    await start('worker', ['ORGKIT_WORKER'], Number(new URL(worker).port))
    const restored = client(await start('hub', variables), 'sales', 'ORGKIT_TRIAL')
    assert.equal((await restored('history')).revisions[0].n, 1)
    assert.equal((await restored('events')).items[0].data.rows, 3)
    assert.equal((await restored('status')).filter((r) => r.healthy).length, 4)
    assert.equal(
      (
        await restored('invoke', {
          id: 'sales',
          port: 'contacts',
          action: 'search',
          input: { query: 'Emilia' },
        })
      ).output[0].id,
      'c01',
    )
    const destroy = await restored('plan', { destroy: true })
    assert.equal(
      (await restored('apply', { review: destroy.review, confirm: 'sales' })).removed.length,
      4,
    )
  } finally {
    delete process.env.ORGKIT_TRIAL
    for (const child of children.reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      const ended = once(child, 'exit')
      child.kill()
      await ended
    }
  }
})
