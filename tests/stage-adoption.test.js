// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { pretty, read, sha, write } from '../core/io.js'
import { openCatalog, publicFingerprint, signatureData } from '../core/registry.js'
import { unpackBlueprint } from '../core/transfer.js'
import { projectPortfolio } from '../examples/projects/portfolio.mjs'
import { publishStages } from '../examples/projects/publish-stages.mjs'
import { stagedPortfolio } from '../examples/projects/staged-portfolio.mjs'
import { scratch } from './support.js'

const teams = [
  { id: 'billing', project: 'Accounts-23' },
  { id: 'mobile', project: 'App.v2' },
  { id: 'support', project: 'Support_1' },
]
const initial = ['support', 'billing']
const different = (s) => (s.startsWith('a') ? 'b' : 'a') + s.slice(1)
const privateData = /\.secret|example\.org|private-marker|credentialFile|PRIVATE KEY/

async function fixture(t) {
  const base = await scratch(t)
  const request = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'))
  t.after(() => assert.equal(request.mock.callCount(), 0))
  const file = resolve(base, 'projects.json')
  await write(file, { teams })
  const sender = resolve(base, 'publisher')
  const issued = await publishStages(sender, file, initial)
  return { base, file, sender, issued }
}

async function operator(base, host, projects = teams) {
  const dir = resolve(base, host)
  await mkdir(dir, { mode: 0o700 })
  const config = resolve(dir, 'connections.json')
  const entries = []
  for (const { id, project } of projects) {
    const token = async (role) => {
      const name = id + '-' + role + '.secret'
      await writeFile(resolve(dir, name), 'private-marker-' + host + name, { mode: 0o600 })
      return name
    }
    entries.push({
      id,
      project,
      gitea: {
        url: 'https://' + host + '.example.org/api/v1/repos/company/' + id + '/',
        credentialFile: await token('issues'),
      },
      commitStatus: { context: 'ci/test', creator: 'bot-' + host, credentialFile: await token('read') },
      matrix: {
        url: 'https://' + host + '.example.org/_matrix/client/v3/rooms/%21' + id + '%3Aexample.org/',
        credentialFile: await token('chat'),
      },
    })
  }
  await write(config, { teams: entries })
  return { dir, config, entries }
}

