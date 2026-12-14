import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { projects } from '../examples/projects/setup.mjs'
import { launchOffice } from '../tests/office-stack.js'
import { read } from '../core/io.js'

const base = process.argv[2]
const settings = resolve(base, 'config.json')
const connections = await read(settings)
const { api, apply, close } = await launchOffice(resolve(base, 'stack'), settings, projects)
try {
  assert.equal(connections.layout, 'engineering')
  const owner = api('operator', 'engineering')
  const { root } = await owner('workspace')
  assert.equal(root.nodes.desk.use, 'forge/desk-gitea-issues-matrix@1.0.0')
  const result = await apply('engineering', root)
  assert.equal(result.resources.length, 3)
  for (const [name, target] of [
    ['review', 'gitea'],
    ['notify', 'matrix'],
  ]) {
    const pending = (await owner('deliveries')).filter((j) => j.status === 'waiting')
    assert.equal(pending.length, 1)
    const [job] = pending
    assert.equal(job.name, name)
    assert.equal(job.target, name === 'review' ? 'desk.queue.open' : 'desk.channel.post')
    assert.equal(job.destination, connections[target].url)
    assert.equal(job.input.commit, result.outputs.head.commit)
    assert.deepEqual(await owner('dispatch', {}), [])
    await owner('decide', { id: job.id, decision: 'approve' })
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
    await owner('reconcile', {})
  }
  assert.equal((await owner('deliveries')).length, 2)
  assert.deepEqual(await owner('dispatch', {}), [])
  assert((await owner('status')).every((r) => r.healthy))
  assert.equal((await apply('engineering')).removed.length, 3)
} finally {
  await close()
}
