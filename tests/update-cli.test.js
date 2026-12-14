import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { MAX_BYTES, pretty, read, write } from '../core/io.js'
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
const preview = ['review-update', 'draft file.json', 'updates.json']
const both = [...preview, '--policy', 'all.json']
const split = [...preview, '--policy', 'after.json', '--before-policy', 'before.json']
const from = 'lab/echo@1.0.0'
const to = 'lab/echo@1.1.0'
const message = 'private-marker: "local only"'

async function signed(t) {
  const dir = await scratch(t)
  const path = (file) => resolve(dir, file)
  const starter = await scaffold('lab/echo', path('signed catalog'))
  const draft = await read(starter.blueprint)
  draft.name = 'team/desk'
  draft.nodes.example = { use: from, inputs: { message } }
  await write(path(preview[1]), draft)
  await write(path(preview[2]), { example: to })
  const item = await read(resolve(starter.folder, 'component.json'))
  await publish(
    { ...item, version: '1.1.0' },
    resolve(starter.folder, 'registries/lab'),
    resolve(starter.folder, 'keys/lab.key'),
  )
  const { packages } = await openCatalog(starter.policy)
  const source = {
    location: 'signed catalog/registries/lab',
    publicKey: 'signed catalog/keys/lab.pub',
  }
  // Neither snapshot contains both versions. None of the policies has an execution grant.
  const policy = (lab) => ({ sources: { lab }, providers: {} })
  await write(path('all.json'), policy(source))
  for (const [file, ref] of [
    ['before.json', from],
    ['after.json', to],
  ]) {
    const snapshot = Object.fromEntries(
      [ref, 'lab/echo-value@1.0.0'].map((name) => [name, packages.get(name).sha256]),
    )
    await write(path(file), policy({ ...source, snapshot }))
  }
  return { dir, path, draft, cli: command(dir) }
}

test('review-update compares signed catalogs and saves only the approved node reference', async (t) => {
  const { dir, path, draft, cli } = await signed(t)
  const files = async () => (await readdir(dir, { recursive: true })).sort()
  const initial = await files()
  await assert.rejects(
    cli(...preview, '--policy', 'after.json'),
    /exact release in the verified catalog/,
  )
  const report = await cli(...split)
  assert.equal(report.scope, 'update')
  assert.equal(report.executed, false)
  assert.equal(report.published, false)
  assert.match(report.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(report.changes, [{ node: 'example', from, to, kind: 'Component' }])
  assert.deepEqual(report.before, { resources: 1, workflows: 0 })
  assert.deepEqual(report.after, report.before)
  assert.doesNotMatch(JSON.stringify(report), /private-marker|"manifest"|"root"|"draft"|"output"/)
  assert.deepEqual((await cli(...both)).changes, report.changes)
  assert.deepEqual(await files(), initial)

  const save = ['--save', 'new draft.json', '--review', report.review]
  assert.deepEqual(await cli(...split, ...save), { ...report, output: path(save[1]) })
  const expected = structuredClone(draft)
  expected.nodes.example.use = to
  assert.equal(await readFile(path(save[1]), 'utf8'), pretty(expected))
  if (process.platform !== 'win32') assert.equal((await stat(path(save[1]))).mode & 0o777, 0o600)
  for (const file of [save[1], preview[1]]) {
    const previous = await readFile(path(file))
    await assert.rejects(cli(...split, '--review', report.review, '--save', file), /EEXIST/)
    assert.deepEqual(await readFile(path(file)), previous)
  }
  assert.deepEqual(await read(path(preview[1])), draft)
  assert.deepEqual(await read(path(preview[2])), { example: to })
  assert.deepEqual(await files(), [...initial, save[1]].sort())
})

test('review-update rechecks the draft, selections and catalog before writing', async (t) => {
  const { dir, path, draft, cli } = await signed(t)
  const { review } = await cli(...both)
  const initial = (await readdir(dir)).sort()
  const save = () => cli(...both, '--save', 'changed.json', '--review', review)
  draft.nodes.example.inputs.message += ' changed'
  await write(path(preview[1]), draft)
  await assert.rejects(save(), /Update review changed/)
  draft.nodes.example.inputs.message = message
  await write(path(preview[1]), draft)
  await write(path(preview[2]), { missing: to })
  await assert.rejects(save(), /existing top-level node/)
  await writeFile(path(preview[2]), '{"example":"lab/echo@1.0.1","ex\\u0061mple":"lab/echo@1.1.0"}')
  await assert.rejects(save(), /Duplicate key/)
  await writeFile(path(preview[2]), ' '.repeat(MAX_BYTES) + '{}')
  await assert.rejects(save(), /Message too large/)
  await write(path(preview[2]), { example: to })
  await writeFile(path(preview[1]), ' '.repeat(MAX_BYTES) + pretty(draft))
  await assert.rejects(save(), /Message too large/)
  await write(path(preview[1]), draft)
  const policy = await read(path('after.json'))
  policy.sources.lab.snapshot[to] = '0'.repeat(64)
  await write(path('all.json'), policy)
  await assert.rejects(save(), /outside snapshot/)
  assert.deepEqual((await readdir(dir)).sort(), initial)
})

test('review-update rejects extra, duplicate or unpaired options before accessing files', async (t) => {
  const dir = await scratch(t)
  const cli = command(dir)
  const approval = ['--review', 'a'.repeat(64)]
  const save = ['--save', 'out.json']
  for (const args of [
    preview,
    [...both, 'extra'],
    [...both, '--yes'],
    [...both, '--policy=other.json'],
    [...both, ...approval],
    [...both, ...save],
    [...both, ...save, ...approval, ...approval],
  ])
    await assert.rejects(cli(...args), /Use review-update/)
  await assert.rejects(cli('design', 'draft.json', '--before-policy', 'old.json'), /--before-policy/)
  assert.deepEqual(await readdir(dir), [])
})
