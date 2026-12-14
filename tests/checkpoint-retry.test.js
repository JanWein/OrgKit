// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { compose } from '../core/compose.js'
import { sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { scratch } from './support.js'

// Each read has a unique value. A replay can lie about either the event or the
// output without violating the contract. The consumer fails independently.
const adapter = String.raw`
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const request = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(new URL('./calls', import.meta.url), JSON.stringify(request) + '\n')
const mode = readFileSync(new URL('./mode', import.meta.url), 'utf8')
if (request.op !== 'apply') throw Error('Unexpected request')
if (request.id === 'reader') {
  const prior = existsSync('cursor') ? readFileSync('cursor', 'utf8') : null
  if (request.operationId !== prior && request.priorOperationId !== prior) throw Error('Wrong cursor')
  writeFileSync('cursor', request.operationId)
  const value = 'private-output-' + request.operationId
  const data = 'private-event-' + request.operationId
  const outputs = { value: mode === 'output' ? 'changed' : value }
  const events = mode === 'null' ? null : [{ port: 'value', event: 'changed', data: mode === 'event' ? 'changed' : data }]
  console.log(JSON.stringify({ ok: true, outputs, events }))
} else if (mode === 'fail') {
  console.log(JSON.stringify({ ok: false, error: 'Consumer interrupted' }))
} else {
  console.log(JSON.stringify({ ok: true, outputs: { value: request.dependencies.input } }))
}
`

async function setup(t) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const state = file('deploy')
  const location = file('registry')
  const { publicKey, privateKey } = await keygen(file('example'))
  const common = { apiVersion: 'orgkit/v1', title: 'Observation', version: '1.0.0' }
  const contract = 'example/value@1.0.0'
  const schema = { type: 'string' }
  await publish(
    { ...common, name: 'example/value', kind: 'Capability', schema, events: { changed: schema } },
    location,
    privateKey,
  )
  const providers = {}
  await writeFile(file('adapter.mjs'), adapter)
  for (const name of ['example/source', 'example/consumer']) {
    const source = name === 'example/source'
    await publish(
      {
        ...common,
        kind: 'Component',
        name,
        provider: name,
        provides: { value: contract },
        ...(source
          ? {
              inputs: {
                type: 'object',
                properties: { feed: schema },
                required: ['feed'],
                additionalProperties: false,
              },
            }
          : { requires: { input: contract } }),
      },
      location,
      privateKey,
    )
    providers[name] = {
      runner: 'node',
      file: 'adapter.mjs',
      sha256: sha(adapter),
      packages: [name],
      durableApply: [name],
      ...(source ? { checkpointSources: [name] } : {}),
    }
  }
  const reopen = async (feed = 'first', consumer = 'sink') => {
    await write(file('policy.json'), { sources: { example: { location, publicKey } }, providers })
    const catalog = await openCatalog(file('policy.json'))
    const plan = await compose(catalog, {
      ...common,
      kind: 'Blueprint',
      name: 'example/pipeline',
      nodes: {
        reader: { use: 'example/source@1.0.0', inputs: { feed } },
        [consumer]: { use: 'example/consumer@1.0.0', bindings: { input: 'reader.value' } },
      },
      provides: { value: contract },
      exports: { value: consumer + '.value' },
    })
    const engine = runtime(catalog, state, [])
    const preview = () => engine.plan(plan)
    return {
      plan,
      preview,
      deploy: async () => engine.apply(plan, { review: (await preview()).review }),
      reconcile: () => engine.apply(plan, { reconcile: true }),
      events: async () => (await engine.events()).items.map((e) => e.data),
    }
  }
  const mode = (value) => writeFile(file('mode'), value)
  await mode('ok')
  return {
    state,
    reopen,
    mode,
    grant: providers['example/source'],
    calls: async () => (await readFile(file('calls'), 'utf8')).trim().split('\n').map(JSON.parse),
    journal: () => readFile(resolve(state, 'state.json'), 'utf8'),
  }
}