test('two operators adopt the same two releases offline after removal of the issuing installation', async (t) => {
  const { base, sender, issued } = await fixture(t)
  const { publisher, sha256, initialSha256, targets } = issued
  const out = resolve(sender, 'Outbox')
  assert.equal(issued.base, sender)
  assert.deepEqual(issued.transfer, {
    publisher,
    sha256,
    initialSha256,
    publicKey: resolve(out, 'forge.pub'),
    archive: resolve(out, 'blueprint.json'),
    initialArchive: resolve(out, 'initial.json'),
  })
  assert.deepEqual((await readdir(out)).sort(), [
    'SHA256.txt',
    'blueprint.json',
    'forge.pub',
    'initial-SHA256.txt',
    'initial.json',
  ])
  const transfer = { publisher, sha256, initialSha256 }
  for (const key of ['publicKey', 'archive', 'initialArchive']) {
    transfer[key] = resolve(base, key + '.copy')
    await copyFile(issued.transfer[key], transfer[key])
  }
  assert.equal(publicFingerprint(await readFile(transfer.publicKey)), publisher)
  assert.equal(sha(await readFile(transfer.archive)), sha256)
  assert.equal(sha(await readFile(transfer.initialArchive)), initialSha256)
  assert.equal((await readFile(resolve(out, 'SHA256.txt'), 'utf8')).trim(), sha256)
  assert.equal((await readFile(resolve(out, 'initial-SHA256.txt'), 'utf8')).trim(), initialSha256)
  for (const file of [transfer.initialArchive, transfer.archive]) {
    const archive = await read(file)
    assert.deepEqual(archive.adapters, [])
    assert.equal(archive.records.length, 11)
    for (const record of archive.records)
      assert.doesNotMatch(Buffer.from(record.bytes, 'base64').toString('utf8'), privateData)
  }
  // Only the three public files and independently recorded pins are available.
  await rm(sender, { recursive: true, maxRetries: 5 })
  const connectionPins = []
  for (const [host, projects] of [
    ['east', teams.toReversed()],
    ['west', [teams[1], teams[0], teams[2]]],
  ]) {
    const { dir, config, entries } = await operator(base, host, projects)
    const path = (name) => resolve(dir, 'stack', name)
    const result = await stagedPortfolio(path('.'), config, initial, 4344, transfer)
    assert.equal(result.publisher, publisher)
    assert.deepEqual(result.targets, targets)
    assert.deepEqual(await read(path('staged-targets.json')), targets)
    const files = await readdir(path('.'), { recursive: true })
    assert(!files.some((name) => name.endsWith('.key')))
    const catalog = await openCatalog(path('catalog/policy.json'))
    assert.deepEqual(catalog.policy.providers, {})
    assert.equal(catalog.packages.size, 12)
    const worker = await openCatalog(path('worker/policy.json'))
    const hub = await read(path('policy.json'))
    for (const policy of [hub, worker.policy])
      assert.deepEqual(policy.sources.forge.snapshot, catalog.policy.sources.forge.snapshot)
    for (const [name, version, ids] of [
      ['company.json', '0.9.0', initial],
      ['next-company.json', '1.0.0', teams.map((team) => team.id)],
    ]) {
      const root = await read(path(name))
      const ref = 'forge/live-portfolio@' + version
      assert.equal(root.nodes.projects.use, ref)
      assert.deepEqual(Object.keys(root.exports).sort(), ids.toSorted())
      assert.doesNotMatch(JSON.stringify({ root, targets }), privateData)
      const plan = await compose(worker, root)
      assert.equal(plan.steps.length, ids.length * 4)
      assert.deepEqual(plan.lock.selections[ref], { version, sha256: targets.versions[version] })
      assert.equal(catalog.packages.get(ref).signer, publisher)
    }
    for (const { id, gitea, matrix } of entries) {
      const prefix = 'projects/' + id + '/desk/'
      for (const [slug, node, source] of [
        ['gitea-issues', 'tracker', gitea],
        ['matrix', 'team', matrix],
      ]) {
        const provider = 'forge/' + slug
        const local = worker.policy.providers[provider].connections[prefix + node]
        assert.equal(local.destination, source.url)
        assert.equal(local.secretFiles.TOKEN, resolve(dir, source.credentialFile))
        assert.equal(hub.providers[provider].connections[prefix + node].destination, source.url)
      }
    }
    connectionPins.push(hub.providers['forge/matrix'].connections['projects/billing/desk/team'].pin)
  }
  assert.notEqual(connectionPins[0], connectionPins[1])
  // A single-stage recipient can still use just the ordinary 1.0.0 transfer.
  await rm(transfer.initialArchive)
  const { config } = await operator(base, 'single')
  const single = resolve(base, 'legacy')
  const { publicKey, archive } = transfer
  await projectPortfolio(single, config, 4354, { publisher, sha256, publicKey, archive })
  assert.equal((await openCatalog(resolve(single, 'catalog/policy.json'))).packages.size, 11)
  assert(!existsSync(resolve(single, 'catalog/forge.key')))
})

async function refusals(t) {
  const fixtureData = await fixture(t)
  const { base, issued } = fixtureData
  const { config } = await operator(base, 'recipient')
  async function denied(name, changes, ids = initial, settings = config) {
    const dir = resolve(base, name)
    const transfer = { ...issued.transfer, ...changes }
    await assert.rejects(stagedPortfolio(dir, settings, ids, 4344, transfer))
    for (const file of [
      'worker',
      'hub.json',
      'worker.json',
      'policy.json',
      'registry.json',
      'Outbox',
      'catalog/forge.key',
    ])
      assert(!existsSync(resolve(dir, file)), name + ' wrote ' + file)
    const catalog = resolve(dir, 'catalog/policy.json')
    if (existsSync(catalog)) assert.deepEqual((await read(catalog)).providers, {})
  }
  return { ...fixtureData, denied }
}

