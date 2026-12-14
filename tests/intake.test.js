import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { endorse, evidence, exercise, reviewStatement } from '../core/behavior.js'
import { publishAdapter } from '../core/distribution.js'
import { install, profile, signed } from '../core/ecosystem.js'
import { intake } from '../core/intake.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, publicFingerprint, publish } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

async function fixture(t) {
  const dir = await scratch(t)
  const file = (path) => resolve(dir, path)
  const example = (path) => resolve(examples, 'exchange', path)
  const provider = 'gitops/source'
  const component = await read(example('gitops/source.json'))
  const wrapper = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'team/project',
    version: '1.0.0',
    title: 'Current project',
    inputs: structuredClone(component.inputs),
    nodes: { source: { use: provider + '@^1.0.0', inputs: { project: { $input: 'project' } } } },
    provides: component.provides,
    exports: { revision: 'source.revision' },
  }
  wrapper.inputs.properties.optional = { type: 'string' }
  const sources = {},
    publishers = {},
    listings = []
  const keys = {}
  for (const name of ['vocab', 'gitops', 'team']) {
    const key = await keygen(file(name))
    keys[name] = key
    const location = file('registries/' + name)
    sources[name] = { location, publicKey: key.publicKey }
    publishers[name] = { location, fingerprint: publicFingerprint(await readFile(key.publicKey)) }
  }
  await publish(
    await read(example('vocab/revision.json')),
    sources.vocab.location,
    keys.vocab.privateKey,
  )
  await publish(component, sources.gitops.location, keys.gitops.privateKey)
  const code = example('gitops/source.mjs')
  await publishAdapter('gitops/reader', '1.0.0', code, sources.gitops.location, keys.gitops.privateKey)
  await publish(wrapper, sources.team.location, keys.team.privateKey)
  const author = file('author.json')
  await write(author, { sources, providers: {} })
  for (const namespace of Object.keys(sources)) {
    const info = file(namespace + '-info.json')
    await write(info, {
      namespace,
      owner: 'Team',
      license: 'MIT',
      source: 'https://example.org',
      location: 'https://registry.invalid/' + namespace,
      expires: new Date(Date.now() + 3600000).toISOString(),
    })
    listings.push(await profile(author, info, keys[namespace].privateKey, true))
  }
  const options = {
    root: 'team/project@1.0.0',
    as: 'local/engineering@1.0.0',
    destination: file('recipient'),
    indexes: file('indexes.json'),
    anchors: file('anchors.json'),
  }
  const config = {
    apiVersion: 'orgkit/intake-v1',
    publishers,
    adapters: { [provider]: 'gitops/reader@1.0.0' },
  }
  await write(options.anchors, config)
  await write(options.indexes, {
    apiVersion: 'orgkit/indexes-v1',
    indexes: {
      directory: { file: 'all.json' },
      backup: { file: 'unavailable.json' },
    },
  })
  await write(file('all.json'), listings)
  return { file, keys, code, listings, config, provider, options }
}

