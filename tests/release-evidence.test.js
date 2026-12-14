import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, evidence, exercise, reviewStatement } from '../core/behavior.js'
import { bundle, install } from '../core/ecosystem.js'
import { digest, read, write } from '../core/io.js'
import { executionPin, keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const profile = 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1'
const provider = 'atlas/directory'
const component = 'atlas/contact-list@1.0.0'
const contract = 'atlas/contacts@1.0.0'
const release = 'tools/directory@1.0.0'
const releases = { [provider]: release }

async function identity(prefix) {
  const keys = await keygen(prefix)
  return { ...keys, fingerprint: publicFingerprint(await readFile(keys.publicKey)) }
}

async function setup(t) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const atlas = await identity(file('atlas'))
  const tools = await identity(file('tools'))
  const reviewer = await identity(file('assessor'))
  const list = await read(resolve(examples, 'packages/atlas/contact-list-1.0.0.json'))
  const contacts = await read(resolve(examples, 'packages/atlas/contacts-1.0.0.json'))
  list.inputs.properties.view = { type: 'string', enum: ['all'] }
  contacts.actions.search.effect = 'read'
  const expected = list.inputs.properties.records.default
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [
      {
        id: 'one-contact',
        inputs: { mode: { $fixture: 'view' } },
        expected,
        events: [],
        reads: [{ action: 'search', input: { query: { $fixture: 'query' } }, expected }],
      },
    ],
  }
  contacts.metadata['orgkit.behavior'] = suite
  for (const manifest of [list, contacts]) await publish(manifest, file('catalog'), atlas.privateKey)

  // A second entry with identical bytes retains the same inventory and execution pin.
  await mkdir(file('build'))
  for (const entry of ['main.mjs', 'other.mjs'])
    await copyFile(resolve(examples, 'providers/directory.mjs'), file('build/' + entry))
  await write(file('build.json'), {
    entry: 'main.mjs',
    source: 'https://example.org/tools',
    revision: 'abc123',
    builder: 'fixture',
    license: 'MIT',
  })
  const adapter = await bundle(
    'tools/directory',
    '1.0.0',
    file('build'),
    file('adapters'),
    tools.privateKey,
    undefined,
    file('build.json'),
  )
  const recipient = file('recipient.json')
  const sources = {
    atlas: { location: 'catalog', publicKey: atlas.publicKey, fingerprint: atlas.fingerprint },
    tools: { location: 'adapters', publicKey: tools.publicKey, fingerprint: tools.fingerprint },
  }
  await write(recipient, { sources, providers: {} })
  const args = [recipient, component, release, file('install')]
  const { output: policy } = await install(...args, (await install(...args)).review)
  const config = await read(policy)
  const action = 'atlas/contacts#search'
  Object.assign(config.providers[provider], { actions: [action], readOnly: [action] })
  await write(policy, config)
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'test/directory',
    version: '1.0.0',
    kind: 'Blueprint',
    title: 'Check contacts',
    inputs: { type: 'object', properties: { mode: { type: 'string' } }, additionalProperties: false },
    nodes: { list: { use: component, inputs: { view: { $input: 'mode' } } } },
    provides: { contacts: contract },
    exports: { contacts: 'list.contacts' },
  }
  const harness = { root, port: 'contacts', fixtures: { query: 'robin@example.org', view: 'all' } }
  const options = { ...harness, policy, releases }
  const reviewed = { ...options, policy: recipient }
  const run = { ...options, directory: file('observations') }
  const before = await Promise.all([readFile(policy), readFile(recipient)])
  const report = await exercise(run)
  const preview = await reviewStatement(report, reviewed)
  assert.equal(preview.scope, 'catalog')
  assert.equal(preview.review, digest(report))
  assert.equal(preview.executed, false)
  assert.equal(preview.executionPinsChecked, false)
  assert.equal(preview.signed, false)
  const envelope = await endorse(report, reviewer.privateKey, preview.review)
  const verify = (options, extra = {}) =>
    evidence(envelope, reviewer.publicKey, { ...options, reviewer: reviewer.fingerprint, ...extra })
  const catalog = { ...reviewed, catalogOnly: true }
  return {
    file,
    atlas,
    tools,
    reviewer,
    adapter,
    recipient,
    config,
    sources,
    suite,
    options,
    reviewed,
    before,
    report,
    preview,
    verify,
    catalog,
    envelope,
  }
}

