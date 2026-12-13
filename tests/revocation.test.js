import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { scratch } from './support.js'
import { digest, MAX_BYTES, read, sha, write } from '../core/io.js'
import { cacheSelections, keygen, openCatalog, publicFingerprint } from '../core/registry.js'
import { revoke } from '../core/revocation.js'
import { scaffold } from '../core/setup.js'
import { publishAdapter } from '../core/distribution.js'
import { install } from '../core/ecosystem.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'

async function local(t) {
  const dir = await scratch(t)
  const file = (name) => resolve(dir, name)
  const current = await keygen(file('current'))
  const previous = await keygen(file('previous'))
  const policy = file('policy.json')
  const input = file('request.json')
  const output = file('candidate.json')
  await write(policy, {
    sources: {
      acme: { location: 'unavailable', publicKey: 'current.pub', previousKeys: ['previous.pub'] },
      other: { location: 'unavailable', publicKey: 'not-installed.pub' },
    },
    providers: {},
  })
  const request = {
    namespace: 'acme',
    fingerprint: publicFingerprint(await readFile(current.publicKey)),
    revoked: [sha('test')],
  }
  await write(input, request)
  return { file, current, previous, policy, input, output, request, args: [policy, input, output] }
}

test('revocation limits an installed adapter and a cached component without consulting their registry', async (t) => {
  const base = await scratch(t)
  const { folder, policy, blueprint } = await scaffold('acme/notice', resolve(base, 'publisher'))
  const file = (name) => resolve(folder, name)
  const adapter = await publishAdapter(
    'acme/code',
    '1.0.0',
    file('adapter.mjs'),
    file('registries/acme'),
    file('keys/acme.key'),
  )
  const config = await read(policy)
  config.providers = {}
  config.sources.acme.snapshot = Object.fromEntries(
    [...(await openCatalog(policy)).packages].map(([ref, r]) => [ref, r.sha256]),
  )
  await write(policy, config)
  const installArgs = [policy, 'acme/notice@1.0.0', 'acme/code@1.0.0', file('stage')]
  const preview = await install(...installArgs)
  const { output, grant } = await install(...installArgs, preview.review)
  const root = await read(blueprint)
  const catalog = await openCatalog(output)
  const plan = await compose(catalog, root)
  const state = file('deployment')
  const cache = file('cache')
  await cacheSelections(catalog, plan.lock, cache)
  assert.equal((await runtime(catalog, state).apply(plan)).outputs.value, 'Hello from acme')
  const installed = await read(output)
  const old = sha('older')
  Object.assign(installed.sources.acme, {
    location: 'https://example.org/acme',
    revoked: [old],
    tokenEnv: 'NEVER_SEND',
  })
  await write(output, installed)
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('Network access')
  })
  const input = file('revoke.json')
  const denied = file('deny-adapter.json')
  const request = { namespace: 'acme', fingerprint: grant.origin.signer, revoked: [old, adapter.sha256] }
  await write(input, request)
  const args = [output, input, denied]
  const review = await revoke(...args)
  assert.equal(review.input, sha(await readFile(input)))
  assert.equal(review.previousPolicy, digest(installed))
  assert.deepEqual(review.additions, [adapter.sha256])
  assert.deepEqual(review.alreadyRevoked, [old])
  assert.deepEqual(review.affectedReferences, [{ ref: 'acme/code@1.0.0', sha256: adapter.sha256 }])
  assert.deepEqual(review.affectedGrants, [
    { provider: 'acme/notice', adapter: adapter.sha256, components: [] },
  ])
  assert.doesNotMatch(JSON.stringify(review), /NEVER_SEND|example\.org/)
  assert.equal(existsSync(denied), false)
  await revoke(...args, review.review)
  assert.deepEqual(await read(output), installed)
  const expected = structuredClone(installed)
  expected.sources.acme.revoked.push(adapter.sha256)
  assert.equal(review.nextPolicy, digest(expected))
  assert.deepEqual(await read(denied), expected)
  const restricted = await openCatalog(denied, plan.lock, cache)
  await assert.rejects(compose(restricted, root, {}, plan.lock), /Revoked adapter release/)
  const blocked = runtime(restricted, state)
  assert.equal((await blocked.status())[0].healthy, false)
  await assert.rejects(blocked.destroy(), /Revoked adapter release/)
  const next = file('deny-both.json')
  await write(input, { ...request, revoked: grant.releases })
  const plan2 = await revoke(denied, input, next)
  assert.deepEqual(plan2.affectedGrants, [{ provider: 'acme/notice', components: grant.releases }])
  await revoke(denied, input, next, plan2.review)
  await assert.rejects(openCatalog(next, plan.lock, cache), /Revoked release/)
  assert.equal((await runtime(catalog, state).status())[0].healthy, true)
  assert.equal(fetch.mock.callCount(), 0)
})

