// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { runtime } from './checks.mjs'
import { digest, file, parse, read, sha } from './json.mjs'
import { endorse, planFor, reportFor, verify } from './proof.mjs'

const review = {
  component: 'partner/tickets@1.0.0',
  componentDigest: sha('component'),
  inventory: sha('inventory'),
  source: { ref: 'forge/tickets@1.0.0', sha256: sha('source'), signer: sha('publisher') },
  language: 'node',
  entry: 'adapter.mjs',
  actions: [{ port: 'queue', action: 'open', effect: 'write' }],
}
const request = { op: 'invoke', port: 'queue', action: 'open', input: { project: 'private-marker' } }
const suite = {
  cases: [
    {
      id: 'check',
      steps: [
        { id: 'deny', request, reject: true },
        { id: 'create', request: { ...request, delivery: sha('delivery') }, expect: { output: 1 } },
      ],
    },
  ],
}
const settings = {
  suiteDigest: digest(suite),
  contractsDigest: sha('contracts'),
  checker: sha('checker'),
  version: '1.36.0',
}
const plan = planFor(review, suite, settings)
const encode = (text) => Buffer.from(text).toString('base64url')
const header = { alg: 'Ed25519', typ: 'application/vnd.in-toto+json' }

function keys() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    secret: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
    fingerprint: sha(publicKey.export({ type: 'spki', format: 'der' })),
  }
}

// Independently sign exact bytes so an invalid statement still has a valid signature.
function signed(secret, text, protectedText = JSON.stringify(header)) {
  const protectedHeader = encode(protectedText)
  const payload = encode(text)
  const signature = sign(null, Buffer.from(protectedHeader + '.' + payload), secret)
  return { protected: protectedHeader, payload, signature: signature.toString('base64url') }
}

test('approval binds the reviewed intent and evidence identifies the verifier without case values', async () => {
  const { secret, publicKey, fingerprint } = keys()
  const report = reportFor(plan)
  assert.equal(plan.approval, digest(plan.statement))
  assert.equal(report.predicate.environment, 'native')
  assert.deepEqual(
    report.predicate.cases[0].steps.map((s) => [s.id, s.outcome, s.effect]),
    [
      ['deny', 'reject', 'write'],
      ['create', 'accept', 'write'],
    ],
  )
  assert.doesNotMatch(JSON.stringify(report), /private-marker|"delivery"|"output"/)
  const proof = await endorse(runtime, plan, report, secret)
  assert.deepEqual(proof, signed(secret, JSON.stringify(report)))
  assert.deepEqual(await verify(runtime, plan, proof, publicKey.replaceAll('\n', '\r\n')), {
    verified: true,
    verifier: fingerprint,
    approval: plan.approval,
  })
})

test('substituting a verifier, signature, payload or protected header fails verification', async () => {
  const { secret, publicKey } = keys()
  const report = reportFor(plan)
  const proof = await endorse(runtime, plan, report, secret)
  const check = (changed, key = publicKey) => verify(runtime, plan, changed, key)
  await assert.rejects(check(proof, keys().publicKey))
  await assert.rejects(check(proof, publicKey + keys().publicKey), /public key/)
  const altered = Buffer.from(proof.signature, 'base64url')
  altered[0] ^= 1
  await assert.rejects(check({ ...proof, signature: altered.toString('base64url') }))
  await assert.rejects(check({ ...proof, payload: encode(JSON.stringify(report) + ' ') }))
  await assert.rejects(check({ ...proof, signature: proof.signature + '=' }), /canonical/)
  await assert.rejects(check({ ...proof, header: {} }), /flattened JWS/)
  const changed = signed(secret, JSON.stringify(report), JSON.stringify({ ...header, alg: 'EdDSA' }))
  await assert.rejects(check(changed), /Unexpected JWS header/)
})