test('a recipient can compare a Git report against an imported nested draft without installing code', async (t) => {
  const { file, code, provider, options } = await fixture(t)
  const preview = await intake(options)
  assert.equal(preview.ready, true)
  assert.equal(preview.indexErrors[0].source, 'backup')
  assert.equal(preview.executed, false)
  assert.ok(
    preview.links.some((l) => l.request === provider + '@^1.0.0' && l.selected === provider + '@1.0.0'),
  )
  const { output } = await intake({ ...options, review: preview.review })
  const root = await read(file('recipient/draft.json'))
  assert.deepEqual(root.nodes.imported.inputs, { project: { $input: 'project' } })
  const releases = await read(file('recipient/bindings.json'))
  const args = [output, provider + '@1.0.0', releases[provider], file('stage')]
  const stage = await install(...args)
  assert.deepEqual(await readFile(file('stage/code/adapter.mjs')), await readFile(code))
  const { output: policy } = await install(...args, stage.review)
  const approved = await read(policy)
  const git = (...args) =>
    execFileSync('git', ['-C', file('project'), ...args], { encoding: 'utf8', windowsHide: true }).trim()
  execFileSync('git', ['init', '-q', file('project')], { windowsHide: true })
  git(
    '-c',
    'user.name=OrgKit',
    '-c',
    'user.email=trial@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Initial',
    '--allow-empty',
  )
  await writeFile(file('checkout.path'), file('project'))
  approved.providers[provider].secretFiles = { CHECKOUT: '../checkout.path' }
  await write(policy, approved)
  const request = { root, port: 'revision', fixtures: { commit: git('rev-parse', 'HEAD') }, releases }
  const statement = await exercise({ ...request, policy, directory: file('observations') })
  assert.equal(statement.subject.length, 4)
  assert.equal(statement.predicate.cases.length, 2)
  const { review } = await reviewStatement(statement, { ...request, policy: output })
  const key = await keygen(file('assessor'))
  const proof = await endorse(statement, key.privateKey, review)
  const verified = await evidence(proof, key.publicKey, {
    ...request,
    policy: output,
    catalogOnly: true,
    reviewer: publicFingerprint(await readFile(key.publicKey)),
  })
  assert.equal(verified.executionPinsChecked, false)
  assert.equal(verified.review, review)
  assert.deepEqual((await read(output)).providers, {})
})

test('an explicit key resolves other identities but two snapshots with the same key require an exact listing', async (t) => {
  const { file, keys, listings, config, options } = await fixture(t)
  const original = listings.at(-1)
  async function alternative(key) {
    const data = structuredClone(original.data)
    data.packages[0].sha256 = 'a'.repeat(64)
    return {
      data,
      publicKey: await readFile(key.publicKey, 'utf8'),
      signature: sign(null, signed(data), await readFile(key.privateKey)).toString('base64'),
    }
  }
  const other = await alternative(await keygen(file('other')))
  await write(file('all.json'), [other, ...listings])
  const first = await intake(options)
  assert.equal(first.ready, true)
  const decision = first.publishers.find((p) => p.namespace === 'team')
  assert.equal(decision.conflictingKeys, true)
  assert.equal(decision.conflictingDigests, true)
  assert.equal(decision.fingerprint, config.publishers.team.fingerprint)
  await write(file('all.json'), [other, ...listings, await alternative(keys.team)])
  const ambiguous = await intake(options)
  assert.equal(ambiguous.ready, false)
  assert.equal(ambiguous.issues[0].code, 'listing-ambiguous')
  assert.equal(ambiguous.releases.length, 0)
  assert.equal(decision.listing, digest(original))
  config.publishers.team.listing = decision.listing
  await write(options.anchors, config)
  const chosen = await intake(options)
  assert.equal(chosen.ready, true)
  await assert.rejects(intake({ ...options, review: first.review }), /review changed/)
  assert.equal(existsSync(options.destination), false)
  await intake({ ...options, review: chosen.review })
})

test('the configured location controls downloads and a changed local withdrawal during approval is honored', async (t) => {
  const { file, options, config, listings } = await fixture(t)
  const seen = []
  let change = false
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url.origin, 'https://registry.invalid')
    assert.match(url.pathname, /^\/team\/(index|[0-9a-f]{64})\.json$/)
    seen.push(url.pathname)
    if (change) {
      config.publishers.team.revoked = [listings.at(-1).data.packages[0].sha256]
      await write(options.anchors, config)
    }
    return new Response(await readFile(file('registries' + url.pathname)))
  })
  config.publishers.team.location = 'https://other.invalid/team'
  await write(options.anchors, config)
  assert.equal((await intake(options)).issues[0].code, 'listing-mismatch')
  assert.deepEqual(seen, [])
  config.publishers.team.location = 'https://registry.invalid/team'
  await write(options.anchors, config)
  const preview = await intake(options)
  assert.equal(preview.ready, true)
  assert.equal(seen.length, 2)
  change = true
  await assert.rejects(intake({ ...options, review: preview.review }), /Operator review changed/)
  assert.equal((await intake(options)).issues[0].code, 'release-revoked')
  assert.equal(seen.length, 4)
  assert.equal(existsSync(options.destination), false)
})
