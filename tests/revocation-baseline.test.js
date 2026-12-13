import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { link, readFile, symlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { scratch } from './support.js'
import { checkRevocations, recordRevocations } from '../core/baseline.js'
import { cacheSelections, keygen, openCatalog, publicFingerprint } from '../core/registry.js'
import { pretty, read, sha, write } from '../core/io.js'
import { scaffold } from '../core/setup.js'
import { compose } from '../core/compose.js'

async function local(t) {
  const saved = process.env.ORGKIT_REVOCATIONS
  delete process.env.ORGKIT_REVOCATIONS
  t.after(() => {
    if (saved === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = saved
  })
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const { policy, blueprint } = await scaffold('team/ticket', file('publisher'))
  const catalog = await openCatalog(policy)
  const { signer, sha256 } = catalog.packages.get('team/ticket@1.0.0')
  const request = { namespace: 'team', fingerprint: signer, revoked: [sha256] }
  const notice = file('notice.json')
  await write(notice, request)
  const baseline = file('denied.json')
  const record = (review) => recordRevocations(policy, notice, baseline, review)
  const commit = async () => record((await record()).review)
  return { file, policy, blueprint, catalog, request, notice, baseline, record, commit }
}

test('a cumulative baseline survives restoring a stale policy and cached deployment', async (t) => {
  const { file, policy, blueprint, catalog, request, notice, baseline, record, commit } = await local(t)
  const { lock } = await compose(catalog, await read(blueprint))
  const cache = file('cache')
  await cacheSelections(catalog, lock, cache)
  const first = request.revoked[0]
  const prior = sha('already denied in policy')
  const current = await read(policy)
  const stale = file('publisher/restored.json')
  await write(stale, current)
  current.sources.team.revoked = [prior]
  await write(policy, current)
  const original = await readFile(policy)
  const plan = await record()
  assert.equal(plan.initializing, true)
  assert.equal(plan.input, sha(await readFile(notice)))
  assert.equal(existsSync(baseline), false)
  await record(plan.review)
  await assert.rejects(record(), /No additional revocations/)
  const extra = sha('next release')
  await write(notice, { ...request, revoked: [first, extra] })
  await commit()
  assert.deepEqual(await readFile(policy), original)
  const bytes = await readFile(baseline, 'utf8')
  const stored = await read(baseline)
  assert.equal(bytes, pretty(stored))
  assert.equal(stored.apiVersion, 'orgkit/revocations-v1')
  assert.deepEqual(stored.publishers[0].revoked.slice().sort(), [first, prior, extra].sort())
  process.env.ORGKIT_REVOCATIONS = baseline
  const result = await checkRevocations(policy)
  assert.equal(result.sha256, sha(bytes))
  assert.equal(result.publishers.length, 1)
  assert.equal(result.publishers[0].fingerprint, request.fingerprint)
  assert.deepEqual(result.publishers[0].revoked, stored.publishers[0].revoked)
  assert.deepEqual(result.publishers[0].missingFromPolicy.sort(), [first, extra].sort())
  assert.deepEqual(
    (await checkRevocations(stale)).publishers[0].missingFromPolicy.sort(),
    [first, prior, extra].sort(),
  )
  const filtered = await openCatalog(stale)
  assert.equal(filtered.packages.has('team/ticket@1.0.0'), false)
  assert.equal(filtered.packages.has('team/ticket-value@1.0.0'), true)
  await assert.rejects(openCatalog(stale, lock, cache), /revoked/i)
  assert.equal((await read(stale)).sources.team.revoked, undefined)
})

test('a separate publisher update invalidates an earlier review and retains both namespaces', async (t) => {
  const { file, policy, notice, baseline, record, commit } = await local(t)
  const other = await scaffold('other/inbox', file('other'))
  const input = file('other.json')
  const denied = {
    namespace: 'other',
    fingerprint: publicFingerprint(await readFile(file('other/keys/other.pub'))),
    revoked: [sha('other')],
  }
  await write(input, denied)
  const args = [other.policy, input, baseline]
  await recordRevocations(...args, (await recordRevocations(...args)).review)
  const initial = await record()
  denied.revoked.push(sha('other update'))
  await write(input, denied)
  await recordRevocations(...args, (await recordRevocations(...args)).review)
  const original = await readFile(baseline)
  await assert.rejects(record(initial.review), /review/i)
  assert.deepEqual(await readFile(baseline), original)
  process.env.ORGKIT_REVOCATIONS = baseline
  assert.deepEqual((await checkRevocations(policy)).publishers, [])
  assert.deepEqual((await checkRevocations(policy)).unusedNamespaces, ['other'])
  assert.equal((await openCatalog(policy)).packages.size, 3)
  const guarded = await read(policy)
  guarded.providers['team/ticket'].packages.push('other/inbox')
  const incomplete = file('publisher/incomplete.json')
  await write(incomplete, guarded)
  await assert.rejects(openCatalog(incomplete), /Missing guarded publisher other/)
  const pending = await record()
  const raw = await readFile(notice)
  await writeFile(notice, JSON.stringify(await read(notice)))
  await assert.rejects(record(pending.review), /review/i)
  await writeFile(notice, raw)
  await commit()
  const rows = (await read(baseline)).publishers
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows
      .find((r) => r.namespace === 'other')
      .revoked.slice()
      .sort(),
    denied.revoked.sort(),
  )
  assert.deepEqual(
    (await checkRevocations(policy)).publishers.map((p) => p.namespace),
    ['team'],
  )
  assert.deepEqual(
    (await checkRevocations(other.policy)).publishers.map((p) => p.namespace),
    ['other'],
  )
})

test('enforcement fails closed for missing, ambiguous or mismatched baselines and old signing keys', async (t) => {
  const { file, policy, notice, request, baseline, commit, record } = await local(t)
  const other = await keygen(file('retired'))
  const retired = publicFingerprint(await readFile(other.publicKey))
  const config = await read(policy)
  config.sources.team.previousKeys = [other.publicKey]
  await write(policy, config)
  await write(notice, { ...request, fingerprint: retired })
  await assert.rejects(record(), /fingerprint|publisher key/i)
  await write(notice, request)
  assert.equal((await record()).requiresKeyRetirement, true)
  await commit()
  const stored = await read(baseline)
  const stale = { ...request, fingerprint: retired }
  process.env.ORGKIT_REVOCATIONS = file('missing.json')
  await assert.rejects(openCatalog(policy), /Missing revocation baseline/)
  process.env.ORGKIT_REVOCATIONS = baseline
  await assert.rejects(openCatalog(policy), /Retire unbounded/)
  delete config.sources.team.previousKeys
  await write(policy, config)
  assert.equal((await openCatalog(policy)).packages.size, 2)
  for (const [rows, expected] of [
    [[stale], /fingerprint mismatch/],
    [[request, request], /Duplicate baseline publisher/],
    [[{ ...request, revoked: ['bad'] }], /Invalid revocation baseline/],
    [[{ ...request, revoked: [...request.revoked, ...request.revoked] }], /Duplicate baseline digest/],
  ]) {
    await write(baseline, { ...stored, publishers: rows })
    await assert.rejects(openCatalog(policy), expected)
    await assert.rejects(checkRevocations(policy), expected)
  }
  await writeFile(baseline, JSON.stringify(stored))
  await assert.rejects(openCatalog(policy), /Invalid revocation baseline/)
  await write(baseline, stored)
  await writeFile(file('publisher/keys/team.pub'), await readFile(other.publicKey))
  await assert.rejects(checkRevocations(policy), /fingerprint|publisher key/i)
  await assert.rejects(openCatalog(policy), /fingerprint|publisher key/i)
})

test('a deliberate key change requires the exact outgoing fingerprint and preserves every denial', async (t) => {
  const { file, policy, notice, request, baseline, commit } = await local(t)
  await commit()
  const before = await readFile(baseline)
  const next = await scaffold('team/ticket', file('next'))
  const fingerprint = publicFingerprint(await readFile(file('next/keys/team.pub')))
  const config = await read(next.policy)
  const additional = sha('operator denial')
  config.sources.team.revoked = [additional]
  await write(next.policy, config)
  const fresh = sha('new release')
  await write(notice, { ...request, fingerprint, revoked: [fresh] })
  const change = (previousKey, review) =>
    recordRevocations(next.policy, notice, baseline, review, previousKey)
  process.env.ORGKIT_REVOCATIONS = baseline
  await assert.rejects(openCatalog(next.policy), /fingerprint mismatch/)
  await assert.rejects(change(), /outgoing baseline fingerprint/)
  const plan = await change(request.fingerprint)
  assert.equal(plan.previousBaseline, sha(before))
  assert.equal(plan.previousKey, request.fingerprint)
  await assert.rejects(change(fingerprint, plan.review), /outgoing baseline fingerprint/)
  assert.deepEqual(await readFile(baseline), before)
  await change(request.fingerprint, plan.review)
  const result = await checkRevocations(next.policy)
  assert.equal(result.sha256, plan.sha256)
  assert.equal(result.publishers[0].fingerprint, fingerprint)
  assert.deepEqual(result.publishers[0].revoked.sort(), [...request.revoked, additional, fresh].sort())
  // The replacement registry has the same component bytes under its own new signer.
  assert.equal((await openCatalog(next.policy)).packages.has('team/ticket@1.0.0'), false)
  await assert.rejects(openCatalog(policy), /fingerprint mismatch/)
})

test('baseline path aliases and an overflowing union never replace existing files', async (t) => {
  const { file, policy, notice, request, baseline, commit, record } = await local(t)
  for (const target of [policy, notice])
    await assert.rejects(recordRevocations(policy, notice, target), /separate baseline file/)
  await assert.rejects(
    recordRevocations(policy, notice, 'relative.json'),
    /absolute revocation baseline path/,
  )
  if (process.platform === 'win32') {
    for (const value of ['/operator/baseline.json', '\\operator\\baseline.json'])
      await assert.rejects(recordRevocations(policy, notice, value), /absolute revocation baseline path/)
  }
  await commit()
  const before = await readFile(baseline)
  const revoked = Array.from({ length: 512 }, (_, n) => sha('new-' + n))
  await write(notice, { ...request, revoked })
  await assert.rejects(record(), /Too many revoked/)
  const large = await read(policy)
  large.sources.team.revoked = revoked
  const full = file('publisher/full.json')
  await write(full, large)
  process.env.ORGKIT_REVOCATIONS = baseline
  await assert.rejects(openCatalog(full), /Too many revoked/)
  delete process.env.ORGKIT_REVOCATIONS
  assert.deepEqual(await readFile(baseline), before)
  await write(notice, { ...request, revoked: [sha('extra')] })
  const hardLink = file('hard-link.json')
  await link(baseline, hardLink)
  await assert.rejects(recordRevocations(policy, notice, hardLink), /separate regular/)
  const target = file('symlink-target.json')
  await writeFile(target, before)
  const alias = file('alias.json')
  try {
    await symlink(target, alias, 'file')
  } catch (e) {
    if (e.code === 'EPERM') return t.diagnostic('File symlinks unavailable on this host')
    throw e
  }
  await assert.rejects(recordRevocations(policy, notice, alias), /separate regular/)
  process.env.ORGKIT_REVOCATIONS = alias
  await assert.rejects(openCatalog(policy), /separate regular/)
  assert.deepEqual(await readFile(baseline), before)
})
