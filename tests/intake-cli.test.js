import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { trust } from '../core/ecosystem.js'
import { checkedDocument, MAX_BYTES, read, sha, write } from '../core/io.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const cli = async (cwd, ...args) => {
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
    cwd,
    windowsHide: true,
  })
  return stdout
}
const root = 'operations/tools@1.0.0'
const target = 'new workspace'
const indexes = ['--indexes', 'indexes.json']
const anchors = ['--anchors', 'anchors.json']
const request = ['intake', root, target, ...indexes]
const releases = ['--releases', 'bindings.json']
const digest = 'a'.repeat(64)

test('intake rejects ambiguous trust, non-exact releases and unrelated options before reading files', async (t) => {
  const dir = await scratch(t)
  assert.match(
    await cli(dir, '--help'),
    /intake .*--indexes .*--anchors .*--policy .*--releases .*--as .*--review/,
  )
  assert.match(await cli(dir, 'intake', '--help'), /orgkit intake/)
  for (const args of [
    request,
    [...request, ...anchors, '--policy', 'policy.json'],
    ['intake', root, target, ...anchors],
    ['intake', root, ...indexes, ...anchors],
    [...request, ...anchors, 'extra'],
    ['intake', 'operations/tools@^1.0.0', target, ...indexes, ...anchors],
    ['intake', 'operations/tools@01.0.0', target, ...indexes, ...anchors],
    [...request, '--policy='],
    [...request, ...anchors, ...indexes],
    [...request, ...anchors, ...releases, ...releases],
    [...request, ...anchors, '--as', 'team/tools@^1.0.0'],
    [...request, ...anchors, '--as', 'team/tools@1.0.0', '--as', 'team/new@1.0.0'],
    [...request, ...anchors, '--review', digest, '--review', digest],
    [...request, ...anchors, '--review', digest.toUpperCase()],
    [...request, ...anchors, '--catalog-only'],
    [...request, ...anchors, '--state', 'data'],
  ])
    await assert.rejects(cli(dir, ...args), /Use intake/)
  await assert.rejects(cli(dir, 'catalog', ...anchors), /Use --anchors with intake/)
  await assert.rejects(cli(dir, 'catalog', '--as', 'team/tools@1.0.0'), /Use --as with intake/)
  assert.deepEqual(await readdir(dir), [])
})

test('intake previews missing adapters and requires a fresh review for an offline workspace', async (t) => {
  const dir = await scratch(t)
  const path = (name) => resolve(dir, name)
  const sample = resolve(examples, 'public-catalog')
  const { fingerprints } = await read(resolve(sample, 'fingerprints.json'))
  const publishers = {}
  const sources = {}
  let policy
  for (const [ns, fingerprint] of Object.entries(fingerprints)) {
    const location = resolve(sample, 'sample', ns)
    const file = resolve(location, 'listing.json')
    publishers[ns] = { fingerprint, location }
    sources[ns] = { file }
    const next = path(ns + '.json')
    await trust(file, fingerprint, next, policy, undefined, true, true)
    policy = next
  }
  const adapters = {
    'readers/gitea': 'readers/gitea-code@1.0.0',
    'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
  }
  const config = { apiVersion: 'orgkit/intake-v1', publishers }
  await write(path('anchors.json'), config)
  await write(path('bindings.json'), adapters)
  await write(path('indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes: sources })
  await write(path('combined.json'), { ...config, adapters })
  const before = await readFile(policy)
  const initial = (await readdir(dir)).sort()
  const run = async (...args) => JSON.parse(await cli(dir, ...request, ...args))
  const missing = await run(...anchors)
  assert.equal(missing.ready, false)
  assert.equal(Object.hasOwn(missing, 'review'), false)
  assert.equal(Object.hasOwn(missing, 'output'), false)
  assert.deepEqual(
    missing.issues
      .filter((i) => i.code === 'adapter-required')
      .map((i) => i.provider)
      .sort(),
    Object.keys(adapters),
  )
  await assert.rejects(run(...anchors, '--review', digest), /review/i)
  await assert.rejects(run('--anchors', 'combined.json', ...releases), /adapter mappings in one place/)
  const identity = 'team/tools@1.2.0'
  const selected = ['--policy', policy, ...releases, '--as', identity]
  const ready = await run(...selected)
  assert.deepEqual(ready.issues, [])
  assert.equal(ready.ready, true)
  assert.equal(ready.draft.name, identity)
  assert.match(ready.review, /^[a-f0-9]{64}$/)
  await assert.rejects(run('--policy', policy, ...releases, '--review', ready.review), /review/i)
  assert.deepEqual((await readdir(dir)).sort(), initial)
  await run(...selected, '--review', ready.review)
  const draftFile = resolve(dir, target, 'draft.json')
  const draft = await read(draftFile)
  const pins = draft.metadata['orgkit.dependencies'].selections
  assert.equal(draft.name + '@' + draft.version, identity)
  assert.equal(pins[root].version, '1.0.0')
  assert.equal(Object.keys(pins).length, ready.draft.dependencies)
  assert.equal(sha(await readFile(draftFile)), ready.draft.sha256)
  await assert.rejects(run(...selected, '--review', ready.review), /EEXIST/)
  assert.equal(sha(await readFile(draftFile)), ready.draft.sha256)
  assert.deepEqual(await readFile(policy), before)
})

test('checked documents bound reads and reject invalid UTF-8 and duplicate escaped members', async (t) => {
  const file = resolve(await scratch(t), 'input.json')
  const load = () => checkedDocument(file, 'Intake document')
  const data = { value: 'quoted "key": value', nested: [{ ok: true }] }
  const text = JSON.stringify(data)
  await writeFile(file, text.padEnd(MAX_BYTES))
  assert.deepEqual(await load(), data)
  await writeFile(file, text.padEnd(MAX_BYTES + 1))
  await assert.rejects(load(), /Message too large/)
  await writeFile(file, Buffer.from([0x22, 0xff, 0x22]))
  await assert.rejects(load(), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
  await writeFile(file, '{"nested":{"key":1,"k\\u0065y":2}}')
  await assert.rejects(load(), /Duplicate key in intake document/)
})