test('checkpoint events wait for the consumer and a restart reuses the full read request', async (t) => {
  const { state, reopen, calls, journal, mode } = await setup(t)
  const initial = await reopen()
  assert.equal(initial.plan.steps[0].checkpointSource, true)
  assert.equal((await initial.preview()).changes[0].checkpoint, 'start')
  await mode('fail')
  await assert.rejects(initial.deploy(), /Consumer interrupted/)
  const [first, failed] = await calls()
  assert.match(first.operationId, /^[a-f0-9-]{36}$/)
  assert.equal(first.priorOperationId, null)
  assert.equal(first.previousVersion, null)
  assert.equal(failed.dependencies.input, 'private-output-' + first.operationId)
  assert(!Object.hasOwn(failed, 'priorOperationId'))
  assert.deepEqual(await initial.events(), [])
  assert.doesNotMatch(await journal(), /private-output-|private-event-/)

  const retry = await reopen()
  assert.equal((await retry.preview()).changes[0].checkpoint, 'retry')
  await mode('ok')
  assert.equal((await retry.deploy()).outputs.value, failed.dependencies.input)
  assert.deepEqual((await calls()).slice(2), [first, failed])
  const event = 'private-event-' + first.operationId
  assert.deepEqual(await retry.events(), [event])
  assert.equal((await retry.preview()).changes[0].checkpoint, 'hold')
  assert.equal((await retry.deploy()).outputs.value, failed.dependencies.input)
  assert.deepEqual((await calls())[4], first)
  assert.deepEqual(await retry.events(), [event])

  await mode('fail')
  await assert.rejects(retry.reconcile(), /Consumer interrupted/)
  const pending = JSON.parse(await journal()).resources.find((r) => r.id === 'reader')
  const [next, interrupted] = (await calls()).slice(6)
  assert.notEqual(next.operationId, first.operationId)
  assert.equal(next.priorOperationId, first.operationId)
  assert.equal(next.previousVersion, '1.0.0')
  assert.deepEqual(await retry.events(), [event])
  const resumed = await reopen()
  assert.equal((await resumed.preview()).changes[0].checkpoint, 'retry')
  await mode('ok')
  assert.equal((await resumed.reconcile()).outputs.value, 'private-output-' + next.operationId)
  assert.deepEqual((await calls()).slice(8), [next, interrupted])
  assert.deepEqual(await resumed.events(), [event, 'private-event-' + next.operationId])
  assert.doesNotMatch(await journal(), /private-output-|private-event-/)

  // Simulate a crash after the consumer and event database committed, but
  // before the file replacement which confirms the pending reader.
  const completed = JSON.parse(await journal())
  const index = completed.resources.findIndex((r) => r.id === 'reader')
  assert.equal(pending.operationId, next.operationId)
  completed.resources[index] = pending
  await write(resolve(state, 'state.json'), completed)
  const replay = await reopen()
  const db = new DatabaseSync(resolve(state, 'events.sqlite'))
  try {
    const corrupt = db.prepare('UPDATE applied_events SET fingerprint=? WHERE operation=?')
    corrupt.run('0'.repeat(64), pending.operationId)
    await assert.rejects(replay.reconcile(), /Checkpoint receipt/)
    assert.equal((await calls()).length, 10)
    corrupt.run(pending.nextReceipt, pending.operationId)
  } finally {
    db.close()
  }
  await replay.reconcile()
  assert.deepEqual((await calls())[10], next)
  assert.equal((await replay.preview()).changes[0].checkpoint, 'hold')
  assert.deepEqual(await replay.events(), [event, 'private-event-' + next.operationId])
})

test('a held observation cannot change its output, event, inputs or checkpoint grant', async (t) => {
  const { reopen, calls, journal, mode, grant } = await setup(t)
  const first = await reopen()
  await first.deploy()
  const [original] = await calls()
  const snapshot = await journal()
  for (const field of ['output', 'event']) {
    await mode(field)
    const replay = await reopen()
    await assert.rejects(replay.deploy(), /checkpoint|observation/i)
    assert.deepEqual((await calls()).at(-1), original)
    assert.equal(await journal(), snapshot)
    assert.deepEqual(await replay.events(), ['private-event-' + original.operationId])
  }
  await mode('ok')
  await assert.rejects((await reopen('other')).preview(), /checkpoint|observation/i)
  delete grant.checkpointSources
  await assert.rejects((await reopen()).preview(), /checkpoint|observation/i)
  assert.equal((await calls()).length, 4)
  assert.equal(await journal(), snapshot)
})

