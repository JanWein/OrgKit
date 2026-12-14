import assert from 'node:assert/strict'
import { readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { catalogEvidence, endorse, evidence } from '../core/behavior.js'
import { digest, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { scratch } from './support.js'

const contract = 'code/revision@1.0.0'
const component = 'code/reader@1.2.0'
const provider = 'workbench/git'
const sibling = 'auxiliary/git'
const release = 'code/adapter@1.0.0'
const suite = {
  apiVersion: 'orgkit/behavior-v1',
  cases: [
    { id: 'first', inputs: {}, expected: { $fixture: 'commit' } },
    { id: 'second', inputs: {}, expected: 'different' },
  ],
}

async function setup(t) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const publisher = await keygen(file('publisher'))
  const reviewer = await keygen(file('reviewer'))
  const common = { apiVersion: 'orgkit/v1', title: 'Revision', version: '1.0.0' }
  const code = Buffer.from('throw Error("No execution during verification")')
  const adapter = {
    name: 'code/adapter',
    kind: 'Adapter',
    runner: 'node',
    content: code.toString('base64'),
    sha256: sha(code),
  }
  for (const manifest of [
    {
      name: 'code/revision',
      kind: 'Capability',
      schema: { type: 'string' },
      metadata: { 'orgkit.behavior': suite },
    },
    {
      name: 'code/reader',
      version: '1.2.0',
      kind: 'Component',
      provider,
      provides: { head: contract, other: contract },
    },
    // The first component and provider share the contract and adapter but do not own this export.
    { name: 'code/auxiliary', kind: 'Component', provider: sibling, provides: { head: contract } },
    {
      name: 'code/project',
      kind: 'Blueprint',
      nodes: { git: { use: 'code/reader@^1.0.0' } },
      provides: { revision: contract, other: contract },
      exports: { revision: 'git.head', other: 'git.other' },
    },
    adapter,
    { ...adapter, version: '1.1.0' },
  ])
    await publish({ ...common, ...manifest }, file('registry'), publisher.privateKey)
  const policy = file('catalog.json')
  await write(policy, {
    sources: { code: { publicKey: publisher.publicKey, location: 'registry' } },
    providers: {},
  })
  const catalog = await openCatalog(policy)
  const root = {
    ...common,
    name: 'test/harness',
    kind: 'Blueprint',
    nodes: { auxiliary: { use: 'code/auxiliary@1.0.0' }, project: { use: 'code/project@1.0.0' } },
    provides: { current: contract, alternate: contract },
    exports: { current: 'project.revision', alternate: 'project.other' },
  }
  const options = {
    policy,
    root,
    port: 'current',
    releases: { [sibling]: release, [provider]: release },
    reviewer: publicFingerprint(await readFile(reviewer.publicKey)),
    fixtures: { commit: 'abc' },
  }
  // Catalog mode compares the release claims but treats host execution locks as opaque.
  const names = [component, contract, release, 'code/project@1.0.0', 'code/auxiliary@1.0.0'].sort()
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1',
    subject: names.map((name) => ({ name, digest: { sha256: catalog.packages.get(name).sha256 } })),
    predicate: {
      contract,
      port: options.port,
      suite: digest(suite),
      fixtures: digest(options.fixtures),
      blueprint: digest(root),
      completed: new Date().toISOString(),
      cases: suite.cases.map(({ id }) => ({ id, lock: digest(id), reads: 0, events: null })),
      publishers: names.map((name) => ({ name, signer: catalog.packages.get(name).signer })),
      adapters: [sibling, provider].map((provider) => ({ provider, release, runner: 'node' })),
    },
  }
  const envelope = await endorse(statement, reviewer.privateKey, digest(statement))
  const check = (changes = {}) =>
    catalogEvidence(envelope, reviewer.publicKey, { ...options, ...changes }, catalog)
  return { check, options, catalog, envelope, reviewer, statement, publisher }
}

test('catalog evidence resolves nested export aliases on one grant-free catalog snapshot', async (t) => {
  const { check, catalog, envelope, reviewer, options, statement } = await setup(t)
  const normal = await evidence(envelope, reviewer.publicKey, { ...options, catalogOnly: true })
  await unlink(options.policy)
  const verified = await check()
  assert.deepEqual(verified, { report: normal, component, port: 'head', provider })
  assert.equal(verified.report.predicate.port, 'current')
  assert.equal(verified.report.review, digest(statement))
  assert.equal(verified.report.executionPinsChecked, false)
  assert.equal(verified.report.executed, false)
  assert.deepEqual(catalog.policy.providers, {})
  // A catalog passed inside options cannot override the policy in the existing public API.
  await assert.rejects(
    evidence(envelope, reviewer.publicKey, { ...options, catalogOnly: true, catalog }),
    {
      code: 'ENOENT',
    },
  )
})

test('catalog evidence requires the signed port, explicit adapter release and reviewer identity', async (t) => {
  const { check, catalog, options, envelope, reviewer, publisher } = await setup(t)
  await assert.rejects(check({ port: 'alternate' }), /Evidence differs/)
  await assert.rejects(check({ fixtures: { commit: 'def' } }), /Evidence differs/)
  const changed = { ...options.releases, [provider]: 'code/adapter@1.1.0' }
  await assert.rejects(check({ releases: changed }), /Evidence differs/)
  await assert.rejects(check({ releases: undefined }), /explicit adapter releases/)
  await assert.rejects(check({ reviewer: undefined }), /reviewer fingerprint/)
  await assert.rejects(check({ reviewer: '0'.repeat(64) }), /Reviewer fingerprint mismatch/)
  await assert.rejects(catalogEvidence(envelope, reviewer.publicKey, options), /verified catalog/)
  const wrongKey = publicFingerprint(await readFile(publisher.publicKey))
  await assert.rejects(
    catalogEvidence(envelope, publisher.publicKey, { ...options, reviewer: wrongKey }, catalog),
    /signature verification failed/i,
  )
})

test('catalog evidence never accepts a valid legacy endorsement', async (t) => {
  const { options, catalog, reviewer, statement } = await setup(t)
  statement.predicateType = 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#v1'
  statement.subject = statement.subject.filter(({ name }) => name !== release)
  delete statement.predicate.adapters
  delete statement.predicate.publishers
  const legacy = await endorse(statement, reviewer.privateKey)
  await assert.rejects(catalogEvidence(legacy, reviewer.publicKey, options, catalog), /predicateType/)
})