test('A recipient verifies the reviewed suite and both publishers without granting or executing an adapter', async (t) => {
  const {
    atlas,
    tools,
    reviewer,
    recipient,
    options,
    suite,
    before,
    report,
    preview,
    verify,
    catalog,
    envelope,
  } = await setup(t)
  assert.equal(report.predicateType, profile)
  assert.equal(report.predicate.suite, digest(suite))
  assert.equal(report.predicate.cases[0].reads, 1)
  assert.equal(report.predicate.cases[0].events, 0)
  const { packages } = await openCatalog(recipient)
  const names = [component, contract, release].sort()
  assert.deepEqual(
    report.subject,
    names.map((name) => ({ name, digest: { sha256: packages.get(name).sha256 } })),
  )
  assert.deepEqual(
    report.predicate.publishers,
    names.map((name) => ({ name, signer: name === release ? tools.fingerprint : atlas.fingerprint })),
  )
  assert.deepEqual(report.predicate.adapters, [{ provider, release, runner: 'node' }])
  for (const [scope, request] of [
    ['installation', options],
    ['catalog', catalog],
  ]) {
    const result = await verify(request)
    assert.equal(result.verified, true)
    assert.equal(result.scope, scope)
    assert.equal(result.review, preview.review)
    assert.equal(result.verifier, reviewer.fingerprint)
    assert.equal(result.executionPinsChecked, scope === 'installation')
    assert.equal(result.executed, false)
    assert.deepEqual(result.predicate, report.predicate)
    assert.doesNotMatch(
      JSON.stringify(result),
      /robin@example|Robin Bell|main\.mjs|\.pub|PRIVATE KEY|orgkit-test-/i,
    )
  }
  assert.deepEqual(await Promise.all([readFile(options.policy), readFile(recipient)]), before)
  assert.deepEqual((await read(recipient)).providers, {})
  await assert.rejects(verify(catalog, { catalogOnly: false }), /Installed adapter/)
  await assert.rejects(verify(catalog, { reviewer: '0'.repeat(64) }), /fingerprint/)
  await assert.rejects(evidence(envelope, reviewer.publicKey, catalog), /fingerprint/)
  await assert.rejects(
    verify(catalog, { fixtures: { ...options.fixtures, query: 'changed' } }),
    /differs/,
  )
  // The harness accepts all strings. The child accepts only "all".
  const fixtures = { ...options.fixtures, view: 'missing' }
  await assert.rejects(
    reviewStatement(
      { ...report, predicate: { ...report.predicate, fixtures: digest(fixtures) } },
      { ...catalog, fixtures },
    ),
    /allowed values/,
  )
  await assert.rejects(endorse(report, reviewer.privateKey), /Review the exact/)
  const changed = structuredClone(report)
  changed.predicate.suite = '0'.repeat(64)
  await assert.rejects(reviewStatement(changed, { ...options, policy: recipient }), /differs/)
  await assert.rejects(endorse(changed, reviewer.privateKey, preview.review), /Review the exact/)
  for (const publisher of [atlas, tools]) {
    await assert.rejects(endorse(report, publisher.privateKey, preview.review), /distinct/)
    // Verify the same boundary independently for a valid external signature.
    const bytes = Buffer.from(envelope.protected + '.' + envelope.payload)
    const signature = sign(null, bytes, await readFile(publisher.privateKey)).toString('base64url')
    await assert.rejects(
      evidence({ ...envelope, signature }, publisher.publicKey, {
        ...catalog,
        reviewer: publisher.fingerprint,
      }),
      /distinct/,
    )
  }
})

test('Unchanged manifest bytes under a replacement key require new evidence and retired trust fails closed', async (t) => {
  const { file, recipient, tools, adapter, sources, report, reviewed, catalog, verify } = await setup(t)
  const record = (await openCatalog(recipient)).packages.get(release)
  const next = await identity(file('replacement'))
  const signed = await publish(record.manifest, file('replacement'), next.privateKey)
  assert.equal(signed.sha256, adapter.sha256)
  assert.notEqual(signed.signature, adapter.signature)
  const policy = file('rotation.json')
  const transition = {
    publicKey: tools.publicKey,
    fingerprint: tools.fingerprint,
    until: '2099-01-01T00:00:00Z',
    releases: { [release]: adapter.sha256 },
  }
  const source = {
    ...sources.tools,
    publicKey: next.publicKey,
    fingerprint: next.fingerprint,
    snapshot: transition.releases,
  }
  const trust = (override) =>
    write(policy, { sources: { ...sources, tools: { ...source, ...override } }, providers: {} })
  await trust({ transition })
  assert.equal((await verify(catalog, { policy })).verified, true)
  await trust({ transition: { ...transition, until: '2000-01-01T00:00:00Z' } })
  await assert.rejects(verify(catalog, { policy }), /Untrusted signature/)
  await trust({ location: 'replacement' })
  const current = (await openCatalog(policy)).packages.get(release)
  assert.equal(current.sha256, record.sha256)
  assert.notEqual(current.signer, record.signer)
  await assert.rejects(reviewStatement(report, { ...reviewed, policy }), /differs/)
  await assert.rejects(verify(catalog, { policy }), /differs/)
  await trust({ transition, revoked: [adapter.sha256] })
  await assert.rejects(verify(catalog, { policy }))
})

test('Installation verification checks origin, runner and entry even when the execution pin is unchanged', async (t) => {
  const { file, config, options, verify } = await setup(t)
  const grant = config.providers[provider]
  const policy = file('changed.json')
  const directory = file('must-not-run')
  for (const edit of [
    { origin: { ...grant.origin, release: '0'.repeat(64) } },
    { runner: 'python' },
    { file: resolve(grant.inventoryRoot, 'other.mjs') },
    { readOnly: [] },
  ]) {
    const replacement = { ...grant, ...edit }
    assert.equal(executionPin(replacement), executionPin(grant))
    await write(policy, { ...config, providers: { [provider]: replacement } })
    const error = edit.readOnly ? /read-only/ : /Installed adapter/
    await assert.rejects(verify(options, { policy }), error)
    await assert.rejects(exercise({ ...options, policy, directory }), error)
    assert.equal(existsSync(directory), false)
  }
})

