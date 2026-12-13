import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scratch } from './support.js'
import { read, write } from '../core/io.js'

test('standalone contributor can scaffold, check, publish, lock, discover and deploy from another working directory', async (t) => {
  const dir = await scratch(t)
  const cli = async (...args) => {
    const { stdout } = await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
      cwd: dir,
      windowsHide: true,
    })
    return JSON.parse(stdout)
  }
  const starter = await cli('create', 'acme/notice', 'project')
  const args = ['--policy', starter.policy]
  assert.equal((await cli('check', 'project/component.json')).valid, true)
  const component = await read(resolve(dir, 'project/component.json'))
  component.version = '1.0.1'
  await write(resolve(dir, 'project/component.json'), component)
  await cli(
    'publish',
    'project/component.json',
    'project/registries/acme',
    '--key',
    'project/keys/acme.key',
  )
  assert.equal((await cli('catalog', 'notice', ...args)).length, 4)
  const lock = await cli('lock', starter.blueprint, 'pins.json', ...args)
  assert.equal(lock.selections['acme/notice@^1.0.0'].version, '1.0.1')
  const applied = await cli('apply', starter.blueprint, '--locked', 'pins.json', ...args)
  assert.equal(applied.outputs.value, 'Hello from acme')
  await assert.rejects(cli('destroy', ...args), /Confirm destroy/)
  assert.deepEqual(await cli('destroy', '--yes', ...args), ['example'])
})
