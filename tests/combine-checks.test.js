// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, reviewStatement } from '../core/behavior.js'
import { planChecks } from '../core/checklist.js'
import { combineChecks } from '../core/checks-batch.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, read, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const next = component + '@1.1.0'
const adapter = 'forge/adapter@1.0.0'
const alternate = 'forge/adapter@1.1.0'
const list = (checks) => ({ apiVersion: 'orgkit/install-checks-v1', checks })
const files = ['harness', 'fixtures', 'releases', 'evidence', 'publicKey']

async function setup(t) {
  const { base, file, options } = await activationFixture(t, true)
  const { root, policy, releases, checks: first } = options
  const config = await read(policy)
  const { location, fingerprint, snapshot } = config.sources.forge
  const catalog = await openCatalog(policy)
  for (const ref of [component + '@1.0.0', adapter]) {
    const manifest = { ...catalog.packages.get(ref).manifest, version: '1.1.0' }
    const entry = await publish(manifest, file(location), file('publisher.key'))
    snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  await write(policy, config)
  const original = await read(root)
  await write(root, { ...original, nodes: { ...original.nodes, archive: { use: next } } })

  // Both independent reviewers use the same local file names. Only the second
  // supplies explicit fixtures and an adapter mapping alongside their evidence.
  const local = (name) => file('review group/archive/' + name)
  const key = await keygen(local('reviewer'))
  const second = local('checks.json')
  const harness = {
    ...(await read(file('harness.json'))),
    nodes: { desk: { use: next } },
    exports: { queue: 'desk.tickets' },
  }
  await write(local('harness.json'), harness)
  const firstItem = (await read(first)).checks[0]
  const signed = await read(file(firstItem.evidence))
  const statement = JSON.parse(Buffer.from(signed.payload, 'base64url'))
  async function attest(release, sample = 'private-test-fixture') {
    const fixtures = { sample }
    await write(local('fixtures.json'), fixtures)
    const mapping = { [provider]: release }
    await write(local('bindings.json'), mapping)
    const refs = [next, contract, release].sort()
    const report = {
      ...statement,
      subject: refs.map((name) => ({ name, digest: { sha256: snapshot[name] } })),
      predicate: {
        ...statement.predicate,
        fixtures: digest(fixtures),
        blueprint: digest(harness),
        publishers: refs.map((name) => ({ name, signer: fingerprint })),
        adapters: [{ provider, release, runner: 'node' }],
      },
    }
    const { review } = await reviewStatement(report, {
      root: harness,
      port: 'queue',
      policy,
      fixtures,
      releases: mapping,
    })
    const item = {
      ...firstItem,
      fixtures: 'fixtures.json',
      releases: 'bindings.json',
      reviewer: publicFingerprint(await readFile(key.publicKey)),
      review,
    }
    await write(local(item.evidence), await endorse(report, key.privateKey, review))
    await write(second, list([item]))
    return item
  }
  const secondItem = await attest(adapter)
  return {
    base,
    file,
    local,
    first,
    second,
    firstItem,
    secondItem,
    original,
    attest,
    options: { root, policy, releases, checks: [second, first] },
    save: file('combined.json'),
  }
}

function publicReport({ output, ...report }) {
  assert.doesNotMatch(
    JSON.stringify(report),
    /orgkit-test-|review group|private-test-fixture|reviewer\.pub|harness\.json|proof\.jws|PRIVATE KEY/i,
  )
  return report
}

test('a reviewer cannot publish another check’s test-only helper in either input order', async (t) => {
  const { base, file, local, first, second, firstItem, secondItem, options } = await setup(t)
  // The first reviewer publishes a wrapper used only in the second test harness.
  // Neither the deployment nor the first harness selects this namespace.
  const harness = await read(local(secondItem.harness))
  const helper = { ...harness, name: 'helper/archive' }
  const entry = await publish(helper, file('helpers'), file('reviewer.key'))
  const name = entry.name + '@' + entry.version
  const config = await read(options.policy)
  config.sources.helper = {
    publicKey: firstItem.publicKey,
    fingerprint: firstItem.reviewer,
    location: 'helpers',
    snapshot: { [name]: entry.sha256 },
  }
  await write(options.policy, config)
  const wrapped = { ...harness, nodes: { sample: { use: name } }, exports: { queue: 'sample.queue' } }
  await write(local(secondItem.harness), wrapped)
  const proof = await read(local(secondItem.evidence))
  const statement = JSON.parse(Buffer.from(proof.payload, 'base64url'))
  statement.subject.push({ name, digest: { sha256: entry.sha256 } })
  statement.predicate.publishers.push({ name, signer: firstItem.reviewer })
  statement.predicate.blueprint = digest(wrapped)
  const review = digest(statement)
  await write(local(secondItem.evidence), await endorse(statement, local('reviewer.key'), review))
  const updated = { ...secondItem, review }
  await write(second, list([updated]))
  for (const checks of [first, second]) {
    const single = await planChecks({ ...options, checks })
    assert.equal(single.matched, 1)
    assert.equal(single.complete, false)
  }

  const absolute = { ...updated }
  for (const field of files) absolute[field] = local(updated[field])
  const joint = file('submitted.json')
  const save = file('merged.json')
  const destination = file('candidate')
  const submitted = { ...options, checks: joint }
  for (const reverse of [false, true]) {
    await write(joint, list(reverse ? [absolute, firstItem] : [firstItem, absolute]))
    const batch = { ...options, checks: reverse ? [second, first] : [first, second] }
    const before = (await readdir(base, { recursive: true })).sort()
    const conflict = { message: 'Reviewer is a selected publisher' }
    await assert.rejects(combineChecks(batch), conflict)
    await assert.rejects(combineChecks({ ...batch, save, review }), conflict)
    await assert.rejects(planChecks(submitted), conflict)
    await assert.rejects(installBlueprint({ ...submitted, destination }), conflict)
    assert.deepEqual((await readdir(base, { recursive: true })).sort(), before)
    assert(!existsSync(save) && !existsSync(destination))
  }
})

test('merge keeps the submission order, reviewer pins and source-relative meaning of every file', async (t) => {
  const { base, file, options, first, second, firstItem, secondItem, save } = await setup(t)
  const inventory = async () => (await readdir(base, { recursive: true })).sort()
  const before = await inventory()
  const preview = await combineChecks(options)
  assert.equal(preview.scope, 'combine-checks')
  assert.equal(preview.sources, 2)
  assert.equal(preview.complete, true)
  assert.equal(preview.expected, 2)
  assert.equal(preview.matched, 2)
  assert.equal(preview.executed, false)
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  assert(!Object.hasOwn(preview, 'output'))
  assert.deepEqual(await inventory(), before)
  assert.notEqual(firstItem.reviewer, secondItem.reviewer)
  for (const [componentRef, item] of [
    [component + '@1.0.0', firstItem],
    [next, secondItem],
  ]) {
    const row = preview.outputs.find((r) => r.component === componentRef)
    assert.equal(row.status, 'verified')
    assert.equal(row.reviewer, item.reviewer)
    assert.equal(row.review, item.review)
    assert.equal(row.adapter, adapter)
  }
  const request = { ...options, review: preview.review, save, requireComplete: true }
  const result = await combineChecks(request)
  assert.equal(result.output, save)
  assert.deepEqual(publicReport(result), publicReport(preview))
  const expected = [
    [second, secondItem],
    [first, firstItem],
  ].map(([path, item]) => {
    const resolved = { ...item }
    for (const field of files) if (item[field]) resolved[field] = resolve(dirname(path), item[field])
    return resolved
  })
  assert.deepEqual(await read(save), list(expected))
  const verified = await planChecks({ ...options, checks: save })
  assert.equal(verified.complete, true)
  assert.deepEqual(verified.outputs, preview.outputs)
  await assert.rejects(combineChecks(request), /EEXIST|exists/i)
  assert.deepEqual(await read(first), list([firstItem]))
  assert.deepEqual(await read(second), list([secondItem]))
  assert.deepEqual(await read(save), list(expected))
  assert.deepEqual((await read(options.policy)).providers, {})
  assert(!existsSync(file('unexpected-execution')))
})

test('incomplete or unreviewed submissions never write in strict mode', async (t) => {
  const { first, options, save } = await setup(t)
  const partial = { ...options, checks: [first] }
  const preview = await combineChecks(partial)
  assert.equal(preview.complete, false)
  assert.equal(preview.sources, 1)
  assert.equal(preview.matched, 1)
  assert.equal(preview.expected, 2)
  const { review } = preview
  for (const change of [{ save }, { review }])
    await assert.rejects(combineChecks({ ...partial, ...change }), /save.*review together/)
  await assert.rejects(combineChecks({ ...partial, save, review: '0'.repeat(64) }), /review changed/)
  const blocked = await combineChecks({ ...partial, review, save, requireComplete: true })
  assert.deepEqual(blocked, preview)
  assert(!existsSync(save))
  const saved = await combineChecks({ ...partial, save, review })
  assert.equal(saved.output, save)
  const report = await planChecks({ ...options, checks: save })
  assert.equal(report.complete, false)
  assert.deepEqual(report.outputs, preview.outputs)
})

test('batch limits and duplicate JSON fields are checked before accepting proofs', async (t) => {
  const { file, options, first, firstItem, save } = await setup(t)
  const { review } = await combineChecks(options)
  const submit = (checks) => combineChecks({ ...options, checks, review, save })
  for (const checks of [first, [], Array(33).fill(first)])
    await assert.rejects(submit(checks), /1 to 32 check files/)
  const many = file('many.json')
  await write(many, list(Array(256).fill(firstItem)))
  await assert.rejects(submit([many, first]), /Too many submitted checks/)
  const raw = JSON.stringify(list([firstItem]))
  await writeFile(many, raw.replace('"review":', '"revi\\u0065w":"other","review":'))
  await assert.rejects(submit([many]), /Duplicate key/)
  assert(!existsSync(save))
})

test('fresh reviews bind source paths, order, approved inputs and deployment even with identical coverage', async (t) => {
  const { file, local, first, second, secondItem, options, save, attest } = await setup(t)
  const { review } = await combineChecks(options)
  async function stale(changes) {
    const request = { ...options, ...changes }
    const replacement = await combineChecks(request)
    assert.equal(replacement.complete, true)
    assert.notEqual(replacement.review, review)
    await assert.rejects(combineChecks({ ...request, review, save }), /review/i)
    assert(!existsSync(save))
  }
  await stale({ checks: [first, second] })
  for (const field of ['root', 'policy', 'releases']) {
    const copy = file('copy-' + field + '.json')
    await copyFile(options[field], copy)
    await stale({ [field]: copy })
  }
  const copy = local('same-checks.json')
  await copyFile(second, copy)
  await stale({ checks: [copy, first] })
  await copyFile(local(secondItem.harness), local('other-name.json'))
  await write(second, list([{ ...secondItem, harness: 'other-name.json' }]))
  await stale({})
  await writeFile(second, JSON.stringify(list([secondItem])))
  assert.equal((await combineChecks(options)).review, review)
  await attest(adapter, 'updated-fixture')
  await stale({})
  await attest(adapter)
  assert.equal((await combineChecks(options)).review, review)
  await write(options.root, { ...(await read(options.root)), title: 'Revised deployment' })
  await stale({})
})

test('duplicate, unrelated, forged and differently mapped proofs cannot be combined', async (t) => {
  const { options, save, first, second, local, original, attest } = await setup(t)
  const { review } = await combineChecks(options)
  const submit = (changes = {}) => combineChecks({ ...options, review, save, ...changes })
  const duplicate = local('copy.json')
  await copyFile(second, duplicate)
  await assert.rejects(submit({ checks: [first, second, duplicate] }), /Duplicate or unrelated/)
  const deployment = await read(options.root)
  await write(options.root, original)
  await assert.rejects(submit(), /Duplicate or unrelated/)
  await write(options.root, deployment)
  const proof = await read(local('proof.jws'))
  await write(local('proof.jws'), { ...proof, signature: Buffer.alloc(64).toString('base64url') })
  await assert.rejects(submit(), /signature/i)
  // This fresh signature is valid but binds the same provider to a different Adapter release.
  await attest(alternate)
  await assert.rejects(submit(), /adapter differs from the installation/i)
  assert(!existsSync(save))
})
