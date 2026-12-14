import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { designBlueprint } from '../core/closure.js'
import { pretty, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { scaffold } from '../core/setup.js'
import { scratch } from './support.js'

const command =
  (cwd) =>
  async (...args) => {
    const { stdout } = await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
      cwd,
      windowsHide: true,
    })
    return JSON.parse(stdout)
  }
const range = 'lab/echo@^1.0.0'
const next = 'lab/echo@1.1.0'
const expect = (digest) => ['--expect-blueprint', digest]

async function fixture(t) {
  const dir = await scratch(t)
  const { folder, policy, blueprint } = await scaffold('lab/echo', resolve(dir, 'project'))
  const root = await read(blueprint)
  root.name = 'team/desk'
  root.nodes.example.use = 'lab/echo@1.0.0'
  root.nodes.other = { use: range }
  root.metadata = { note: 'keep this metadata' }
  await write(resolve(dir, 'draft.json'), root)
  await write(resolve(dir, 'updates.json'), { example: next })
  const item = await read(resolve(folder, 'component.json'))
  const release = (version) =>
    publish({ ...item, version }, resolve(folder, 'registries/lab'), resolve(folder, 'keys/lab.key'))
  return { dir, cli: command(dir), policy, root, release }
}

test('pinned update approval fixes indirect selections through local plan, lock and apply', async (t) => {
  const { dir, cli, policy, root, release } = await fixture(t)
  await release('1.1.0')
  const review = ['review-update', 'draft.json', 'updates.json', '--policy', policy]
  const plain = await cli(...review)
  const pinned = await cli(...review, '--pin')
  assert.equal(Object.hasOwn(plain, 'pinned'), false)
  assert.notEqual(pinned.review, plain.review)
  const { sha256, dependencies } = pinned.pinned
  assert.match(sha256, /^[a-f0-9]{64}$/)
  assert.equal(dependencies.selections[range].version, '1.1.0')
  const output = 'pinned root.json'
  const save = ['--save', output, '--review']
  await assert.rejects(cli(...review, ...save, pinned.review), /Update review changed/)
  await assert.rejects(cli(...review, '--pin', ...save, plain.review), /Update review changed/)
  const result = await cli(...review, '--pin', ...save, pinned.review)
  assert.deepEqual(result, { ...pinned, output: resolve(dir, output) })
  const expected = structuredClone(root)
  expected.nodes.example.use = next
  expected.metadata['orgkit.dependencies'] = dependencies
  assert.equal(sha(pretty(expected)), sha256)
  await assert.rejects(cli(...review, '--pin', ...save, pinned.review), /EEXIST/)
  assert.equal(await readFile(result.output, 'utf8'), pretty(expected))
  assert.deepEqual(await read(resolve(dir, 'draft.json')), root)

  // A new release changes a fresh review but cannot silently change the saved draft.
  await release('1.2.0')
  await assert.rejects(
    cli(...review, '--pin', '--save', 'stale.json', '--review', pinned.review),
    /Update review changed/,
  )
  assert.equal((await readdir(dir)).includes('stale.json'), false)
  const options = ['--policy', policy, '--state', 'deployment', ...expect(sha256)]
  const plan = await cli('plan', output, ...options)
  assert.equal(plan.blueprintSha256, sha256)
  assert.equal(plan.lock.selections[range].version, '1.1.0')
  assert.deepEqual(await cli('lock', output, 'lock.json', ...options), plan.lock)
  const apply = ['apply', output, ...options, '--locked', 'lock.json', '--review']
  await assert.rejects(cli(...apply, pinned.review), /Review the plan again/)
  assert.equal((await cli(...apply, plan.review)).outputs.value, 'Hello from lab')
})

test('expected blueprint rejects missing or changed pins, duplicate keys and draft drift before writing', async (t) => {
  const { dir, cli, policy, root } = await fixture(t)
  const options = ['--policy', policy, '--state', 'unused']
  const pinned = designBlueprint(await openCatalog(policy), { root }).manifest
  const digest = sha(pretty(pinned))
  const file = 'proposed.json'
  const path = resolve(dir, file)
  await write(path, { ...pinned, title: 'Edited since review' })
  const initial = (await readdir(dir, { recursive: true })).sort()
  await assert.rejects(cli('apply', file, ...options, ...expect(digest)), /digest differs/)
  await assert.rejects(cli('lock', file, 'unused.json', ...options, ...expect(digest)), /digest differs/)
  await assert.rejects(
    cli('plan', 'draft.json', ...options, ...expect(sha(pretty(root)))),
    /with dependency pins/,
  )
  await writeFile(
    path,
    JSON.stringify(pinned).replace('{"apiVersion"', '{"apiVersion":"hidden","apiVersion"'),
  )
  await assert.rejects(cli('plan', file, ...options, ...expect(digest)), /Duplicate key/)
  pinned.metadata['orgkit.dependencies'].selections[range].signer = '0'.repeat(64)
  await write(path, pinned)
  await assert.rejects(
    cli('apply', file, ...options, ...expect(sha(pretty(pinned)))),
    /Blueprint dependency differs/,
  )
  assert.deepEqual((await readdir(dir, { recursive: true })).sort(), initial)
})

test('pin options reject ambiguous values and unsupported commands', async (t) => {
  const cli = command(await scratch(t))
  const guard = expect('a'.repeat(64))
  await assert.rejects(cli('plan', 'draft.json', '--pin'), /Use --pin/)
  await assert.rejects(
    cli('review-update', 'draft', 'updates', '--policy', 'p', '--pin', '--pin'),
    /Use review-update/,
  )
  await assert.rejects(cli('status', ...guard), /--expect-blueprint/)
  await assert.rejects(cli('plan', 'draft.json', ...guard, ...guard), /--expect-blueprint/)
  await assert.rejects(cli('plan', 'draft.json', ...expect('A'.repeat(64))), /--expect-blueprint/)
})
