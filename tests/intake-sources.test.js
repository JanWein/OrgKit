import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { adapterMappings, intakePolicy, intakeSources } from '../core/intake-sources.js'
import { MAX_BYTES, write } from '../core/io.js'
import { keygen, publicFingerprint } from '../core/registry.js'
import { scratch } from './support.js'

const apiVersion = 'orgkit/intake-v1'
const fingerprint = 'a'.repeat(64)
const digest = 'b'.repeat(64)
const listing = 'c'.repeat(64)
const ref = 'tools/git@1.2.3'
const snapshot = { [ref]: digest }
const expires = '2000-01-01T00:00:00Z'
const mirror = { location: '../local registry', fingerprint }
const sourceFile = (tools) => ({ apiVersion, publishers: { tools } })
const policyFile = (tools) => ({ sources: { tools }, providers: {} })

test('operator intake preserves pins, expired sources and relative paths without contacting registries', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'sources.json')
  await write(file, { apiVersion, publishers: {} })
  assert.deepEqual(await intakeSources(file), { base, sources: {}, adapters: {} })
  const publishers = {
    tools: { ...mirror, listing, snapshot, revoked: [listing], expires },
    teams: { location: 'https://registry.example/repo', fingerprint, tokenEnv: 'NO_TOKEN_REQUIRED' },
    local: { location: 'http://127.0.0.1:1234', fingerprint },
    loopback: { location: 'http://[::1]:3000/', fingerprint },
    machine: { location: 'http://localhost', fingerprint },
  }
  const adapters = { 'tools/source': 'runtime/driver@0.1.0' }
  await write(file, { apiVersion, publishers, adapters })
  assert.deepEqual(await intakeSources(file), { base, sources: publishers, adapters })
  await assert.rejects(intakePolicy(file), /Operator policy/)
})

test('operator inputs are strict, bounded and reject ambiguous approvals', async (t) => {
  const file = resolve(await scratch(t), 'sources.json')
  for (const change of [
    { publicKey: 'key.pub' },
    { previousKeys: [] },
    { transition: {} },
    { extra: true },
    { fingerprint: 'bad' },
    { listing: listing.toUpperCase() },
    { expires: 'invalid date' },
    { snapshot: {} },
    { snapshot: { 'other/git@1.0.0': digest } },
    { revoked: [digest, digest] },
    { tokenEnv: 'LOCAL_TOKEN' },
  ]) {
    await write(file, sourceFile({ ...mirror, ...change }))
    await assert.rejects(intakeSources(file))
  }
  const publishers = Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['ns' + i, mirror]))
  await write(file, { apiVersion, publishers })
  await assert.rejects(intakeSources(file))
  const adapters = Object.fromEntries(Array.from({ length: 256 }, (_, i) => ['tools/a' + i, ref]))
  assert(adapterMappings.safeParse(adapters).success)
  for (const invalid of [
    { ...adapters, 'tools/extra': ref },
    { bad: ref },
    { 'tools/git': 'tools/git@^1.0.0' },
  ]) {
    await write(file, { ...sourceFile(mirror), adapters: invalid })
    await assert.rejects(intakeSources(file))
  }
  for (const load of [intakeSources, intakePolicy]) {
    await writeFile(file, '{"tools":{}, "too\\u006cs":{}}')
    await assert.rejects(load(file), /Duplicate key/)
    await writeFile(file, Buffer.alloc(MAX_BYTES + 1))
    await assert.rejects(load(file), /too large/)
  }
})

test('registry locations reject credentials, insecure transport and ambiguous URL spellings', async (t) => {
  const file = resolve(await scratch(t), 'sources.json')
  for (const location of [
    'https://user:password@example.org',
    'https://@example.org',
    'http://example.org',
    'http://127.1',
    'https://host/path?',
    'https://host/#',
    'https://host/../other',
    'https://host/%2fregistry',
    'https:/host',
    'https:\\\\host',
    ' //host',
    '//host',
    '\\\\host\\share',
    'file:///path',
    'ftp://host',
  ]) {
    await write(file, sourceFile({ location, fingerprint }))
    await assert.rejects(intakeSources(file), /Invalid intake registry/)
    await write(file, policyFile({ location, publicKey: 'unused.pub' }))
    await assert.rejects(intakePolicy(file), /Invalid intake registry/)
  }
  await write(file, policyFile({ ...mirror, publicKey: '\\\\host\\key.pub' }))
  await assert.rejects(intakePolicy(file), /local publisher key/)
})

test('existing policies contribute only their active key and publisher restrictions', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'policy.json')
  const { publicKey } = await keygen(resolve(base, 'active'))
  const fingerprint = publicFingerprint(await readFile(publicKey))
  const source = { location: './registry', expires, revoked: [listing], snapshot }
  const transition = {
    publicKey: 'old.pub',
    fingerprint: digest,
    until: '2099-01-01T00:00:00Z',
    releases: snapshot,
  }
  for (const history of [{ previousKeys: ['old.pub'] }, { transition, fingerprint }]) {
    const policy = policyFile({ ...source, ...history, publicKey: 'active.pub' })
    policy.providers['tools/git'] = {
      file: 'missing.mjs',
      runner: 'node',
      sha256: digest,
      packages: ['tools/git'],
    }
    await write(file, policy)
    assert.deepEqual(await intakePolicy(file), {
      base,
      sources: { tools: { ...source, fingerprint } },
      adapters: {},
    })
    await assert.rejects(intakeSources(file), /Invalid intake configuration/)
  }
  await write(file, policyFile({ ...mirror, publicKey: 'active.pub' }))
  await assert.rejects(intakePolicy(file), /approved fingerprint/)
  await write(file, policyFile({ ...source, publicKey: 'active.key' }))
  await assert.rejects(intakePolicy(file), /public key/)
})

test('revocation baseline merges into both inputs and fails closed before intake', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'operator.json')
  const baseline = resolve(base, 'baseline.json')
  const previous = process.env.ORGKIT_REVOCATIONS
  t.after(() => {
    if (previous === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = previous
  })
  process.env.ORGKIT_REVOCATIONS = baseline
  await write(file, { apiVersion, publishers: {} })
  await assert.rejects(intakeSources(file), /Missing revocation baseline/)
  const { publicKey } = await keygen(resolve(base, 'active'))
  const fingerprint = publicFingerprint(await readFile(publicKey))
  const source = { ...mirror, fingerprint, revoked: [digest] }
  const configure = (fingerprint) =>
    write(baseline, {
      apiVersion: 'orgkit/revocations-v1',
      publishers: [{ namespace: 'tools', fingerprint, revoked: [digest, listing] }],
    })
  for (const [load, value] of [
    [intakeSources, sourceFile(source)],
    [intakePolicy, policyFile({ ...source, publicKey: 'active.pub' })],
  ]) {
    await write(file, value)
    await configure(fingerprint)
    assert.deepEqual((await load(file)).sources.tools.revoked, [digest, listing])
    await configure(digest)
    await assert.rejects(load(file), /baseline fingerprint mismatch/)
  }
})
