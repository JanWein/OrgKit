import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { adapterFiles } from '../core/adapter-files.js'
import { executeLocal } from '../core/execute.js'
import { digest, sha } from '../core/io.js'
import { scratch } from './support.js'

const history = { port: 'history', contract: 'records/ticket-history@1.0.0' }
const first = { project: 'demo', commit: 'f'.repeat(40) }
const current = { project: 'demo', commit: 'a'.repeat(64) }
const other = { ...current, project: 'other' }
const apply = (head = current) => ({
  op: 'apply',
  operationId: randomUUID(),
  inputs: {},
  dependencies: { head },
})
const restore = (snapshot, head) => ({ ...apply(head), migration: { ...history, snapshot } })
const snapshot = async (call) => (await call({ op: 'snapshot', ...history })).snapshot
const recent = { op: 'invoke', port: 'queue', action: 'recent', input: {} }
const open = (number, input) => ({
  op: 'invoke',
  port: 'queue',
  action: 'open',
  delivery: sha('ticket-' + number),
  input,
})
const receipt = ({ number, project, commit }) => ({ project, commit, number })
function created(ticket) {
  const { project, number, commit } = ticket
  const text = project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
  return { port: 'queue', event: 'created', data: { ...receipt(ticket), text } }
}

function provider(runner, file, name, dir, version = '1.1.0') {
  return (request) =>
    executeLocal(
      { runner, file },
      { apiVersion: 'orgkit/provider-v1', id: 'tickets', package: name, version, ...request },
      dir,
    )
}

async function adapter(t, runner) {
  const folder = await scratch(t)
  const node = runner === 'node'
  const name = node ? 'forge/tickets' : 'partner/tickets'
  const ext = node ? 'mjs' : 'py'
  const files = await adapterFiles(runner, {
    name,
    actions: { queue: ['open', 'recent'], history: [] },
    events: { queue: ['created'], history: [] },
  })
  const handlers = node ? 'examples/ticket-history/handlers.mjs' : 'examples/adapter-author/tickets.py'
  files['handlers.' + ext] = await readFile(handlers)
  for (const [path, bytes] of Object.entries(files)) await writeFile(resolve(folder, path), bytes)
  return (dir) => provider(runner, resolve(folder, 'adapter.' + ext), name, dir)
}

test('a live 1.0 ticket store upgrades in place and transfers receipts from Node to Python and back', async (t) => {
  const original = await scratch(t)
  const legacy = provider(
    'node',
    resolve('examples/projects/provider.mjs'),
    'forge/tickets',
    original,
    '1.0.0',
  )
  const node = await adapter(t, 'node')
  const python = await adapter(t, 'python')
  const tickets = []
  async function create(call, input) {
    const number = tickets.length + 1
    const request = open(number, input)
    const ticket = { number, ...input, delivery: request.delivery, emitted: false }
    assert.deepEqual((await call(request)).output, receipt(ticket))
    tickets.push(ticket)
  }
  async function confirm(call, request) {
    const reply = await call(request)
    assert.deepEqual(reply.events, tickets.filter((ticket) => !ticket.emitted).map(created))
    for (const ticket of tickets) ticket.emitted = true
    return reply
  }

  await legacy(apply(first))
  for (let i = 0; i < 20; i++) await create(legacy, first)
  const last = apply()
  const confirmed = await confirm(legacy, last)
  await create(legacy, current)
  const upgraded = node(original)
  // Replaying the previous operation must not announce the new ticket.
  const replay = await upgraded({ ...last, previousVersion: '1.0.0' })
  assert.deepEqual(replay.events, confirmed.events)
  assert.deepEqual(replay.outputs, { queue: { opened: 20 }, history: { pending: 0 } })
  await confirm(upgraded, apply())
  await create(upgraded, current)
  await create(upgraded, first)
  const outgoing = await snapshot(upgraded)
  assert.deepEqual(outgoing, { observed: [current, first], tickets })

  async function transfer(target, source) {
    const denied = (request) => assert.rejects(target(request), /Provider operation failed/)
    const pending = tickets.filter((ticket) => !ticket.emitted).length
    const request = restore(source)
    await denied(restore(source, other))
    await denied(restore(source, { ...current, commit: 'b'.repeat(40) }))
    await denied(restore({ ...source, observed: [first, current] }))
    const duplicate = structuredClone(source)
    duplicate.tickets[1].delivery = duplicate.tickets[0].delivery
    await denied(restore(duplicate))
    const reply = await target(request)
    assert.deepEqual(reply.outputs, { queue: { opened: tickets.length }, history: { pending } })
    assert.deepEqual(reply.events, [])
    // Retry a lost response in a fresh process. Even JSON field order matters for runtime readback.
    assert.deepEqual(await target(request), reply)
    assert.equal(digest(await snapshot(target)), digest(source))
    const shorter = restore({ observed: source.observed, tickets: source.tickets.slice(0, -1) })
    await denied({ ...request, dependencies: { head: other } })
    await denied({ ...shorter, operationId: request.operationId })
    await denied(shorter)
    assert.deepEqual((await target(open(1, first))).output, receipt(tickets[0]))
    await denied(open(1, current))
    await denied(open(100, other))
    await denied(apply(other))
    assert.deepEqual((await target(recent)).output, tickets.slice(-20).reverse().map(receipt))
    // Missing durableApply must never consume the pending suffix. A retry in
    // another process must still see the same receipts and observed revisions.
    const unsafe = apply({ ...current, commit: 'e'.repeat(40) })
    delete unsafe.operationId
    await denied(unsafe)
    await denied(unsafe)
    assert.deepEqual(await snapshot(target), source)
    const next = apply()
    const result = await confirm(target, next)
    assert.equal(result.outputs.history.pending, 0)
    assert.deepEqual(await target(next), result)
    assert.deepEqual(await target(request), reply)
    assert.deepEqual((await target(apply())).events, [])
  }

  const partner = python(await scratch(t))
  await transfer(partner, outgoing)
  await create(partner, current)
  const returning = await snapshot(partner)
  assert.deepEqual(returning, { observed: [current, first], tickets })
  const fresh = node(await scratch(t))
  await transfer(fresh, returning)
  assert.deepEqual(await snapshot(fresh), { observed: [current, first], tickets })
  assert.deepEqual(await snapshot(partner), returning)
  assert.deepEqual(await snapshot(upgraded), outgoing)
})

test('both adapters reject oversized history without truncation and drain at most 100 events per apply', async (t) => {
  const rows = Array.from({ length: 1025 }, (_, i) => ({
    number: i + 1,
    ...current,
    delivery: sha('ticket-' + (i + 1)),
    emitted: i < 923,
  }))
  const source = { observed: [current], tickets: rows.slice(0, 1024) }
  for (const runner of ['node', 'python']) {
    const make = await adapter(t, runner)
    const target = make(await scratch(t))
    await assert.rejects(target(restore({ ...source, tickets: rows })), /Provider operation failed/)
    const imported = await target(restore(source))
    assert.deepEqual(imported.outputs, { queue: { opened: 1024 }, history: { pending: 101 } })
    assert.equal(digest(await snapshot(target)), digest(source))
    const batch = await target(apply())
    assert.deepEqual(batch.events, rows.slice(923, 1023).map(created))
    assert.equal(batch.outputs.history.pending, 1)
    assert.deepEqual((await target(apply())).events, [created(rows[1023])])
  }
})
