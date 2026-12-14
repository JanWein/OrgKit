import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { executeLocal } from '../core/execute.js'
import { scratch } from './support.js'

const billing = { context: 'verify: billing', creator: 'billing-ci' }
const stock = { context: 'verify: stock', creator: 'stock-ci' }
const rules = { 'billing/check': billing, 'stock/check': stock }
// A shared project name and commit must never decide which CI is trusted.
const head = { project: 'stock', commit: 'a'.repeat(40) }
const success = ({ context, creator }) => ({ context, creator: { login: creator }, status: 'success' })
const passed = [{ port: 'result', event: 'passed', data: head }]

async function fixture(t) {
  const dir = await scratch(t)
  const file = resolve(dir, 'provider.mjs')
  await copyFile(new URL('../examples/projects/status/provider.mjs', import.meta.url), file)
  await writeFile(resolve(dir, 'ci.secret'), 'synthetic', { mode: 0o600 })
  const configure = (value) =>
    writeFile(resolve(dir, 'rule.json'), typeof value === 'string' ? value : JSON.stringify(value))
  await configure({ rules })
  const endpoint = { hits: 0, statuses: [success(billing), success(stock)] }
  const server = createServer((req, res) => {
    endpoint.hits++
    res.end(
      JSON.stringify({
        sha: head.commit,
        repository: { full_name: 'demo/shared' },
        total_count: endpoint.statuses.length,
        statuses: endpoint.statuses,
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((done) => server.close(done)))
  const grant = {
    runner: 'node',
    file,
    destination: 'http://127.0.0.1:' + server.address().port + '/api/v1/repos/demo/shared/',
    secretFiles: { TOKEN: resolve(dir, 'ci.secret') },
  }
  // Use one state directory per resource, as in the worker.
  async function resource(name) {
    const cwd = resolve(dir, name)
    await mkdir(cwd)
    return (id, operationId = randomUUID()) =>
      executeLocal(
        grant,
        {
          apiVersion: 'orgkit/provider-v1',
          package: 'forge/gitea-status',
          version: '1.0.0',
          op: 'apply',
          operationId,
          id,
          dependencies: { head },
          inputs: { id: 'stock/check', ...stock },
        },
        cwd,
      )
  }
  return { configure, endpoint, resource }
}

test('only the exact resource ID selects the CI rule, including when both contexts pass', async (t) => {
  const { endpoint, resource } = await fixture(t)
  const first = await resource('billing')
  const second = await resource('stock')
  endpoint.statuses = [success({ ...billing, creator: stock.creator }), success(stock)]
  const rejected = await first('billing/check')
  assert.deepEqual(rejected.outputs.result, { ...head, ...billing, state: 'unverified' })
  assert.deepEqual(rejected.events, [])
  const accepted = await second('stock/check')
  assert.deepEqual(accepted.outputs.result, { ...head, ...stock, state: 'success' })
  assert.deepEqual(accepted.events, passed)
  endpoint.statuses = [success(stock)]
  assert.equal((await first('billing/check')).summary, 'missing')
  endpoint.statuses.push(success(billing))
  const verified = await first('billing/check')
  assert.deepEqual(verified.outputs.result, { ...head, ...billing, state: 'success' })
  assert.deepEqual(verified.events, passed)
  assert.deepEqual((await second('stock/check')).events, [])
})

test('missing, malformed and ambiguous rules fail before contacting the service', async (t) => {
  const { configure, endpoint, resource } = await fixture(t)
  const poll = await resource('checks')
  for (const id of [
    undefined,
    'check',
    'other/check',
    'prefix/billing/check',
    ['billing/check'],
    'constructor',
  ]) {
    await assert.rejects(poll(id), /commit monitor configuration/)
  }
  for (const invalid of [
    { ...billing, rules: { 'stock/check': stock } },
    { ...billing, rules: null },
    { rules: [] },
    { rules: { ...rules, 'other//check': stock } },
    { rules: { ...rules, '../check': stock } },
    { rules: { ...rules, 'other/check': { ...stock, creator: '' } } },
    { rules: { ...rules, 'billing/check': { ...billing, context: ' ' } } },
    { rules: { ...rules, 'billing/check': { ...billing, fallback: true } } },
    '{"rules":{"billing/check":null,"billing\\u002fcheck":' + JSON.stringify(billing) + '}}',
  ]) {
    await configure(invalid)
    await assert.rejects(poll('billing/check'), /commit monitor configuration/)
  }
  assert.equal(endpoint.hits, 0)
})

test('a historic ID keeps the latest receipt and success history when moving to a rule map', async (t) => {
  const { configure, endpoint, resource } = await fixture(t)
  const poll = await resource('historic')
  await configure(billing)
  const operation = randomUUID()
  const first = await poll('check', operation)
  assert.deepEqual(first.events, passed)
  await configure({ rules: { check: billing, ...rules } })
  endpoint.statuses = []
  assert.deepEqual(await poll('check', operation), first)
  assert.equal(endpoint.hits, 1)
  endpoint.statuses = [success(billing)]
  assert.deepEqual((await poll('check')).events, [])
  assert.equal(endpoint.hits, 2)
})