test('The legacy statement remains valid only for its original installed verification mode', async (t) => {
  const { file, options, reviewer, catalog, report, envelope: current } = await setup(t)
  const legacy = {
    policy: options.policy,
    root: options.root,
    port: options.port,
    fixtures: options.fixtures,
  }
  const old = await exercise({ ...legacy, directory: file('legacy') })
  const envelope = await endorse(old, reviewer.privateKey)
  assert.equal((await evidence(envelope, reviewer.publicKey, legacy)).verified, true)
  await assert.rejects(reviewStatement(old, options))
  await assert.rejects(
    evidence(envelope, reviewer.publicKey, { ...catalog, reviewer: reviewer.fingerprint }),
  )
  await assert.rejects(evidence(current, reviewer.publicKey, legacy))
  assert.notEqual(old.predicateType, report.predicateType)
})

test('Endorsement requires a consistent release statement even when given its exact digest', async (t) => {
  const { report, reviewer, options, catalog, preview } = await setup(t)
  for (const edit of [
    ({ subject }) => subject.reverse(),
    ({ predicate: p }) => p.publishers.reverse(),
    ({ predicate: p }) => (p.contract = 'atlas/unknown@1.2.3'),
    ({ predicate: p }) => (p.adapters[0].release = p.contract),
    ({ predicate: p }) =>
      p.adapters.push({ ...p.adapters[0], provider: 'tools/extra', runner: 'python' }),
    ({ predicate: p }) => p.adapters.push({ ...p.adapters[0] }),
    ({ predicate: p }) => p.cases.push({ ...p.cases[0] }),
    ({ predicate: p }) => (p.completed = '2000-01-01T00:00:00.000Z'),
    ({ predicate: p }) => (p.completed = new Date(Date.now() + 3600000).toISOString()),
    ({ predicate: p }) => (p.completed = p.completed.replace(/\.\d{3}Z$/, 'Z')),
    ({ predicate: p, subject }) =>
      (p.publishers[0].name = subject[0].name = 'atlas/contact-list@01.0.0'),
  ]) {
    const changed = structuredClone(report)
    edit(changed)
    await assert.rejects(endorse(changed, reviewer.privateKey, digest(changed)))
  }
  const changed = structuredClone(report)
  changed.predicate.cases[0].lock = '0'.repeat(64)
  const review = await reviewStatement(changed, catalog)
  assert.notEqual(review.review, preview.review)
  const proof = await endorse(changed, reviewer.privateKey, review.review)
  const check = (opts) =>
    evidence(proof, reviewer.publicKey, { ...opts, reviewer: reviewer.fingerprint })
  assert.equal((await check(catalog)).executionPinsChecked, false)
  await assert.rejects(check(options), /execution pins/)
})

test('Both readers require an unambiguous JWS even with a valid signature', async (t) => {
  const { envelope, reviewer, catalog, report, file } = await setup(t)
  const { signature } = envelope
  const key = await readFile(reviewer.privateKey)
  const check = (proof, pub = reviewer.publicKey) =>
    evidence(proof, pub, { ...catalog, reviewer: reviewer.fingerprint })
  const head = Buffer.from(envelope.protected, 'base64url').toString()
  const payload = JSON.stringify(report)
  function signed(header, body) {
    const h = Buffer.from(header).toString('base64url'),
      p = Buffer.from(body).toString('base64url')
    return {
      protected: h,
      payload: p,
      signature: sign(null, Buffer.from(h + '.' + p), key).toString('base64url'),
    }
  }
  assert.deepEqual(signed(head, payload), envelope)
  for (const invalid of [
    head + ' ',
    head.replace('Ed25519', 'EdDSA'),
    '{"alg":"none",' + head.slice(1),
  ]) {
    await assert.rejects(check(signed(invalid, payload)), /header/)
  }
  for (const invalid of [payload + '\n', '{"predicateType":"other",' + payload.slice(1)]) {
    await assert.rejects(check(signed(head, invalid)), /compact/)
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const alias = signature.slice(0, -1) + alphabet[alphabet.indexOf(signature.at(-1)) + 1]
  assert.deepEqual(Buffer.from(alias, 'base64url'), Buffer.from(signature, 'base64url'))
  await assert.rejects(check({ ...envelope, signature: alias }), /Noncanonical/)
  const pem = await readFile(reviewer.publicKey, 'utf8')
  const alternate = file('alternate.pub')
  await writeFile(alternate, pem.trimEnd())
  await assert.rejects(check(envelope, alternate), /SPKI/)
  await writeFile(alternate, pem.replace(/\r?\n/g, '\r\n'))
  assert.equal((await check(envelope, alternate)).verified, true)
})
