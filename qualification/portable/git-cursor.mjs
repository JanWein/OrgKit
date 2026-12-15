// SPDX-License-Identifier: MIT
// Run a trusted native reader in fresh processes, using only provider-v1 on stdin/stdout.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const limit = 1024
const usage = 'Usage: node qualification/portable/git-cursor.mjs [runtime] [--commits 1..1024]'
const project = 'Billing'
const resource = {
  apiVersion: 'orgkit/provider-v1',
  id: 'engineering/repo',
  package: 'forge/git-cursor',
  version: '1.0.0',
}
let stage = 'arguments'
let checked = 0

// Do not forward provider messages, which can include private checkout details.
class ProviderFailure extends Error {}
function diagnostic(message) {
  if (typeof message === 'string') {
    if (/^Git .*timed out/.test(message)) return 'Git command timed out'
    for (const reason of [
      'Git checkout is unavailable',
      'Git executable unavailable',
      'Git cursor database busy',
      'Git cursor database damaged',
      'Git cursor checkpoint mismatch',
    ])
      if (message.startsWith(reason)) return reason
  }
  return 'Provider rejected request'
}

// Keep absent input undefined. end('') can write to an already closed pipe
// if a no-input Git command finishes before the parent resumes.
function command(file, args, options, input) {
  return new Promise((resolve, reject) => {
    let writeError
    const child = execFile(file, args, { ...options, windowsHide: true }, (error, stdout) => {
      if (error || writeError) reject(error || writeError)
      else resolve(stdout.trim())
    })
    child.stdin.on('error', (error) => {
      writeError = error
    })
    child.stdin.end(input)
  })
}

