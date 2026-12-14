// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { scratch } from './support.js'

// Inject faults only in the reader child. Successful calls still read the real repository.
const hook = `
import child from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const run = child.execFileSync
const mode = process.env.FAULT
const calls = []
let clock = 0
if (mode !== 'moving') Object.defineProperty(performance, 'now', { value: () => clock })
process.on('exit', () => writeFileSync('calls.json', JSON.stringify(calls)))
child.execFileSync = (file, args, options) => {
  const command = args.find(arg => arg === 'rev-list' || arg === 'rev-parse')
  const first = !calls.some(call => call.command === command)
  calls.push({ command, args, timeout: options.timeout })
  const metadata = command === 'rev-parse' && (mode === 'twice' || mode === 'replay')
  const history = command === 'rev-list' && (first || mode === 'clamped')
  if (mode && (history || first && metadata)) {
    if (mode === 'moving') {
      run(file, ['update-ref', '--no-deref', 'HEAD', process.env.LATEST], options)
      // Let the platform terminate a real, stalled child with the reader's options.
      return run(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], options)
    }
    if (mode === 'expired') clock = 12001
    if (mode === 'clamped') clock = 11976
    const details = mode === 'exit' ? { status: 128 } : { code: mode === 'buffer' ? 'ENOBUFS' : 'ETIMEDOUT' }
    throw Object.assign(new Error('private-error'), details, { stderr: 'private-error', path: options.cwd })
  }
  return run(file, args, options)
}
syncBuiltinESMExports()
`

const apply = (prior) => ({
  op: 'apply',
  operationId: randomUUID(),
  priorOperationId: prior?.operationId ?? null,
  previousVersion: prior ? '1.0.0' : null,
  inputs: { project: 'Billing' },
  dependencies: {},
})

async function setup(t) {
  const base = await scratch(t)
  const repo = resolve(base, 'private checkout')
  const preload = resolve(base, 'inject.mjs')
  mkdirSync(repo)
  writeFileSync(preload, hook)
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: base,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', windowsHide: true }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
  for (const name of ['A', 'B', 'C'])
    git(
      '-c',
      'user.name=OrgKit',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '--allow-empty',
      '--no-gpg-sign',
      '-qm',
      name,
    )
  const [latest, next, start] = git('rev-list', 'HEAD').split(/\r?\n/)
  const call = (data, mode = '') => {
    const request = {
      apiVersion: 'orgkit/provider-v1',
      package: 'forge/git-cursor',
      version: '1.0.0',
      id: 'repo',
      ...data,
    }
    const output = execFileSync(
      process.execPath,
      ['--import', pathToFileURL(preload).href, resolve('examples/git-cursor/provider.mjs')],
      {
        cwd: base,
        env: { ...env, ORGKIT_SECRET_REPOSITORY: repo, FAULT: mode, LATEST: latest },
        windowsHide: true,
        input: JSON.stringify(request),
        encoding: 'utf8',
        timeout: 30000,
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    )
    assert.doesNotMatch(output, /private-error|private checkout/)
    return JSON.parse(output)
  }
  const calls = (command) =>
    JSON.parse(readFileSync(resolve(base, 'calls.json'))).filter((row) => row.command === command)
  git('update-ref', '--no-deref', 'HEAD', start)
  const first = apply()
  assert.equal(call(first).outputs.head.commit, start)
  git('update-ref', '--no-deref', 'HEAD', next)
  return { call, calls, request: apply(first), next, latest }
}

test('a timed-out walk retries the immutable tip, and replay counts the recovery once', async (t) => {
  const { call, calls, request, next, latest } = await setup(t)
  const result = call(request, 'moving')
  const walks = calls('rev-list')
  assert.equal(walks.length, 2)
  assert(walks[0].args.includes(next))
  assert.deepEqual(walks[0].args, walks[1].args)
  assert.equal(calls('rev-parse').length, 1)
  assert.equal(result.outputs.head.commit, next)
  assert.deepEqual(result.events, [{ port: 'head', event: 'changed', data: result.outputs.head }])
  assert.deepEqual(call(request, 'replay'), result)
  assert.equal(calls('rev-parse').length, 2)
  assert.equal(calls('rev-list').length, 0)
  assert.match(call({ op: 'status' }, 'status').summary, /recovered Git timeouts 1$/)
  assert.equal(calls('rev-list').length, 2)
  assert.equal(call(apply(request)).outputs.head.commit, latest)
  assert.match(call({ op: 'status' }).summary, /recovered Git timeouts 1$/)
})

test('one retry budget covers all commands and excludes command, buffer and deadline failures', async (t) => {
  const { call, calls, request, next } = await setup(t)
  for (const mode of ['twice', 'expired', 'clamped', 'exit', 'buffer']) {
    const result = call(request, mode)
    assert.equal(result.ok, false, mode)
    if (mode === 'exit') assert.match(result.error, /Git history failed/)
    else if (mode === 'buffer') assert.match(result.error, /Git history output exceeds/)
    else assert.match(result.error, /Git history timed out/)
    assert.equal(calls('rev-parse').length, mode === 'twice' ? 2 : 1)
    const walks = calls('rev-list')
    assert.equal(walks.length, mode === 'clamped' ? 2 : 1)
    if (mode === 'clamped') assert.equal(walks[1].timeout, 24)
  }
  assert.doesNotMatch(call({ op: 'status' }).summary, /recovered Git timeouts [1-9]/)
  assert.equal(call(request).outputs.head.commit, next)
  assert.equal(calls('rev-list').length, 1)
})
