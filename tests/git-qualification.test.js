// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { scratch } from './support.js'

async function fixture(t) {
  const base = await scratch(t)
  const dir = resolve(base, 'examples/git-cursor')
  const marker = resolve(dir, 'calls')
  await mkdir(dir, { recursive: true })
  await writeFile(marker, '')
  await writeFile(
    resolve(dir, 'provider.mjs'),
    `
import { appendFileSync, readFileSync } from 'node:fs'
const request = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(new URL('./calls', import.meta.url), request.op)
console.error('private-provider-log')
const detail = process.env.ORGKIT_SECRET_REPOSITORY + ' private-token ' + request.operationId
console.log(JSON.stringify({ ok: false, error: 'Git cursor database busy. ' + detail }))
`,
  )
  function run(...args) {
    const result = spawnSync(
      process.execPath,
      ['qualification/portable/git-cursor.mjs', base, ...args],
      {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 30000,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          TMP: base,
          TEMP: base,
          TMPDIR: base,
        },
      },
    )
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    return JSON.parse(result.stderr)
  }
  return { run, calls: () => readFile(marker, 'utf8') }
}

test('the Git trial refuses invalid arguments before running an external provider', async (t) => {
  const { run, calls } = await fixture(t)
  for (const args of [
    ['--commits', '0'],
    ['--commits', '1025'],
    ['--commits', '1', '--commits', '2'],
    ['--commits', '1', 'extra'],
  ]) {
    const result = run(...args)
    assert.equal(result.stage, 'arguments')
    assert.equal(result.checked, 0)
    assert.match(result.error, /^Usage:/)
  }
  assert.equal(await calls(), '')
})

test('the Git trial reports a provider rejection once without forwarding private diagnostics', async (t) => {
  const { run, calls } = await fixture(t)
  assert.deepEqual(run('--commits', '1'), {
    passed: false,
    stage: 'initialize',
    checked: 0,
    error: 'Git cursor database busy',
  })
  assert.equal(await calls(), 'apply')
})
