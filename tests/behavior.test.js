import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fixture } from './support.js'
import { compose } from '../core/compose.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { exercise, endorse, evidence } from '../core/behavior.js'
import { read, sha, write } from '../core/io.js'

async function setup(t, change = () => {}) {
  const { base, catalog, policy } = await fixture(t)
  const table = catalog.packages.get('relay/table@1.1.0').manifest
  table.actions.summary.effect = 'read'
  const expected = { file: 'contacts.csv', rows: 1 }
  const vector = {
    id: 'one-contact',
    inputs: {},
    expected,
    reads: [{ action: 'summary', input: {}, expected }],
    events: [{ event: 'exported', data: expected }],
  }
  table.metadata = { 'orgkit.behavior': { apiVersion: 'orgkit/behavior-v1', cases: [vector] } }
  change(vector, table)
  const config = catalog.policy
  const store = resolve(base, 'isolated')
  config.sources.relay.location = 'isolated'
  await write(policy, config)
  for (const manifest of [table, catalog.packages.get('relay/export@2.0.0').manifest])
    await publish(manifest, store, resolve(base, 'keys/relay.key'))
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'test/export',
    kind: 'Blueprint',
    title: 'Exercise the export',
    version: '1.0.0',
    nodes: {
      source: { use: 'atlas/contact-list@1.0.0' },
      export: { use: 'relay/export@2.0.0', bindings: { source: 'source.contacts' } },
    },
    provides: { file: 'relay/table@1.1.0' },
    exports: { file: 'export.file' },
  }
  const options = { policy, root, port: 'file', directory: resolve(base, 'observations') }
  return { options, base, config }
}
test('portable suite compares the actual port, emitted event, repeat and read operation, then verifies signed evidence offline', async (t) => {
  const { base, options, config } = await setup(t)
  const key = await keygen(resolve(base, 'assessor'))
  const file = resolve(base, 'harness.json')
  await write(file, options.root)
  const run = async (...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
          cwd: base,
          windowsHide: true,
        })
      ).stdout,
    )
  const report = await run(
    'exercise',
    file,
    'file',
    '--state',
    options.directory,
    '--policy',
    options.policy,
  )
  assert.equal(report.predicate.cases[0].events, 1)
  assert.equal(report.predicate.cases[0].reads, 1)
  assert.equal(report.subject.length, 4)
  assert.ok(!JSON.stringify(report).includes(base))
  await write(resolve(base, 'report.json'), report)
  const envelope = await run('endorse', 'report.json', '--key', key.privateKey)
  await write(resolve(base, 'proof.json'), envelope)
  const outcome = await run(
    'evidence',
    'proof.json',
    file,
    'file',
    '--public-key',
    key.publicKey,
    '--policy',
    options.policy,
  )
  assert.equal(outcome.verified, true)
  await assert.rejects(exercise(options), /EEXIST/)
  await assert.rejects(
    evidence({ ...envelope, payload: envelope.payload + 'a' }, key.publicKey, options),
  )
  await assert.rejects(evidence(envelope, resolve(base, 'keys/atlas.pub'), options))
  await assert.rejects(
    evidence(envelope, key.publicKey, { ...options, fixtures: { project: 'another' } }),
    /does not match/,
  )
  await assert.rejects(
    evidence(envelope, key.publicKey, { ...options, root: { ...options.root, title: 'Edited' } }),
    /does not match/,
  )
  const expired = structuredClone(report)
  expired.predicate.completed = '2000-01-01T00:00:00.000Z'
  await assert.rejects(
    evidence(await endorse(expired, key.privateKey), key.publicKey, options),
    /expired/,
  )
  const provider = config.providers['relay/workflows']
  const code = resolve(base, provider.file)
  await appendFile(code, '\n')
  await assert.rejects(evidence(envelope, key.publicKey, options), /Provider digest mismatch/)
  provider.sha256 = sha(await readFile(code))
  await write(options.policy, config)
  await assert.rejects(evidence(envelope, key.publicKey, options), /does not match/)
})
test('suite rejects structurally valid but wrong port values, reads and event sequences', async (t) => {
  for (const [alter, expected] of [
    [
      (v) => {
        v.expected = { ...v.expected, rows: 42 }
      },
      /Port output differs/,
    ],
    [
      (v) => {
        v.reads[0].expected = { ...v.expected, rows: 0 }
      },
      /Unexpected result/,
    ],
    [
      (v) => {
        v.events = []
      },
      /Extra event/,
    ],
    [
      (v) => {
        v.events[0].data = { ...v.expected, rows: 90 }
      },
      /Event sequence differs/,
    ],
  ]) {
    const { options } = await setup(t, alter)
    await compose(await openCatalog(options.policy), options.root)
    await assert.rejects(exercise(options), expected)
    const state = await read(resolve(options.directory, 'case-0/state.json'))
    assert.deepEqual(state.resources, [])
  }
})
test('no running code or state directory for missing fixtures or unauthorized publisher requests', async (t) => {
  const { options } = await setup(t, (v) => {
    v.expected = { file: 'contacts.csv', rows: { $fixture: 'rows' } }
  })
  await assert.rejects(exercise(options), /Missing or invalid fixture/)
  assert.equal(existsSync(options.directory), false)
  const report = await exercise({ ...options, fixtures: { rows: 1 } })
  assert.equal(report.predicate.cases.length, 1)
  const other = await setup(t, (_v, table) => {
    table.actions.summary.effect = 'write'
  })
  await assert.rejects(exercise(other.options), /explicitly read-only/)
  assert.equal(existsSync(other.options.directory), false)
  const denied = await setup(t)
  denied.config.providers['relay/workflows'].readOnly = []
  await write(denied.options.policy, denied.config)
  await assert.rejects(exercise(denied.options), /explicitly read-only/)
  assert.equal(existsSync(denied.options.directory), false)
})
