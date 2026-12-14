// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, evidence, exercise, reviewStatement } from '../core/behavior.js'
import { designBlueprint, makeDraft } from '../core/closure.js'
import { install } from '../core/ecosystem.js'
import { installChecks } from '../core/install-checks.js'
import { digest, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { releaseBindings } from '../core/release-bindings.js'
import { scratch } from './support.js'

test('individually signed output checks for one approved suite cannot use different fixtures', async (t) => {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const policy = file('policy.json')
  const publisher = await keygen(file('publisher'))
  const signer = publicFingerprint(await readFile(publisher.publicKey))
  const sources = { demo: { location: 'catalog', publicKey: publisher.publicKey, fingerprint: signer } }
  const common = { apiVersion: 'orgkit/v1', version: '1.0.0', title: 'Counts' }
  const release = (item) => publish({ ...common, ...item }, file('catalog'), publisher.privateKey)
  const contract = 'demo/count@1.0.0'
  const component = 'demo/pair@1.0.0'
  const provider = 'demo/reader'
  const adapter = 'demo/adapter@1.0.0'
  const releases = { [provider]: adapter }
  const schema = { type: 'integer' }
  const inputs = {
    type: 'object',
    properties: { count: schema },
    required: ['count'],
    additionalProperties: false,
  }
  const provides = { first: contract, second: contract }
  await release({ kind: 'Capability', name: 'demo/count', schema })
  await release({ kind: 'Component', name: 'demo/pair', provider, inputs, provides })
  const code = Buffer.from(`
    import { readFileSync } from 'node:fs'
    const request = JSON.parse(readFileSync(0, 'utf8'))
    const reply = { ok: true }
    if (request.op === 'apply') reply.outputs = { first: request.inputs.count, second: request.inputs.count }
    if (request.op === 'status') reply.healthy = true
    console.log(JSON.stringify(reply))
  `)
  await release({
    kind: 'Adapter',
    name: 'demo/adapter',
    runner: 'node',
    sha256: sha(code),
    content: code.toString('base64'),
  })
  await write(policy, { sources, providers: {} })
  const value = { $fixture: 'sample' }
  const suite = {
    apiVersion: 'orgkit/behavior-v1',
    cases: [{ id: 'echo', inputs: { count: value }, expected: value }],
  }
  const root = {
    ...common,
    kind: 'Blueprint',
    name: 'demo/test',
    inputs,
    nodes: { pair: { use: component, inputs: { count: { $input: 'count' } } } },
    provides,
    exports: { first: 'pair.first', second: 'pair.second' },
    metadata: {
      'orgkit.suites': { apiVersion: 'orgkit/suites-v1', ports: { first: suite, second: suite } },
    },
  }
  const { sha256 } = await release(designBlueprint(await openCatalog(policy), { root }).manifest)
  const harness = 'demo/test@1.0.0'
  const outputs = {}
  for (const port of Object.keys(provides))
    outputs[component + '#' + port] = { harness, port, sha256, signer }
  await write(policy, {
    sources,
    providers: {},
    behaviorSuites: { [contract]: { suite: digest(suite), outputs } },
  })
  const catalog = await openCatalog(policy)
  const draft = makeDraft(catalog, harness, 'workshop/check@1.0.0')
  await write(file('harness.json'), draft.manifest)
  const args = [policy, component, adapter, file('installed')]
  const { output } = await install(...args, (await install(...args)).review)

  async function check(port, sample) {
    const key = await keygen(file(port))
    const reviewer = publicFingerprint(await readFile(key.publicKey))
    const fixtures = { sample }
    const options = { root: draft.manifest, port, fixtures, policy, releases }
    const report = await exercise({ ...options, policy: output, directory: file(port + '-state') })
    assert.equal(report.predicate.contract, contract)
    assert.equal(report.predicate.suite, digest(suite))
    assert.equal(report.predicate.fixtures, digest(fixtures))
    const { review } = await reviewStatement(report, options)
    const signed = await endorse(report, key.privateKey, review)
    const proof = await evidence(signed, key.publicKey, { ...options, reviewer, catalogOnly: true })
    assert.equal(proof.verified, true)
    assert.equal(proof.suiteSource.target, component + '#' + port)
    const item = {
      harness: 'harness.json',
      port,
      fixtures: port + '.json',
      evidence: port + '.jws',
      publicKey: key.publicKey,
      reviewer,
      review,
    }
    await write(file(item.fixtures), fixtures)
    await write(file(item.evidence), signed)
    return item
  }
  const first = await check('first', 1)
  const second = await check('second', 2)
  assert.notEqual(first.reviewer, second.reviewer)
  const { graph } = draft
  const bindings = releaseBindings(catalog, graph.selections, graph.resources, releases, false)
  const path = file('checks.json')
  for (const checks of [
    [first, second],
    [second, first],
  ]) {
    await write(path, { apiVersion: 'orgkit/install-checks-v1', checks })
    await assert.rejects(
      installChecks(path, catalog, graph, releases, bindings),
      /Use identical test fixtures for the same contract/,
    )
  }
})