test('review binds the operator policy, request bytes, current public key and output path', async (t) => {
  const { file, policy, previous, current, input, output, request, args } = await local(t)
  const { review } = await revoke(...args)
  const original = await read(policy)
  await assert.rejects(revoke(policy, input, file('another.json'), review), /review changed/)
  await assert.rejects(
    revoke(policy, input, resolve(file('elsewhere'), 'candidate.json')),
    /beside original/,
  )
  await assert.rejects(revoke(policy, input, policy), /new policy file/)
  await writeFile(input, JSON.stringify(request))
  await assert.rejects(revoke(...args, review), /review changed/)
  await write(input, request)
  await write(policy, { ...original, traits: {} })
  await assert.rejects(revoke(...args, review), /review changed/)
  await write(policy, original)
  const pub = await readFile(current.publicKey)
  await writeFile(current.publicKey, await readFile(previous.publicKey))
  await assert.rejects(revoke(...args, review), /fingerprint/)
  await writeFile(current.publicKey, pub)
  assert.equal(existsSync(output), false)
  await writeFile(output, 'existing')
  await assert.rejects(revoke(...args, review), /EEXIST/)
  assert.equal(await readFile(output, 'utf8'), 'existing')
  assert.deepEqual(await read(policy), original)
})

test('rejects malformed, ambiguous or oversized requests and a previous key', async (t) => {
  const { input, output, request, previous, args } = await local(t)
  for (const patch of [
    { namespace: 'unassigned' },
    { namespace: 'Acme' },
    { revoked: [] },
    { revoked: [sha('a'), sha('a')] },
    { revoked: [sha('a').toUpperCase()] },
    { revoked: ['too short'] },
    { revoked: Array.from({ length: 513 }, (_, i) => sha(String(i))) },
    { fingerprint: publicFingerprint(await readFile(previous.publicKey)) },
    { fingerprint: request.fingerprint.toUpperCase() },
    { publicKey: 'unexpected.pub' },
    { providers: {} },
  ]) {
    await write(input, { ...request, ...patch })
    await assert.rejects(
      revoke(...args),
      /Invalid revocation|Duplicate revocation|Unknown publisher|fingerprint/,
    )
  }
  await writeFile(input, '{"namespace":"other",' + JSON.stringify(request).slice(1))
  await assert.rejects(revoke(...args), /Invalid revocation/)
  await writeFile(input, ' '.repeat(MAX_BYTES) + JSON.stringify(request))
  await assert.rejects(revoke(...args), /too large/)
  assert.equal(existsSync(output), false)
})

test('a pinned transition permits an offline denial even when the previous key file is gone', async (t) => {
  const { policy, input, output, previous, request, args } = await local(t)
  const config = await read(policy)
  const source = config.sources.acme
  const hash = request.revoked[0]
  delete source.previousKeys
  source.fingerprint = request.fingerprint
  source.snapshot = { 'acme/notice@1.0.0': hash }
  source.transition = {
    publicKey: 'unavailable.pub',
    fingerprint: publicFingerprint(await readFile(previous.publicKey)),
    releases: source.snapshot,
    until: '2099-01-01T00:00:00Z',
  }
  const provider = { file: 'adapter.mjs', runner: 'node', sha256: sha('code') }
  config.providers = {
    'local/notice': { ...provider, packages: ['acme/notice'] },
    'local/other': {
      ...provider,
      packages: ['other/notice'],
      origin: { namespace: 'other', release: hash },
    },
  }
  await write(policy, config)
  const result = await revoke(...args)
  assert.deepEqual(result.affectedGrants, [{ provider: 'local/notice', components: [hash] }])
  await revoke(...args, result.review)
  source.revoked = [hash]
  assert.deepEqual(await read(output), config)
  await write(input, { ...request, fingerprint: source.transition.fingerprint })
  await assert.rejects(revoke(...args), /fingerprint/)
  source.fingerprint = sha('changed')
  await write(policy, config)
  await write(input, request)
  await assert.rejects(revoke(...args), /fingerprint/)
})

test('CLI adds up to 512 unique denials and never truncates the previous list', async (t) => {
  const { file, policy, input, output, request } = await local(t)
  const all = Array.from({ length: 512 }, (_, n) => sha('release-' + n))
  const config = await read(policy)
  config.sources.acme.revoked = all.slice(0, 256)
  await write(policy, config)
  await write(input, { ...request, revoked: all.slice(255) })
  const cli = async (...opts) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          [resolve('bin/orgkit.js'), 'revoke', input, output, '--policy', policy, ...opts],
          { windowsHide: true },
        )
      ).stdout,
    )
  const preview = await cli()
  assert.equal(preview.totalRevoked, 512)
  assert.equal(preview.additions.length, 256)
  assert.equal(existsSync(output), false)
  const done = await cli('--review', preview.review)
  assert.equal(done.written, true)
  assert.equal(done.providerGrantsAdded, 0)
  assert.deepEqual((await read(output)).sources.acme.revoked, all)
  const other = file('extra.json')
  await assert.rejects(revoke(output, input, other), /No additional revocations/)
  await write(input, request)
  await assert.rejects(revoke(output, input, other), /Too many revoked/)
  assert.equal(existsSync(other), false)
})
