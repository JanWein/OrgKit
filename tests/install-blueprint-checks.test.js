// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, evidence, reviewStatement } from '../core/behavior.js'
import { designBlueprint, harnessGraph } from '../core/closure.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { scratch } from './support.js'

const provider = 'demo/reader'
const component = 'demo/queue@1.0.0'
const nextComponent = 'demo/queue@1.1.0'
const contract = 'demo/count@1.0.0'
const adapter = 'demo/adapter@1.0.0'
const releases = { [provider]: adapter }
const manifest = { apiVersion: 'orgkit/v1', version: '1.0.0', title: 'Queue' }
const suite = {
  apiVersion: 'orgkit/behavior-v1',
  cases: [{ id: 'empty', inputs: {}, expected: 0, events: [] }],
}

async function setup(t, secondRelease = component) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const checkFile = (name) => resolve(base, 'proofs', name)
  const options = {
    root: file('deployment.json'),
    policy: file('recipient.json'),
    releases: file('install-releases.json'),
    checks: checkFile('checks.json'),
    destination: file('staging'),
  }
  const publisher = await keygen(file('publisher'))
  const reviewer = await keygen(checkFile('reviewer'))
  const fingerprint = publicFingerprint(await readFile(reviewer.publicKey))
  const snapshot = {}
  async function release(item) {
    const entry = await publish({ ...manifest, ...item }, file('catalog'), publisher.privateKey)
    snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  const count = { type: 'integer', minimum: 0 }
  await release({
    kind: 'Capability',
    name: 'demo/count',
    schema: count,
    events: { changed: count },
    actions: { accept: { description: 'Accept', input: count, output: count, effect: 'write' } },
    metadata: { 'orgkit.behavior': suite },
  })
  // Both outputs have the very same contract. Neither a contract nor a provider identifies a leaf.
  const source = Buffer.from('throw new Error("Do not execute the synthetic adapter")')
  for (const version of ['1.0.0', '1.1.0']) {
    await release({
      kind: 'Component',
      name: 'demo/queue',
      version,
      provider,
      provides: { primary: contract, secondary: contract },
    })
    await release({
      kind: 'Adapter',
      name: 'demo/adapter',
      version,
      runner: 'node',
      content: source.toString('base64'),
      sha256: sha(source),
    })
  }
  await release({
    kind: 'Blueprint',
    name: 'demo/alias',
    nodes: { reader: { use: component } },
    provides: { renamed: contract },
    exports: { renamed: 'reader.primary' },
  })
  const demo = {
    location: 'catalog',
    publicKey: 'publisher.pub',
    fingerprint: publicFingerprint(await readFile(publisher.publicKey)),
    snapshot,
  }
  await write(options.policy, { sources: { demo }, providers: {} })
  const catalog = await openCatalog(options.policy)
  const root = {
    ...manifest,
    kind: 'Blueprint',
    name: 'workspace/deployment',
    nodes: { first: { use: component }, second: { use: secondRelease } },
    provides: { visible: contract },
    exports: { visible: 'first.primary' },
    workflows: {
      forward: { on: 'first.primary.changed', invoke: 'second.secondary.accept', approval: true },
    },
  }
  await write(options.root, designBlueprint(catalog, { root }).manifest)
  await write(options.releases, releases)
  await write(checkFile('tested-releases.json'), releases)

  // Synthetic endorsements use opaque case locks. The catalog review still checks the
  // harness, selected manifests, publisher identities, suite, fixtures and adapter release.
  async function attest(label, leaf, use = component, fixtures) {
    const harness = {
      ...manifest,
      kind: 'Blueprint',
      name: 'assessor/' + label,
      // Include the deployed release in the other-version harness as an untested subject.
      nodes: {
        observed: { use },
        ...(use === nextComponent ? { unrelated: { use: component } } : {}),
      },
      provides: { result: contract },
      exports: { result: 'observed.' + leaf },
    }
    const graph = harnessGraph(catalog, harness, {})
    const bindings = releaseBindings(catalog, graph.selections, graph.resources, releases, false)
    const statement = {
      _type: 'https://in-toto.io/Statement/v1',
      predicateType: 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1',
      subject: bindings.subject,
      predicate: {
        contract,
        port: 'result',
        suite: digest(suite),
        fixtures: digest(fixtures ?? {}),
        blueprint: digest(harness),
        completed: new Date().toISOString(),
        cases: [{ id: 'empty', lock: digest(['synthetic', label]), reads: 0, events: 0 }],
        publishers: bindings.publishers,
        adapters: bindings.adapters,
      },
    }
    const test = { root: harness, port: 'result', fixtures, releases, policy: options.policy }
    const { review } = await reviewStatement(statement, test)
    const envelope = await endorse(statement, reviewer.privateKey, review)
    const verified = await evidence(envelope, reviewer.publicKey, {
      ...test,
      reviewer: fingerprint,
      catalogOnly: true,
    })
    assert.equal(verified.review, review)
    const item = {
      harness: label + '.json',
      port: 'result',
      evidence: label + '.jws',
      publicKey: 'reviewer.pub',
      reviewer: fingerprint,
      review,
    }
    await write(checkFile(item.harness), harness)
    await write(checkFile(item.evidence), envelope)
    if (fixtures) {
      item.fixtures = label + '-fixtures.json'
      await write(checkFile(item.fixtures), fixtures)
    }
    return item
  }
  const first = await attest('first', 'renamed', 'demo/alias@1.0.0')
  const second = await attest('second', 'secondary', component, { sample: 'private-test-value' })
  second.releases = 'tested-releases.json'
  const checks = [first, second]
  const save = (items) =>
    write(options.checks, { apiVersion: 'orgkit/install-checks-v1', checks: items })
  await save(checks)
  const original = await readFile(options.policy)
  async function denied(items, reason) {
    await save(items)
    const before = (await readdir(base, { recursive: true })).sort()
    await assert.rejects(installBlueprint(options), reason)
    assert(!existsSync(options.destination))
    assert.deepEqual((await readdir(base, { recursive: true })).sort(), before)
    assert.deepEqual(await readFile(options.policy), original)
  }
  return { options, checks, first, second, checkFile, attest, denied, save }
}

