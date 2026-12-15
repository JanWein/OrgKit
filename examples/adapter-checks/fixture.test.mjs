// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { demo } from './demo.mjs'

test('only the unchanged Node channel can reproduce the cross-runner commit', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'orgkit fixture '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const sample = join(root, 'sample')
  await demo(sample, ['node-channel'])
  const channel = join(sample, 'node-channel')
  const dir = join(channel, '.git')
  const path = fileURLToPath(new URL('./fixture.mjs', import.meta.url))
  const invoke = (success) => {
    const result = spawnSync(process.execPath, [path, channel], {
      env: { ...process.env, GIT_DIR: join(root, 'elsewhere'), GIT_DEFAULT_HASH: 'sha256' },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 120000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, success ? 0 : 1, result.stderr)
    assert.equal(result.stdout, success ? '30b25e9ed14a9acfce8bd0c8a016d07c8cb07795\n' : '')
    assert.ok(!existsSync(join(root, 'elsewhere')))
  }
  const handler = join(channel, 'adapter/handlers.mjs')
  const bytes = await readFile(handler)
  await writeFile(handler, 'changed')
  invoke(false)
  assert.ok(!existsSync(dir))
  await writeFile(handler, bytes)
  const extra = join(channel, 'unreviewed')
  await writeFile(extra, '')
  invoke(false)
  assert.ok(!existsSync(dir))
  await unlink(extra)
  invoke(true)
  assert.equal(await readFile(join(dir, 'HEAD'), 'utf8'), 'ref: refs/heads/fixture\n')
  invoke(false)
})
