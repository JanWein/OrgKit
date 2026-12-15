// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readdir, readFile, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { pretty, read, sha, write } from '../core/io.js'
import { serve } from '../core/studio.js'
import { editions } from './edition-fixture.js'
import { scratch } from './support.js'

const cli = resolve('bin/orgkit.js')
const hidden = /private-edition-|orgkit-test-|recipient\.json|previous\.json|issuer\.pub|offline/
const hash = '0'.repeat(64)
const files = async (dir) => (await readdir(dir, { recursive: true })).sort()

async function run(cwd, args) {
  const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], {
    cwd,
    windowsHide: true,
    timeout: 60000,
  })
  return JSON.parse(stdout)
}

async function rejected(cwd, args, reason = /./) {
  await assert.rejects(run(cwd, args), (e) => {
    assert.equal(e.code, 1)
    assert.equal(e.stdout, '')
    assert.match(e.stderr, reason)
    assert.doesNotMatch(e.stderr, hidden)
    return true
  })
}

async function studio(t, policies) {
  const server = await serve(policies)
  t.after(() => new Promise((done) => server.close(done)))
  const origin = 'http://127.0.0.1:' + server.address().port
  const request = async (url, options) => {
    const response = await fetch(origin + url, options)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const data = await response.json()
    if (!response.ok) {
      assert.deepEqual(Object.keys(data), ['error'])
      assert.equal(typeof data.error, 'string')
      assert.doesNotMatch(data.error, hidden)
    }
    return { status: response.status, data }
  }
  const workspace = await request('/api/workspace')
  assert.deepEqual(workspace, {
    status: 200,
    data: { transferOnly: true, separatePreviousPolicy: !!policies.previousTransferPolicy },
  })
  function upload(candidate, previous) {
    const headers = {
      origin,
      'content-type': 'application/octet-stream',
      'x-orgkit-sha256': candidate.sha256,
      'x-orgkit-bytes': String(candidate.bytes.length),
    }
    if (previous) headers['x-orgkit-previous-sha256'] = previous.sha256
    const body = previous ? Buffer.concat([candidate.bytes, previous.bytes]) : candidate.bytes
    return { method: 'POST', headers, body }
  }
  const post = (options) => request('/api/editions', options)
  const deny = async (options) => assert.ok((await post(options)).status >= 400)
  return { origin, request, upload, post, deny }
}

test('a recipient can compare signed projects in Studio and save the exact reviewed CLI draft', async (t) => {
  const { base, transferPolicy, previousTransferPolicy, first, next } = await editions(t)
  const initial = await files(base)
  const { upload, post, deny } = await studio(t, { transferPolicy, previousTransferPolicy })
  const candidate = [
    'review-transfer',
    'next.json',
    '--sha256',
    next.sha256,
    '--transfer-policy',
    transferPolicy,
  ]
  const args = [
    ...candidate,
    '--from',
    'first.json',
    '--before-sha256',
    first.sha256,
    '--before-policy',
    previousTransferPolicy,
  ]
  const report = await run(base, args)
  assert.equal(report.apiVersion, 'orgkit/edition-review-v1')
  assert.equal(report.previous.root, 'desk/engineering@1.0.0')
  assert.equal(report.previous.sha256, first.sha256)
  assert.equal(report.candidate.root, 'desk/engineering@1.1.0')
  assert.equal(report.candidate.sha256, next.sha256)
  assert.ok(report.changes.warnings.includes('approval-removed'))
  assert.match(report.digest, /^[0-9a-f]{64}$/)
  assert.doesNotMatch(JSON.stringify(report), hidden)
  assert.deepEqual(await post(upload(next, first)), { status: 200, data: report })
  const preview = await post(upload(next))
  assert.equal(preview.status, 200)
  assert.equal(preview.data.previous, undefined)
  assert.equal(preview.data.changes, undefined)
  assert.notEqual(preview.data.digest, report.digest)

  const save = ['--review', report.digest, '--save', 'approved draft.json']
  await rejected(base, [...candidate, ...save])
  const draft = upload(next, first)
  draft.headers['x-orgkit-draft'] = report.digest
  const { status, data } = await post(draft)
  assert.equal(status, 200)
  assert.equal(data.sha256, sha(pretty(data.manifest)))
  assert.equal(data.manifest.kind, 'Blueprint')
  assert.equal(data.manifest.name, 'local/edition')
  assert.deepEqual(data.manifest.nodes, { imported: { use: report.candidate.root } })
  assert.equal(data.manifest.exports.channel, 'imported.channel')
  assert.doesNotMatch(JSON.stringify(data), hidden)
  assert.deepEqual(await files(base), initial)
  const output = resolve(base, save[3])
  assert.deepEqual(await run(base, [...args, ...save]), { output, sha256: data.sha256 })
  if (process.platform !== 'win32') assert.equal((await stat(output)).mode & 0o777, 0o600)
  await rejected(base, [...args, ...save])
  assert.equal(await readFile(output, 'utf8'), pretty(data.manifest))

  // Only the *older* policy loses trust. Both sides must be read again even
  // though the operator requests the unchanged candidate with a valid digest.
  const old = await read(previousTransferPolicy)
  old.sources.desk.revoked = [old.sources.desk.snapshot[report.previous.root]]
  await write(previousTransferPolicy, old)
  await deny(draft)
  await rejected(base, [...args, '--review', report.digest, '--save', 'stale.json'])
  assert.deepEqual(await files(base), [...initial, save[3]].sort())
})