test('one reviewed proof per exact component output covers repeated nodes, aliases and a deployment workflow', async (t) => {
  const { options, checks, first, second, save, attest } = await setup(t)
  const preview = await installBlueprint(options)
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  assert.equal(preview.checks.length, 2)
  assert.equal(preview.resources.length, 2)
  assert.equal(preview.workflows.length, 1)
  assert.equal(preview.executed, false)
  assert.equal(preview.executionPinsChecked, false)
  for (const [port, proof] of [
    ['primary', first],
    ['secondary', second],
  ]) {
    const row = preview.checks.find((entry) => entry.port === port)
    assert.equal(row.component, component)
    assert.equal(row.provider, provider)
    assert.equal(row.contract, contract)
    assert.equal(row.adapter, adapter)
    assert.equal(row.reviewer, proof.reviewer)
    assert.equal(row.review, proof.review)
  }
  assert(!JSON.stringify(preview).includes('private-test-value'))
  assert.deepEqual((await read(options.policy)).providers, {})
  // Confirmation rechecks coverage against the already staged code.
  await save([first])
  const confirm = () => installBlueprint({ ...options, review: preview.review })
  await assert.rejects(confirm(), /Missing behavior checks/)
  // Even another valid proof of the same output needs its own review.
  await save([await attest('alternate', 'primary'), second])
  await assert.rejects(confirm(), /installation review changed/)
  assert.deepEqual((await read(options.policy)).providers, {})
  await save(checks)
  const { output } = await confirm()
  const installed = await read(output)
  assert.deepEqual(Object.keys(installed.providers), [provider])
  assert.deepEqual(installed.providers[provider].actions, [])
  assert.deepEqual(
    Object.keys(installed.sources.demo.snapshot).sort(),
    [adapter, component, contract].sort(),
  )
})

test('one proof cannot cover two ports or a different release, including a valid extra endorsement', async (t) => {
  const { first, second, denied, attest } = await setup(t)
  const alias = await attest('different-harness', 'primary')
  const other = await attest('different-version', 'secondary', nextComponent)
  await denied([first], /Missing behavior checks.*#secondary/)
  const unrelated = /Duplicate or unrelated behavior check/
  await denied([first, first], unrelated)
  await denied([first, alias], unrelated)
  await denied([first, second, alias], unrelated)
  await denied([first, other], unrelated)
  await denied([first, second, other], unrelated)
})

test('two releases sharing one provider require complete coverage of both versions', async (t) => {
  const { options, checks, denied, save, attest } = await setup(t, nextComponent)
  const primary = await attest('next-primary', 'primary', nextComponent)
  const secondary = await attest('next-secondary', 'secondary', nextComponent)
  await denied([...checks, primary], /Missing behavior checks.*1\.1\.0#secondary/)
  await save([...checks, primary, secondary])
  const preview = await installBlueprint(options)
  assert.deepEqual(
    preview.checks.map((row) => row.component + '#' + row.port).sort(),
    [component, nextComponent].flatMap((ref) => [ref + '#primary', ref + '#secondary']),
  )
  const { output } = await installBlueprint({ ...options, review: preview.review })
  const { sources, providers } = await read(output)
  assert.deepEqual(providers[provider].packages, ['demo/queue'])
  assert.deepEqual(providers[provider].releases, [
    sources.demo.snapshot[component],
    sources.demo.snapshot[nextComponent],
  ])
})

test('a valid proof for a byte-identical alternative adapter cannot authorize the installation mapping', async (t) => {
  const { options, first, second, denied } = await setup(t)
  // Both signed reports still match their original test mapping. Only the installation has changed.
  await write(options.releases, { [provider]: 'demo/adapter@1.1.0' })
  await denied(
    [{ ...first, releases: second.releases }, second],
    /Evidence adapter differs from the installation/,
  )
  await denied([first, second], /Evidence differs from the reviewed releases/)
})

test('bad signatures, substituted reviewer, fixtures and review cannot stage any code', async (t) => {
  const { first, second, denied, checkFile } = await setup(t)
  const tampered = await read(checkFile(second.evidence))
  tampered.signature = Buffer.alloc(64).toString('base64url')
  await write(checkFile('invalid.jws'), tampered)
  const alternate = await keygen(checkFile('other'))
  const reviewer = publicFingerprint(await readFile(alternate.publicKey))
  const mismatch = /Evidence differs from the reviewed releases/
  for (const [change, reason] of [
    [{ evidence: 'invalid.jws' }, /signature/i],
    [{ reviewer }, /Reviewer fingerprint mismatch/],
    [{ reviewer, publicKey: 'other.pub' }, /signature/i],
    [{ review: first.review }, /Behavior evidence review changed/],
    [{ fixtures: undefined }, mismatch],
    [{ harness: first.harness }, mismatch],
  ])
    await denied([first, { ...second, ...change }], reason)
  await writeFile(checkFile(second.fixtures), '{"sample":"changed"}')
  await denied([first, second], mismatch)
})
