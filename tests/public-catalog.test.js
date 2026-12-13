import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { tryCatalog } from '../examples/public-catalog/try.mjs'

test('fresh publisher keys produce an exchangeable static catalog, rebuild two readers and run a nested consumer', async (t) => {
  const dir = resolve(await scratch(t), 'sample')
  const call = promisify(execFile)
  const args = [
    resolve('examples/public-catalog/build.mjs'),
    dir,
    'https://example.org/catalog',
    new Date(Date.now() + 3600000).toISOString(),
  ]
  const { stdout } = await call(process.execPath, args, { windowsHide: true })
  const anchors = JSON.parse(stdout)
  assert.equal(anchors.releases, 6)
  assert.equal(new Set(Object.values(anchors.fingerprints)).size, 3)
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(
    (f) => !f.isDirectory(),
  )
  assert.equal(files.length, 13)
  for (const entry of files) {
    assert.ok(entry.isFile() && /^(?:[a-f0-9]{64}|indexes|listing|index)\.json$/.test(entry.name))
    const raw = await readFile(resolve(entry.parentPath, entry.name), 'utf8')
    assert.doesNotMatch(raw, /PRIVATE KEY|tokenEnv|workerPin|secretFiles|127\.0\.0\.1/)
    assert.equal(JSON.stringify(JSON.parse(raw)).includes(process.cwd()), false)
  }
  const wrong = structuredClone(anchors)
  wrong.fingerprints.inventory = anchors.fingerprints.readers
  await assert.rejects(tryCatalog(dir, wrong), assert.AssertionError)
  const result = await tryCatalog(dir, anchors)
  assert.deepEqual(result.fixtureOutputs, {
    gitea: { version: 'sample-git' },
    nextcloud: { version: 'sample-cloud' },
  })
  assert.equal(result.removed, 2)
  await assert.rejects(call(process.execPath, args, { windowsHide: true }), /EEXIST/)
})