async function exercise(base, runtime, total) {
  const file = join(runtime, 'examples/git-cursor/provider.mjs')
  const repo = join(base, 'private checkout')
  const store = join(base, 'state')
  await mkdir(repo)
  await mkdir(store)
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: base,
    TMP: base,
    TEMP: base,
    TMPDIR: base,
    GIT_CONFIG_NOSYSTEM: '1',
  }
  const git = (args, input) => command('git', args, { cwd: repo, env, timeout: 30000 }, input)
  const provider = {
    cwd: store,
    env: { ...env, ORGKIT_SECRET_REPOSITORY: repo },
    timeout: 15000,
  }
  async function call(request, overflow = false) {
    const input = JSON.stringify({ ...resource, ...request })
    const reply = JSON.parse(await command(process.execPath, [file], provider, input))
    if (reply.ok === false) {
      if (
        overflow &&
        typeof reply.error === 'string' &&
        reply.error.startsWith('Git cursor is outside the last 1024 first-parent commits.')
      )
        return
      throw new ProviderFailure(diagnostic(reply.error))
    }
    assert(!overflow && reply.ok === true)
    return reply
  }

  // Extend the current branch in place. The reader always sees the latest
  // tip and must find every intermediate revision itself, without a checkout.
  async function append(count, parent) {
    let batch = ''
    for (let mark = 1; mark <= count; mark++) {
      const message = 'Revision ' + mark
      batch += 'commit refs/heads/main\nmark :' + mark + '\n'
      batch += 'committer OrgKit <test@example.invalid> 1700000000 +0000\n'
      batch += 'data ' + message.length + '\n' + message + '\n'
      if (parent) batch += 'from ' + parent + '\n'
      batch += '\n'
      parent = ':' + mark
    }
    await git(['fast-import', '--quiet'], batch)
    return git(['rev-parse', '--verify', 'HEAD'])
  }
  const ids = new Set()
  function apply(previous) {
    const operationId = randomUUID()
    assert(!ids.has(operationId))
    ids.add(operationId)
    return {
      op: 'apply',
      operationId,
      priorOperationId: previous?.operationId ?? null,
      previousVersion: previous ? resource.version : null,
      inputs: { project },
      dependencies: {},
    }
  }
  function observed(reply, commit, changed = true) {
    const head = { project, commit }
    assert.deepEqual(reply.outputs, { head })
    assert.deepEqual(reply.events, changed ? [{ port: 'head', event: 'changed', data: head }] : [])
  }
  let statusChecks = 0
  let recoveredTimeouts = 0
  async function status(pending) {
    stage = 'status'
    const reply = await call({ op: 'status' })
    assert.equal(reply.healthy, pending === 0)
    const expected = pending + (pending === 1 ? ' commit pending' : ' commits pending')
    assert.equal(typeof reply.summary, 'string')
    const match = new RegExp('^' + expected + '(?: · recovered Git timeouts ([1-9][0-9]*))?$').exec(
      reply.summary,
    )
    assert(match)
    const timeouts = Number(match[1] ?? 0)
    assert(Number.isSafeInteger(timeouts) && timeouts >= recoveredTimeouts)
    recoveredTimeouts = timeouts
    statusChecks++
  }
  let replayed = 0
  async function replay(request, response) {
    stage = 'replay'
    assert.deepEqual(await call(request), response)
    replayed++
  }

  stage = 'initialize'
  await git(['init', '--quiet', '--template=', '--initial-branch=main'])
  const start = await append(1)
  let prior = apply()
  const initial = await call(prior)
  observed(initial, start)
  stage = 'append'
  const tip = await append(total, start)
  const expected = (await git(['rev-list', '--reverse', '--first-parent', start + '..' + tip])).split(
    /\r?\n/,
  )
  assert.equal(expected.length, total)
  assert.equal(new Set([start, ...expected]).size, total + 1)
  await replay(prior, initial)

  const times = []
  const started = performance.now()
  for (const commit of expected) {
    if (checked % 128 === 0 || checked === total - 1) await status(total - checked)
    stage = 'advance'
    const next = apply(prior)
    const before = performance.now()
    const result = await call(next)
    times.push(Math.round(performance.now() - before))
    observed(result, commit)
    checked++
    if (checked === 1 || checked % 128 === 0 || checked === total) await replay(next, result)
    prior = next
  }
  await status(0)
  const elapsedMs = Math.round(performance.now() - started)
  stage = 'unchanged'
  const done = apply(prior)
  const confirmed = await call(done)
  observed(confirmed, tip, false)
  await status(0)
  stage = 'overflow'
  const latest = await append(limit + 1, tip)
  assert.equal(
    await git(['rev-list', '--first-parent', '--count', tip + '..' + latest]),
    String(limit + 1),
  )
  await call(apply(done), true)
  await replay(done, confirmed)
  stage = 'readback'
  const value = await call({ op: 'invoke', port: 'head', action: 'current', input: {} })
  assert.deepEqual(value.output, { project, commit: tip })
  assert.equal(await git(['rev-parse', '--verify', 'HEAD']), latest)
  assert.equal(await git(['symbolic-ref', 'HEAD']), 'refs/heads/main')
  assert.equal(await git(['status', '--porcelain']), '')
  times.sort((a, b) => a - b)
  return {
    passed: true,
    scope: 'local Git cursor adapter',
    total: checked,
    replayed,
    statusChecks,
    callerRetries: 0,
    recoveredTimeouts,
    rejected: limit + 1,
    lastConfirmed: true,
    elapsedMs,
    applyMedianMs: times[Math.ceil(total / 2) - 1],
    applyP95Ms: times[Math.ceil(total * 0.95) - 1],
    applyMaxMs: times.at(-1),
    node: process.version,
    platform: process.platform,
  }
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { commits: { type: 'string', multiple: true } },
  })
  const counts = values.commits ?? [String(limit)]
  assert(positionals.length <= 1 && counts.length === 1)
  assert(/^[1-9][0-9]{0,3}$/.test(counts[0]) && Number(counts[0]) <= limit)
  const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('../..', import.meta.url)))
  stage = 'setup'
  const base = await mkdtemp(join(tmpdir(), 'orgkit-git-'))
  let result
  try {
    result = await exercise(base, runtime, Number(counts[0]))
  } finally {
    if (result) stage = 'cleanup'
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
  console.log(JSON.stringify(result))
} catch (cause) {
  // Process failures and assertion diffs can contain local paths or commit IDs.
  const error =
    stage === 'arguments'
      ? usage
      : cause instanceof ProviderFailure
        ? cause.message
        : 'Git cursor qualification failed'
  console.error(JSON.stringify({ passed: false, stage, checked, error }))
  process.exitCode = 1
}
