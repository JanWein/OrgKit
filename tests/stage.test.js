import assert from 'node:assert/strict'
import { link, lstat, mkdir, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { test } from 'node:test'
import { treeDigest } from '../core/artifacts.js'
import { digest, sha } from '../core/io.js'
import { stageFiles, verifyStage } from '../core/stage.js'
import { scratch } from './support.js'

const code = Buffer.from('throw new Error("Adapters must never run during staging")\n')
const simple = {
  apiVersion: 'orgkit/v1',
  kind: 'Adapter',
  name: 'sample/example',
  version: '1.0.0',
  title: 'Example',
  runner: 'node',
  content: code.toString('base64'),
  sha256: sha(code),
}
function bundle(extra = {}, entry = 'src/main.mjs') {
  const payload = Object.fromEntries(
    Object.entries(extra).map(([name, value]) => [name, Buffer.from(value).toString('base64')]),
  )
  const items = { ...extra, [entry]: code }
  const files = Object.keys(items)
    .sort()
    .map((name) => [name, sha(items[name])])
  return { ...simple, metadata: { bundle: { entry, payload, files, inventory: digest(files) } } }
}

test('Stage creates one exclusive directory for a plain adapter or a complete byte-exact bundle', async (t) => {
  const base = await scratch(t)
  for (const [runner, ext] of [
    ['node', 'mjs'],
    ['python', 'py'],
    ['wasm', 'wasm'],
  ]) {
    const path = resolve(base, runner)
    const adapter = { ...simple, runner }
    await stageFiles(path, adapter)
    const name = 'adapter.' + ext
    assert.deepEqual(await readdir(path), [name])
    assert.deepEqual(await readFile(resolve(path, name)), code)
    await verifyStage(path, adapter)
    await assert.rejects(stageFiles(path, adapter), { code: 'EEXIST' })
  }
  const path = resolve(base, 'Reviewed bundle')
  const bytes = Buffer.from([0, 255, 1, 7, 67, 0])
  const adapter = bundle({ 'src/model/data.bin': bytes, 'src/empty.txt': '', LICENSE: 'MIT' })
  await stageFiles(path, adapter)
  assert.deepEqual(await readFile(resolve(path, 'src/main.mjs')), code)
  assert.deepEqual(await readFile(resolve(path, 'src/model/data.bin')), bytes)
  assert.equal((await lstat(resolve(path, 'src/empty.txt'))).size, 0)
  assert.equal(await treeDigest(path), adapter.metadata.bundle.inventory)
  await verifyStage(path, adapter)
})

test('Verify rejects edits, missing or hidden files, empty directories, and hard links outside the stage', async (t) => {
  const base = await scratch(t)
  const path = resolve(base, 'code')
  const adapter = bundle({ 'src/data.txt': 'abc' })
  await stageFiles(path, adapter)
  const fail = () => assert.rejects(verifyStage(path, adapter), /changed/)
  const data = resolve(path, 'src/data.txt')
  await writeFile(data, 'xyz')
  await fail()
  await writeFile(data, 'abcd')
  await fail()
  await unlink(data)
  await fail()
  await writeFile(data, 'abc')
  const extra = resolve(path, 'src/.hidden')
  await writeFile(extra, 'private')
  await fail()
  await unlink(extra)
  const alias = resolve(base, 'alias')
  await link(data, alias)
  await fail()
  await unlink(alias)
  await verifyStage(path, adapter)
  await mkdir(resolve(path, 'src/cache'))
  await fail()
})

test('Verification does not follow a linked root or a linked subtree even with identical contents', async (t) => {
  const base = await scratch(t)
  const original = resolve(base, 'original')
  const adapter = bundle()
  await stageFiles(original, adapter)
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  const alias = resolve(base, 'alias')
  await symlink(original, alias, type)
  await assert.rejects(verifyStage(alias + sep, adapter), /changed/)
  await assert.rejects(stageFiles(alias, adapter), { code: 'EEXIST' })
  const other = resolve(base, 'other')
  await mkdir(other)
  await symlink(resolve(original, 'src'), resolve(other, 'src'), type)
  await assert.rejects(verifyStage(other, adapter), /changed/)
  if (process.platform !== 'win32') {
    const path = resolve(base, 'linked-file')
    await mkdir(path)
    await symlink(resolve(original, 'src/main.mjs'), resolve(path, 'adapter.mjs'))
    await assert.rejects(verifyStage(path, simple), /changed/)
  }
  await verifyStage(original, adapter)
})

test('Unsupported paths and inconsistent payloads fail before the destination is created', async (t) => {
  const base = await scratch(t)
  const path = resolve(base, 'adapter')
  const invalid = bundle({ 'lib/value.txt': 'one' })
  invalid.metadata.bundle.payload['lib/value.txt'] = Buffer.from('two').toString('base64')
  for (const adapter of [
    invalid,
    { ...simple, sha256: '0'.repeat(64) },
    bundle({ 'src/Main.mjs': 'case' }),
    bundle({ 'SRC/extra.mjs': 'case' }),
    bundle({ SRC: 'file' }),
    bundle({ 'src/main.mjs/extra': 'conflict' }),
    ...[
      'aux.json',
      'CON',
      'prn/foo',
      'com2.txt',
      'LPT9',
      'nul.mjs',
      'lib./file',
      'file.',
      'a:b',
      'a\\b',
      '../file',
    ].map((name) => bundle({ [name]: 'invalid' })),
  ]) {
    await assert.rejects(stageFiles(path, adapter))
    assert.deepEqual(await readdir(base), [])
  }
})
