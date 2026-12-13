// SPDX-License-Identifier: MIT
// Copyright (c) 2026 OrgKit contributors
// Run with Node.js 24 using node --test adapter.test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const adapter = fileURLToPath(new URL('./adapter.mjs', import.meta.url))
const head = { project: 'werkstatt', commit: 'a'.repeat(40) }
const check = { creator: 'local-ci', context: 'project/verify' }
const report = { ...head, ...check, state: 'success' }

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'orgkit local check-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }))
  const file = join(cwd, 'test report.json')
  const write = (data) => writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
  // Every request crosses a real process boundary with a fresh JS heap.
  function run(fields, path = file) {
    const request = {
      apiVersion: 'orgkit/provider-v1',
      package: 'lab/local-check',
      version: '1.0.0',
      id: 'check',
      ...fields,
    }
    return JSON.parse(
      execFileSync(process.execPath, ['--no-warnings', adapter], {
        cwd,
        input: JSON.stringify(request),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
        env: { SystemRoot: process.env.SystemRoot, ORGKIT_SECRET_REPORT: path },
      }),
    )
  }
  const apply = (revision = head, operationId = randomUUID(), path) =>
    run({ op: 'apply', operationId, inputs: {}, dependencies: { head: revision } }, path)
  const current = () => run({ op: 'invoke', port: 'result', action: 'current', input: {} })
  return { file, write, run, apply, current }
}

function expected(state, revision = head, emit = false) {
  return {
    ok: true,
    outputs: { result: { ...revision, ...check, state } },
    events: emit ? [{ port: 'result', event: 'passed', data: revision }] : [],
    summary: state,
  }
}

test('only an exact local report for the expected project and Git revision can pass', (t) => {
  const { write, apply, run, current } = fixture(t)
  assert.deepEqual(run({ op: 'status' }), { ok: true, healthy: false })
  assert.deepEqual(apply(), expected('missing'))
  for (const data of [
    { ...report, commit: 'f'.repeat(40) },
    { ...report, project: 'other' },
    { ...report, creator: 'wrong' },
    { ...report, context: 'other/check' },
    { ...report, state: 'running' },
    { ...report, state: true },
    { ...report, unexpected: 'private report text' },
    { ...report, creator: undefined },
    '{"state":"failure",' + JSON.stringify(report).slice(1),
    '{',
    ' '.repeat(4097) + JSON.stringify(report),
  ]) {
    write(data)
    assert.deepEqual(apply(), expected('unverified'))
  }
  assert.deepEqual(run({ op: 'status' }), { ok: true, healthy: false, summary: 'unverified' })
  write(report)
  assert.deepEqual(apply(head, randomUUID(), 'test report.json'), expected('unverified'))
  const other = { ...head, project: 'other' }
  write({ ...report, ...other })
  assert.deepEqual(apply(other), expected('unverified', other))
  assert.equal(apply({ ...head, commit: 'xyz' }).ok, false)
  for (const state of ['failure', 'pending']) {
    write({ ...report, state })
    assert.deepEqual(apply(), expected(state))
  }
  write(report)
  assert.deepEqual(current(), { ok: true, output: { ...report, state: 'pending' } })
  assert.deepEqual(apply(), expected('success', head, true))
  assert.deepEqual(current(), { ok: true, output: report })
})

test('operation replay recovers the event, subsequent polls and branch changes preserve deduplication', (t) => {
  const { write, apply, run, current, file } = fixture(t)
  const pendingId = randomUUID(),
    successId = randomUUID()
  write({ ...report, state: 'pending' })
  assert.deepEqual(apply(head, pendingId), expected('pending'))
  write(report)
  assert.deepEqual(apply(head, pendingId), expected('pending'))
  const first = apply(head, successId)
  assert.deepEqual(first, expected('success', head, true))
  rmSync(file)
  assert.deepEqual(apply(head, successId), first)
  assert.deepEqual(apply(), expected('missing'))
  write(report)
  assert.deepEqual(apply(), expected('success'))
  const second = { ...head, commit: 'b'.repeat(64) }
  assert.deepEqual(apply(second), expected('unverified', second))
  write({ ...report, ...second })
  assert.deepEqual(apply(second), expected('success', second, true))
  assert.equal(apply(second, successId).ok, false)
  assert.deepEqual(apply(head, successId), first)
  assert.deepEqual(current(), { ok: true, output: { ...report, ...second } })
  write(report)
  assert.deepEqual(apply(), expected('success'))
  assert.deepEqual(run({ op: 'status' }), { ok: true, healthy: true, summary: 'success' })
  assert.equal(
    run({ op: 'invoke', port: 'result', action: 'current', input: { extra: true } }).ok,
    false,
  )
  assert.equal(run({ op: 'apply', dependencies: { head } }).ok, false)
  assert.deepEqual(run({ op: 'destroy' }), { ok: true })
  assert.deepEqual(run({ op: 'status' }), { ok: true, healthy: false })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), report)
})