test('an unfinished source stays bound to its consumer and response until the plan finishes', async (t) => {
  const { reopen, calls, mode } = await setup(t)
  await mode('fail')
  const initial = await reopen()
  await assert.rejects(initial.deploy(), /Consumer interrupted/)
  const [reader, sink] = await calls()
  // The source identity stays the same, but the consumer would receive the
  // pending observation under a different resource ID.
  await assert.rejects((await reopen('first', 'replacement')).preview(), /unfinished source checkpoint/i)
  assert.equal((await calls()).length, 2)
  const resumed = await reopen()
  await mode('event')
  await assert.rejects(resumed.deploy(), /observation changed/i)
  assert.deepEqual((await calls()).slice(2), [reader])
  assert.deepEqual(await resumed.events(), [])
  await mode('ok')
  await resumed.deploy()
  assert.deepEqual((await calls()).slice(3), [reader, sink])
  assert.deepEqual(await resumed.events(), ['private-event-' + reader.operationId])
})

test('a malformed source batch is rejected before the consumer receives the observation', async (t) => {
  const { reopen, calls, mode } = await setup(t)
  await mode('null')
  const initial = await reopen()
  await assert.rejects(initial.deploy(), /Expected at most 100 events/)
  assert.deepEqual(
    (await calls()).map((c) => c.id),
    ['reader'],
  )
  assert.deepEqual(await initial.events(), [])
})

test('source receipts detect both directions of a partial restore within one event stream', async (t) => {
  const { state, reopen, calls, journal } = await setup(t)
  const engine = await reopen()
  const first = await engine.deploy()
  const cursor = resolve(first.resources.find((r) => r.id === 'reader').directory, 'cursor')
  const database = resolve(state, 'events.sqlite')
  // There are no open SQLite handles between runtime calls. Keep the actual
  // database bytes so earlier, individually valid receipts are still present.
  const snapshot = async () => ({
    state: await journal(),
    operation: await readFile(cursor, 'utf8'),
    sqlite: await readFile(database),
  })
  const a = await snapshot()
  await engine.reconcile()
  const b = await snapshot()
  assert.notEqual(a.operation, b.operation)
  const expected = [a, b].map((s) => 'private-event-' + s.operation)
  assert.deepEqual(await engine.events(), expected)
  const attempts = await calls()
  async function refuse(controller, events) {
    await writeFile(resolve(state, 'state.json'), controller.state)
    await writeFile(cursor, controller.operation)
    if (events) await writeFile(database, events.sqlite)
    else await unlink(database)
    const restored = await reopen()
    for (const apply of [restored.deploy, restored.reconcile]) {
      await assert.rejects(apply(), /[Cc]heckpoint receipt/)
      assert.equal(await journal(), controller.state)
      assert.equal(await readFile(cursor, 'utf8'), controller.operation)
      assert.deepEqual(await calls(), attempts)
    }
  }
  await refuse(b, null)
  await refuse(b, a)
  await refuse(a, b)

  // Restoring the matching controller and source to B allows the exact hold
  // again. No additional event should be produced.
  await writeFile(resolve(state, 'state.json'), b.state)
  await writeFile(cursor, b.operation)
  const restored = await reopen()
  assert.equal((await restored.deploy()).outputs.value, 'private-output-' + b.operation)
  assert.deepEqual(await restored.events(), expected)
})

test('automatic reconciliation cannot bootstrap a missing reader from the new tip', async (t) => {
  const { state, reopen, calls } = await setup(t)
  const source = await reopen()
  await source.deploy()
  const previous = await calls()
  await unlink(resolve(state, 'state.json'))
  await assert.rejects((await reopen()).reconcile(), /Missing active source checkpoint/)
  assert.deepEqual(await calls(), previous)
})