test('invalid pins, mixed archives or mismatched projects fail before installing any grants', async (t) => {
  const { base, file, issued, denied } = await refusals(t)
  for (const field of ['publisher', 'sha256', 'initialSha256']) {
    await denied('bad-' + field, { [field]: different(issued[field]) })
    await denied('missing-' + field, { [field]: undefined })
  }
  await denied('missing-initial', { initialArchive: undefined })
  await denied('missing-full', { archive: undefined })
  // A new archive digest does not replace the per-release signature.
  const broken = await read(issued.transfer.initialArchive)
  broken.records.find(({ entry }) => entry.name === 'forge/live-portfolio').entry.signature =
    Buffer.alloc(64).toString('base64')
  const initialArchive = resolve(base, 'broken.json')
  const encoded = JSON.stringify(broken) + '\n'
  await writeFile(initialArchive, encoded, { mode: 0o600 })
  await denied('broken-signature', { initialArchive, initialSha256: sha(encoded) })
  const other = await publishStages(resolve(base, 'elsewhere'), file, initial)
  assert.notEqual(issued.publisher, other.publisher)
  await denied('mixed-first', {
    initialArchive: other.transfer.initialArchive,
    initialSha256: other.initialSha256,
  })
  await denied('mixed-full', { archive: other.transfer.archive, sha256: other.sha256 })
  await denied('swapped', {
    archive: issued.transfer.initialArchive,
    sha256: issued.initialSha256,
    initialArchive: issued.transfer.archive,
    initialSha256: issued.sha256,
  })
  await denied('different-subset', {}, ['mobile', 'support'])
  const changed = teams.map((team) => (team.id === 'mobile' ? { ...team, project: 'Other' } : team))
  const { config } = await operator(base, 'changed', changed)
  await denied('different-project', {}, initial, config)
})

test('a valid issuer signature cannot approve a different routing of the first-stage exports', async (t) => {
  const { base, sender, issued, denied } = await refusals(t)
  const transfer = await read(issued.transfer.initialArchive)
  const record = transfer.records.find(({ entry }) => entry.name === 'forge/live-portfolio')
  const root = JSON.parse(Buffer.from(record.bytes, 'base64'))
  // Keep the team set, project codes, versions and dependency pins identical.
  // Both outputs have the same contract, but they now point to the wrong teams.
  root.exports.billing = 'support.result'
  root.exports.support = 'billing.result'
  const bytes = Buffer.from(pretty(root))
  record.bytes = bytes.toString('base64')
  record.entry.sha256 = sha(bytes)
  const key = await readFile(resolve(sender, 'catalog/forge.key'))
  record.entry.signature = sign(null, signatureData(record.entry), key).toString('base64')
  const initialArchive = resolve(base, 'redirected.json')
  const encoded = JSON.stringify(transfer) + '\n'
  const initialSha256 = sha(encoded)
  await writeFile(initialArchive, encoded, { mode: 0o600 })
  const policy = resolve(base, 'review.json')
  await write(policy, {
    sources: {
      forge: { location: 'local', publicKey: issued.transfer.publicKey, fingerprint: issued.publisher },
    },
    providers: {},
  })
  const report = await unpackBlueprint(policy, initialArchive, resolve(base, 'preview'), initialSha256)
  assert.equal(report.root, 'forge/live-portfolio@0.9.0')
  assert.equal(report.releases.length, 11)
  assert(report.releases.every(({ signer }) => signer === issued.publisher))
  await denied('redirected', { initialArchive, initialSha256 })
})
