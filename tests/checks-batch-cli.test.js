// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { read, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'
import { scratch } from './support.js'

const prepare = 'prepare-checks'
const combine = 'combine-checks'
const strict = '--require-complete'
const ref = 'forge/project@1.0.0'
const cli = (cwd, ...args) =>
  promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], { cwd, windowsHide: true })

async function invalid(cwd, args, expected) {
  await assert.rejects(cli(cwd, ...args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.match(error.stderr, expected)
    assert.doesNotMatch(error.stderr, /private-marker/)
    return true
  })
}

test('batch CLI help and syntax distinguish exact blueprint releases from local checklists', async (t) => {
  const cwd = await scratch(t)
  const global = (await cli(cwd, '--help')).stdout
  for (const [command, syntax] of [
    [
      prepare,
      /prepare-checks .*@exact-version.*--policy .*--releases .*--test-releases .*--save <new-dir> --review .*--require-complete/,
    ],
    [
      combine,
      /combine-checks .*checks.json.*--policy .*--releases .*--save <new-file> --review .*--require-complete/,
    ],
  ]) {
    assert.match(global, syntax)
    const usage = (await cli(cwd, command, '-h')).stdout
    assert.match(usage, syntax)
    assert.match(usage, /exits 2 without saving/)
    if (command === combine) assert.doesNotMatch(usage, /--test-releases/)
  }
  const root = 'private-marker.json'
  const policy = ['--policy', 'catalog.json']
  const bindings = ['--releases', 'bindings.json']
  const options = [...policy, ...bindings]
  const mapping = ['--test-releases', 'test.json']
  const refs = [prepare, root, ref, ...options]
  const files = [combine, root, 'checks.json', ...options]
  const save = ['--save', 'out']
  const review = ['--review', 'a'.repeat(64)]
  for (const args of [
    [prepare, root, ...options],
    [combine, root, ...options],
    [prepare, root, ref, ...bindings],
    [combine, root, 'checks.json', ...policy],
    [...refs, ref],
    [...refs, 'forge/project@^1.0.0'],
    [prepare, root, ...Array.from({ length: 17 }, (_, i) => 'forge/project@1.0.' + i), ...options],
    [combine, root, ...Array.from({ length: 33 }, (_, i) => i + '.json'), ...options],
    [...files, 'https://example.invalid/checks.json'],
    [...files, ' '],
    [...files, ...policy],
    [...refs, ...mapping, ...mapping],
    [...files, ...mapping],
    [...refs, ...save],
    [...files, ...review],
    [...refs, ...save, '--review', 'A'.repeat(64)],
    [...files, ...save, ...review, ...review],
    [...refs, strict, strict],
    [...files, '--checks', 'file.json'],
    [...refs, '--template'],
    [...files, '--help'],
  ])
    await invalid(cwd, args, new RegExp('Use ' + args[0]))
  assert.deepEqual(await readdir(cwd), [])
})

async function setup(t) {
  const { base, file, options } = await activationFixture(t, true)
  const { root, policy, releases, checks } = options
  const args = ['--policy', policy, '--releases', releases]
  const report = async (args) => JSON.parse((await cli(base, ...args)).stdout)
  const inventory = async () => (await readdir(base, { recursive: true })).sort()
  async function add(manifest) {
    const source = await read(policy)
    const entry = await publish(manifest, file('registry'), file('publisher.key'))
    const name = entry.name + '@' + entry.version
    source.sources.forge.snapshot[name] = entry.sha256
    await write(policy, source)
    return name
  }
  return { base, file, root, policy, releases, checks, args, report, inventory, add }
}

test('batch CLI preserves selection order and saves only reviewed previews', async (t) => {
  const { base, file, root, policy, releases, checks, args, report, inventory, add } = await setup(t)
  const other = await add({ ...(await read(file('harness.json'))), name: 'forge/secondary' })
  const initial = await inventory()
  const selected = [prepare, root, other, ref, ...args, '--test-releases', releases]
  const submitted = [combine, root, checks, ...args]
  const plan = await report(selected)
  const merged = await report(submitted)
  for (const [preview, scope] of [
    [plan, prepare],
    [merged, combine],
  ]) {
    assert.equal(preview.scope, scope)
    assert.equal(preview.expected, 1)
    assert.equal(preview.complete, true)
    assert.equal(preview.executed, false)
    assert.equal(preview.output, undefined)
    assert.match(preview.review, /^[0-9a-f]{64}$/)
  }
  assert.equal(plan.verified, false)
  assert.equal(plan.assignments[0].ref, other)
  assert.deepEqual(plan.unused, [ref])
  assert.equal(merged.matched, 1)
  // Neither an invalid mapping nor an invalid second file may be ignored.
  await invalid(base, [prepare, root, ref, ...args, '--test-releases', policy], /OrgKit:/)
  await invalid(base, [...submitted, policy], /OrgKit:/)
  const savePlan = [strict, '--save', 'prepared checks', '--review', plan.review]
  const saveChecks = [strict, '--save', 'combined checks.json', '--review']
  await invalid(
    base,
    [prepare, root, ref, other, ...args, '--test-releases', releases, ...savePlan],
    /review/i,
  )
  await invalid(base, [...submitted, ...saveChecks, '0'.repeat(64)], /review/i)
  assert.deepEqual(await inventory(), initial)

  const prepared = await report([...selected, ...savePlan])
  assert.deepEqual(prepared, { ...plan, output: file('prepared checks') })
  const template = await read(resolve(prepared.output, 'checks-template.json'))
  assert.equal(template.checks.length, 1)
  assert.equal(template.checks[0].port, 'queue')
  assert.equal(template.checks[0].review, '')
  const combined = await report([...submitted, ...saveChecks, merged.review])
  assert.deepEqual(combined, { ...merged, output: file('combined checks.json') })
  const checked = await report(['plan-checks', root, ...args, '--checks', combined.output, strict])
  assert.equal(checked.complete, true)
  assert.equal(checked.matched, 1)
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})

test('batch CLI exits 2 with JSON and writes nothing when required coverage is incomplete', async (t) => {
  const { base, root, checks, args, report, inventory, add } = await setup(t)
  const next = await add({
    apiVersion: 'orgkit/v1',
    kind: 'Component',
    name: component,
    title: 'Second inbox',
    version: '1.1.0',
    provider,
    provides: { tickets: contract },
  })
  const draft = await read(root)
  draft.nodes.extra = { use: next }
  await write(root, draft)
  const initial = await inventory()
  for (const cmd of [
    [prepare, root, ref, ...args],
    [combine, root, checks, ...args],
  ]) {
    const preview = await report(cmd)
    assert.equal(preview.complete, false)
    assert.equal(preview.expected, 2)
    await assert.rejects(
      cli(base, ...cmd, strict, '--save', 'out', '--review', preview.review),
      (error) => {
        assert.equal(error.code, 2)
        assert.deepEqual(JSON.parse(error.stdout), preview)
        assert.doesNotMatch(error.stderr, /OrgKit:/)
        return true
      },
    )
  }
  assert.deepEqual(await inventory(), initial)
})