test('the same signature cannot authorize changed source, contract, adapter or execution pins', async () => {
  const { secret, publicKey } = keys()
  const report = reportFor(plan)
  const proof = await endorse(runtime, plan, report, secret)
  const candidates = [
    ...[
      { componentDigest: sha('other component') },
      { inventory: sha('other handler') },
      { source: { ...review.source, signer: sha('other publisher') } },
      { source: { ...review.source, sha256: sha('other release') } },
      { language: 'python', entry: 'adapter.py' },
    ].map((fields) => planFor({ ...review, ...fields }, suite, settings)),
    ...[
      { contractsDigest: sha('other selections') },
      { suiteDigest: sha('other inputs') },
      { checker: sha('other checker') },
      { version: '1.13.1' },
      { container: 'example/image@sha256:' + sha('image') },
    ].map((fields) => planFor(review, suite, { ...settings, ...fields })),
  ]
  for (const candidate of candidates) {
    assert.notEqual(candidate.approval, plan.approval)
    await assert.rejects(endorse(runtime, candidate, report, secret), /Report differs/)
    await assert.rejects(verify(runtime, candidate, proof, publicKey), /Report differs/)
  }
  const altered = { ...plan, approval: sha('unapproved') }
  await assert.rejects(verify(runtime, altered, proof, publicKey), /Report differs/)
})

test('even a correctly signed report must describe the approved outcomes and exact fields', async () => {
  const { secret, publicKey } = keys()
  for (const edit of [
    (report) => (report.predicate.cases[0].steps[0].outcome = 'accept'),
    (report) => report.predicate.cases[0].steps.reverse(),
    (report) => report.predicate.cases[0].steps.pop(),
    (report) => (report.predicate.extra = 'unexpected'),
    (report) => (report.subject[0].name = 'other/code@1.0.0'),
  ]) {
    const report = structuredClone(reportFor(plan))
    edit(report)
    await assert.rejects(endorse(runtime, plan, report, secret), /Report differs/)
    const proof = signed(secret, JSON.stringify(report))
    await assert.rejects(verify(runtime, plan, proof, publicKey), /Report differs/)
  }
})

test('both endorsement and verification reject expired, future and noncanonical completion times', async () => {
  const { secret, publicKey } = keys()
  for (const date of [
    new Date(Date.now() - 31 * 86400_000).toISOString(),
    new Date(Date.now() + 120_000).toISOString(),
    new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'invalid',
  ]) {
    const report = reportFor(plan, date)
    await assert.rejects(endorse(runtime, plan, report, secret), /completion time/)
    const proof = signed(secret, JSON.stringify(report))
    await assert.rejects(verify(runtime, plan, proof, publicKey), /completion time/)
  }
})

test('duplicate JSON keys in signed headers and statements cannot collapse into an approved value', async () => {
  const { secret, publicKey } = keys()
  const text = JSON.stringify(reportFor(plan))
  const duplicate = text.replace('"outcome":', '"outcome":"accept","outcome":')
  const duplicateHeader = '{"alg":"other",' + JSON.stringify(header).slice(1)
  for (const proof of [signed(secret, duplicate), signed(secret, text, duplicateHeader)]) {
    await assert.rejects(verify(runtime, plan, proof, publicKey), /unique/)
  }
})

test('JSON enforces byte limits, Unicode and safe unique member names without rejecting colons in strings', async () => {
  const sample = { 'a:b': ['https://example.org/', 'a"b:c', '資料', { nested: true }] }
  const bytes = Buffer.from(JSON.stringify(sample))
  assert.deepEqual(parse(bytes, bytes.length), sample)
  assert.throws(() => parse(bytes, bytes.length - 1), /bounded/)
  for (const value of [
    '{"item":{"id":1,"id":2}}',
    '{"id":1,"\\u0069d":2}',
    '{"__proto__":{}}',
    '[{"constructor":true}]',
    '{"prototype":true}',
    '"\\ud800"',
    '1e999',
    '9007199254740992',
    '['.repeat(41) + '0' + ']'.repeat(41),
    Buffer.from([0x22, 0x80, 0x22]),
  ])
    assert.throws(() => parse(value), /bounded UTF-8 JSON/)
  const sampleFile = new URL('./queue.json', import.meta.url)
  const data = await file(sampleFile)
  assert.deepEqual(await read(sampleFile, data.length), parse(data))
  await assert.rejects(file(sampleFile, data.length - 1), /bounded regular file/)
  await assert.rejects(file(new URL('./', import.meta.url)), /bounded regular file/)
})
