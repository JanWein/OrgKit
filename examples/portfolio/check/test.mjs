// SPDX-License-Identifier: MIT
// Copyright (c) 2026 OrgKit contributors
// Run with Node.js 24 using node --test test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const adapter = fileURLToPath(new URL('./adapter.mjs', import.meta.url))
const head = { project: 'Mobile_v2.4-x', commit: 'a'.repeat(40) }
const check = { creator: 'local-ci', context: 'project/verify' }
const report = { ...head, ...check, state: 'success' }

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'orgkit local check-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5 }))
  const file = join(cwd, 'test report.json')
  const write = (data) =>
    writeFileSync(file, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
  // Every request crosses a real process boundary with a fresh JS heap.
  function run(fields, path = file) {
    const request = {
      apiVersion: 'orgkit/provider-v1',
      package: 'werkstatt/bericht',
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
    '{',
  ]) {
    write(data)
    assert.deepEqual(apply(), expected('unverified'))
  }
  assert.deepEqual(run({ op: 'status' }), { ok: true, healthy: false, summary: 'unverified' })
  write(report)
  const other = { ...head, project: 'other' }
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

test('duplicate fields fail even when escaped or identical', (t) => {
  const { write, apply } = fixture(t)
  const json = JSON.stringify(report)
  for (const prefix of [
    '{"state":"failure",',
    '{"\\u0073tate":"failure",',
    '{"pro\\u006aect":"Mobile_v2.4-x",',
  ]) {
    write(prefix + json.slice(1))
    assert.deepEqual(apply(), expected('unverified'))
  }
  write(json.replace('"state"', '"\\u0073tate"'))
  assert.deepEqual(apply(), expected('success', head, true))
})

test('only an absolute path to a regular UTF-8 file of at most 4096 bytes is accepted', (t) => {
  const { write, apply, file } = fixture(t)
  write(Buffer.from([0xff]))
  assert.deepEqual(apply(), expected('unverified'))
  write(JSON.stringify(report).padEnd(4097))
  assert.deepEqual(apply(), expected('unverified'))
  write(JSON.stringify(report).padEnd(4096))
  for (const path of ['', 'test report.json', dirname(file)]) {
    assert.deepEqual(apply(head, randomUUID(), path), expected('unverified'))
  }
  assert.deepEqual(apply(), expected('success', head, true))
})

test('safe project slugs have separate pass records even for the same commit', (t) => {
  const { write, apply, current } = fixture(t)
  const firstId = randomUUID()
  write(report)
  assert.deepEqual(apply(head, firstId), expected('success', head, true))
  for (const project of ['2' + 'x'.repeat(47), '0']) {
    const revision = { ...head, project }
    write({ ...report, project })
    assert.equal(apply(revision, firstId).ok, false)
    assert.deepEqual(apply(revision), expected('success', revision, true))
    assert.deepEqual(apply(revision), expected('success', revision))
  }
  for (const project of ['', '-bad', '../unsafe', 'x'.repeat(49), 'a b', 'a:one', 5]) {
    write({ ...report, project })
    assert.equal(apply({ ...head, project }).ok, false)
  }
  assert.deepEqual(current(), { ok: true, output: { ...report, project: '0' } })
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