test('transfer commands reject ambiguous options without creating a demo or authoring workspace', async (t) => {
  const base = await scratch(t)
  const trust = ['--transfer-policy', 'trust.json']
  const review = ['review-transfer', 'file.json', '--sha256', hash, ...trust]
  for (const extra of [
    ['--policy', 'local.json'],
    ['--sha256', hash],
    ['--from', 'old.json'],
    ['--before-sha256', hash],
    ['--before-policy', 'old.json'],
    ['--review', hash],
    ['--save', 'draft.json'],
  ])
    await rejected(base, [...review, ...extra], /Use review-transfer/)
  for (const extra of [
    trust,
    ['--state', 'local'],
    ['--policy', 'local.json'],
    ['--port', '65536'],
    ['root.json'],
  ])
    await rejected(base, ['studio', ...trust, ...extra], /Use studio/)
  await rejected(base, ['studio', '--before-policy', 'old.json'], /--before-policy/)
  assert.deepEqual(await files(base), [])
})

test('the isolated Studio accepts only same-origin binary review requests with unambiguous lengths and pins', async (t) => {
  const { base, transferPolicy, policy, root, first, next } = await editions(t)
  const initial = await files(base)
  await assert.rejects(
    studio(t, { transferPolicy, policy, root, state: base }),
    /separate Studio session/,
  )
  const { origin, request, upload, post, deny } = await studio(t, { transferPolicy })
  const payload = upload(next, first)
  const preview = await post(payload)
  assert.equal(preview.status, 200)
  assert.equal(preview.data.previous.sha256, first.sha256)
  const { headers, body } = payload
  // Hold one upload open at the HTTP handshake. No timer or large fixture
  // is needed to exercise the one-review memory limit.
  const pending = httpRequest(origin + '/api/editions', {
    method: 'POST',
    headers: { ...headers, 'content-length': body.length, expect: '100-continue' },
    signal: AbortSignal.timeout(30000),
  })
  const ready = once(pending, 'continue')
  pending.flushHeaders()
  await ready
  const response = once(pending, 'response')
  try {
    assert.equal((await post(payload)).status, 429)
  } finally {
    pending.end(body)
    const [reply] = await response
    assert.deepEqual(await json(reply), preview.data)
  }
  for (const key of [
    'origin',
    'content-type',
    'x-orgkit-sha256',
    'x-orgkit-bytes',
    'x-orgkit-previous-sha256',
  ]) {
    const missing = { ...headers }
    delete missing[key]
    await deny({ ...payload, headers: missing })
  }
  for (const change of [
    { origin: 'https://other.invalid' },
    { 'content-type': 'application/json' },
    { 'content-encoding': 'gzip' },
    { 'x-orgkit-bytes': '0' },
    { 'x-orgkit-bytes': '0' + headers['x-orgkit-bytes'] },
    { 'x-orgkit-bytes': String(32 * 1024 * 1024 + 1) },
    { 'x-orgkit-bytes': String(next.bytes.length + 1) },
    { 'x-orgkit-sha256': first.sha256 },
    { 'x-orgkit-previous-sha256': next.sha256 },
    { 'x-orgkit-draft': hash },
    { 'x-orgkit-draft': 'private-edition-marker' },
  ])
    await deny({ ...payload, headers: { ...headers, ...change } })
  await deny({ ...payload, body: next.bytes })
  await deny({ ...payload, body: body.subarray(0, -1) })
  await deny({ ...payload, body: Buffer.concat([body, Buffer.from('\n')]) })
  assert.ok((await request('/api/editions')).status >= 400)
  for (const action of ['apply', 'plan', 'status', 'search', 'design', 'reviewupdate']) {
    const reply = await request('/api/' + action, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(reply.status, 404)
  }
  assert.deepEqual(await files(base), initial)
})

test('team parts retain parent ports and require fresh signatures, grant-free trust and a matching draft review', async (t) => {
  const { base, transferPolicy, part, nextPart } = await editions(t)
  const initial = await files(base)
  const { upload, post, deny } = await studio(t, { transferPolicy })
  const preview = await post(upload(nextPart, part))
  assert.equal(preview.status, 200)
  const { candidate, digest } = preview.data
  assert.equal(candidate.part, true)
  assert.equal(candidate.parentPorts.head.ref, 'forge/revision@1.0.0')
  assert.doesNotMatch(JSON.stringify(preview.data), hidden)
  const draft = upload(nextPart, part)
  draft.headers['x-orgkit-draft'] = digest
  const result = await post(draft)
  assert.equal(result.status, 200)
  assert.equal(result.data.manifest.nodes.imported.use, 'desk/triage@1.1.0')
  assert.equal(result.data.manifest.nodes.imported.bindings.head, '$parent.head')
  assert.equal(result.data.manifest.requires.head, candidate.parentPorts.head.ref)
  const stale = upload(part, nextPart)
  stale.headers['x-orgkit-draft'] = digest
  await deny(stale)

  // Even a freshly recomputed file hash cannot repair a changed signature.
  const doc = JSON.parse(nextPart.bytes)
  doc.records[0].entry.signature = doc.records[1].entry.signature
  const bytes = Buffer.from(JSON.stringify(doc) + '\n')
  const tampered = { bytes, sha256: sha(bytes) }
  await deny(upload(tampered, part))
  await deny(upload(nextPart, tampered))
  const policy = await read(transferPolicy)
  policy.sources.desk.expires = '2099-01-01T00:00:00Z'
  await write(transferPolicy, policy)
  await deny(draft)
  const revised = await post(upload(nextPart, part))
  assert.equal(revised.status, 200)
  assert.notEqual(revised.data.digest, digest)
  policy.providers['forge/local'] = {
    runner: 'node',
    file: 'private-edition-provider.mjs',
    sha256: hash,
    packages: ['forge/matrix'],
    actions: [],
  }
  await write(transferPolicy, policy)
  await assert.rejects(studio(t, { transferPolicy }), /no provider grants/)
  draft.headers['x-orgkit-draft'] = revised.data.digest
  await deny(draft)
  await deny(upload(nextPart))
  await rejected(base, [
    'review-transfer',
    'next-part.json',
    '--sha256',
    nextPart.sha256,
    '--transfer-policy',
    transferPolicy,
  ])
  assert.deepEqual(await files(base), initial)
})
