// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { copyFile, link, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { reviewActivation } from '../core/activation.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, MAX_BYTES, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { activationFixture, component, contract, provider } from './activation-fixture.js'

const open = 'forge/queue#open'
const recent = 'forge/queue#recent'
const extra = 'other/service#delete'
const image = 'local/runner@sha256:' + 'a'.repeat(64)
const approve = (options, report) => reviewActivation({ ...options, approve: report.review })

function migration(installed) {
  const { snapshot } = installed.sources.forge
  const from = component + '@1.0.0'
  return {
    resource: 'web/desk',
    port: 'tickets',
    contract,
    contractSha256: snapshot[contract],
    from,
    fromSha256: snapshot[from],
    to: 'partner/inbox@3.0.0',
    toSha256: 'a'.repeat(64),
  }
}

async function reinstall(options, root) {
  await write(options.root, root)
  const request = { ...options, destination: options.destination + ' two', review: undefined }
  const { review } = await installBlueprint(request)
  const { output } = await installBlueprint({ ...request, review })
  return { second: { ...request, review }, candidate: await read(output) }
}

test('review follows renamed workflow targets and shows all instances sharing the action grant', async (t) => {
  const { options, output, propose, base, file, installed } = await activationFixture(t, true)
  const initial = { ...options, candidate: output }
  const empty = await reviewActivation(initial)
  assert.equal(empty.ready, false)
  const [missing] = empty.providers[0].missing
  assert.equal(missing.endpoint, 'mobile/desk.tickets.open')
  assert.deepEqual(missing.aliases, ['mobile.issues.open'])
  assert.deepEqual(missing.workflows, ['review'])
  assert.deepEqual(empty.providers[0].enabled, [])
  await assert.rejects(approve(initial, empty))

  await propose((grant) => {
    grant.actions = [open, recent]
    grant.readOnly = [recent]
    grant.durableApply = [component]
    grant.retainOnPrune = [component]
    grant.migrate = [contract]
  })
  const snapshot = async () => {
    const files = await readdir(base, { recursive: true, withFileTypes: true })
    return Promise.all(
      files
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name))
        .sort()
        .map(async (path) => [path, sha(await readFile(path))]),
    )
  }
  const before = await snapshot()
  const result = await reviewActivation(options)
  assert.equal(result.scope, 'activation-review')
  assert.equal(result.installation, options.review)
  assert.equal(result.withoutEvidence, false)
  assert.equal(result.executed, false)
  assert.equal(result.credentialsChecked, false)
  assert.equal(result.ready, true)
  assert.equal(result.activation, undefined)
  assert.deepEqual(await reviewActivation(options), result)
  const [row] = result.providers
  assert.equal(row.provider, provider)
  assert.deepEqual(row.missing, [])
  assert.deepEqual(row.durableApply, [component])
  assert.deepEqual(row.retainOnPrune, [component])
  assert.deepEqual(row.migrationContracts, [contract])
  assert(!Object.hasOwn(row, 'migrationRoutes'))
  assert(!Object.hasOwn(row, 'unusedMigrationRoutes'))
  assert.equal(row.enabled.length, 4)
  for (const id of ['mobile', 'web']) {
    for (const action of ['open', 'recent']) {
      const item = row.enabled.find((item) => item.endpoint === id + '/desk.tickets.' + action)
      assert.deepEqual(item.aliases, [id + '.issues.' + action])
      assert.deepEqual(item.workflows, id === 'mobile' && action === 'open' ? ['review'] : [])
      assert.equal(item.effect, action === 'open' ? 'write' : 'read')
    }
  }
  const approved = await approve(options, result)
  // The graph uses exactly these three requests. The adapter is pinned by
  // the installation, not part of the blueprint's selection table.
  const selections = [component + '@1.0.0', 'forge/project@1.0.0', contract]
  assert.deepEqual(approved.activation, {
    installation: options.review,
    blueprint: sha(await readFile(options.root)),
    selections: digest(selections.map((ref) => [ref, '1.0.0', installed.sources.forge.snapshot[ref]])),
    review: result.review,
  })
  assert.deepEqual(await snapshot(), before)
  await assert.rejects(readFile(file('unexpected-execution')), { code: 'ENOENT' })
})

test('activation can deny all migration routes without adding any migration grant', async (t) => {
  const { options, propose } = await activationFixture(t)
  await propose((grant) => (grant.actions = [open]))
  const legacy = await reviewActivation(options)
  await propose((grant) => Object.assign(grant, { actions: [open], migrationRoutes: [] }))
  const scoped = await reviewActivation(options)
  assert.equal(scoped.ready, true)
  assert.equal(scoped.providers[0].migrations, 0)
  assert.deepEqual(scoped.providers[0].migrationRoutes, [])
  assert.equal(scoped.providers[0].unusedMigrationRoutes, 0)
  await assert.rejects(approve(options, legacy), /Activation review changed/)
  assert((await approve(options, scoped)).activation)
})

test('activation checks either endpoint against local pins without loading the peer', async (t) => {
  const { options, installed, propose } = await activationFixture(t)
  const outgoing = migration(installed)
  const incoming = {
    ...outgoing,
    resource: 'mobile/desk',
    from: outgoing.to,
    fromSha256: outgoing.toSha256,
    to: outgoing.from,
    toSha256: outgoing.fromSha256,
  }
  const routes = [outgoing, incoming]
  const configure = () =>
    propose((grant) =>
      Object.assign(grant, {
        actions: [open],
        migrate: [contract],
        durableApply: [component],
        migrationRoutes: routes,
      }),
    )
  await configure()
  const report = await reviewActivation(options)
  assert.equal(report.ready, true)
  assert.equal(report.executed, false)
  assert.deepEqual(
    report.providers.map((p) => p.provider),
    [provider],
  )
  assert.deepEqual(report.providers[0].migrationRoutes, routes)
  assert.equal(report.providers[0].unusedMigrationRoutes, 0)
  assert((await approve(options, report)).activation)
  outgoing.toSha256 = 'c'.repeat(64)
  await configure()
  await assert.rejects(approve(options, report), /Activation review changed/)
})

test('mismatched route selectors and pins block approval without exposing rejected routes', async (t) => {
  const { options, installed, propose } = await activationFixture(t)
  const valid = migration(installed)
  const wrong = 'e'.repeat(64)
  const invalid = [
    { resource: 'private/desk' },
    { port: 'issues' },
    { contractSha256: wrong },
    { from: component + '@2.0.0' },
    { fromSha256: wrong },
    { from: valid.to, fromSha256: valid.toSha256, to: valid.from, toSha256: wrong },
  ].map((change) => ({ ...valid, to: 'private/peer@1.2.3', ...change }))
  await propose((grant) =>
    Object.assign(grant, {
      actions: [open],
      migrate: [contract],
      durableApply: [component],
      migrationRoutes: [valid, ...invalid],
    }),
  )
  const report = await reviewActivation(options)
  const [row] = report.providers
  assert.deepEqual(row.migrationRoutes, [valid])
  assert.equal(row.unusedMigrationRoutes, invalid.length)
  assert.equal(row.unusedMigrations, 0)
  assert.equal(report.ready, false)
  assert(!JSON.stringify(report).includes('private/'))
  assert(!JSON.stringify(report).includes(wrong))
  await assert.rejects(approve(options, report), /unused or ineffective permissions/)
})

test('a different resource on the same provider cannot supply durability or the contract', async (t) => {
  const { options, file } = await activationFixture(t)
  const { packages, policy } = await openCatalog(options.policy)
  const other = 'forge/outbox'
  const secondContract = 'forge/queue@2.0.0'
  const queue = packages.get(contract).manifest
  const inbox = packages.get(component + '@1.0.0').manifest
  for (const manifest of [
    { ...queue, version: '2.0.0' },
    { ...inbox, name: other, provides: { tickets: secondContract } },
  ]) {
    const entry = await publish(manifest, file('registry'), file('publisher.key'))
    policy.sources.forge.snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  await write(options.policy, policy)
  const root = await read(options.root)
  root.nodes.mobile = { use: other + '@1.0.0' }
  delete root.workflows
  const { second, candidate } = await reinstall(options, root)
  const { snapshot } = candidate.sources.forge
  const to = other + '@1.0.0'
  const web = { ...migration(candidate), to, toSha256: snapshot[to] }
  const mobile = {
    ...web,
    resource: 'mobile',
    contract: secondContract,
    contractSha256: snapshot[secondContract],
  }
  Object.assign(candidate.providers[provider], {
    migrate: [contract, secondContract],
    durableApply: [other],
    migrationRoutes: [mobile, web, { ...web, resource: 'mobile' }],
  })
  await write(options.candidate, candidate)
  const report = await reviewActivation(second)
  const [row] = report.providers
  assert.deepEqual(row.migrationRoutes, [mobile])
  assert.equal(row.unusedMigrationRoutes, 2)
  assert.equal(row.unusedMigrations, 0)
  assert.equal(report.ready, false)
  await assert.rejects(approve(second, report), /unused or ineffective permissions/)
})

test('excess actions, contradictory read labels and unrelated lifecycle grants block approval', async (t) => {
  const { options, propose } = await activationFixture(t)
  for (const [changes, field] of [
    [{ actions: [open, extra] }, 'unusedActions'],
    [{ readOnly: [open] }, 'ineffectiveReadOnly'],
    [{ readOnly: [recent] }, 'ineffectiveReadOnly'],
    [{ durableApply: ['other/package'] }, 'outOfScopeLifecycle'],
    [{ retainOnPrune: ['other/package'] }, 'outOfScopeLifecycle'],
    [{ migrate: ['forge/queue@2.0.0'] }, 'unusedMigrations'],
  ]) {
    await propose((grant) => Object.assign(grant, { actions: [open] }, changes))
    const report = await reviewActivation(options)
    assert.equal(report.ready, false)
    const row = report.providers[0]
    if (field === 'unusedActions') assert.deepEqual(row[field], [extra])
    else assert.equal(row[field], 1)
    assert.deepEqual(
      row.enabled.map((item) => item.effect),
      ['write', 'write'],
    )
    await assert.rejects(approve(options, report))
  }
  await propose((grant) => (grant.actions = [open, recent]))
  const report = await reviewActivation(options)
  // The runtime treats even a declared read as a write without an operator read grant.
  const reads = report.providers[0].enabled.filter((item) => item.rule === recent)
  assert.deepEqual(
    reads.map((item) => item.effect),
    ['write', 'write'],
  )
})

test('one provider read label cannot override the write effect of a second contract version', async (t) => {
  const { options, file } = await activationFixture(t)
  const { packages, policy } = await openCatalog(options.policy)
  const queue = packages.get(contract).manifest
  const inbox = packages.get(component + '@1.0.0').manifest
  // The old instance still declares a read. Only the new one mutates state.
  queue.actions.recent.effect = 'write'
  inbox.provides.tickets = 'forge/queue@2.0.0'
  for (const manifest of [queue, inbox]) {
    const entry = await publish(
      { ...manifest, version: '2.0.0' },
      file('registry'),
      file('publisher.key'),
    )
    policy.sources.forge.snapshot[entry.name + '@2.0.0'] = entry.sha256
  }
  await write(options.policy, policy)
  const root = await read(options.root)
  root.nodes.mobile = { use: component + '@2.0.0' }
  delete root.workflows
  const { second, candidate } = await reinstall(options, root)
  Object.assign(candidate.providers[provider], { actions: [recent], readOnly: [recent] })
  await write(options.candidate, candidate)
  const result = await reviewActivation(second)
  const [row] = result.providers
  assert.equal(row.ineffectiveReadOnly, 1)
  assert.deepEqual(Object.fromEntries(row.enabled.map((a) => [a.contract, a.effect])), {
    [contract]: 'read',
    'forge/queue@2.0.0': 'write',
  })
  await assert.rejects(approve(second, result))
})

test('a small provider grant cannot expand into an oversized activation report', async (t) => {
  const { options } = await activationFixture(t)
  const root = await read(options.root)
  for (let i = 0; i < 62; i++) root.nodes['project' + i] = root.nodes.web
  const { second, candidate } = await reinstall(options, root)
  candidate.providers[provider].secrets = Object.fromEntries(
    Array.from({ length: 1000 }, (_, i) => ['ALIAS_' + i, 'UNAVAILABLE']),
  )
  await write(options.candidate, candidate)
  assert((await readFile(options.candidate)).length < MAX_BYTES)
  await assert.rejects(reviewActivation(second), /activation report too large/i)
})

test('the review binds credential references and private destination paths without disclosing them', async (t) => {
  const { base, options, propose } = await activationFixture(t)
  const configure = (name, destination) =>
    propose((grant) => {
      grant.actions = [open]
      grant.connections = {
        'web/desk': { package: component, secrets: { TOKEN: 'NO_SUCH_ENV_VARIABLE' }, destination },
        'mobile/desk': {
          package: component,
          secretFiles: { KEY: name },
          paths: { REPO: 'unavailable/repository' },
        },
      }
    })
  const first = 'https://service.invalid/hidden/project/'
  const other = 'https://service.invalid/hidden/other/'
  await configure('missing/one', first)
  const original = await reviewActivation(options)
  const resources = original.providers[0].resources
  const web = resources.find((r) => r.id === 'web/desk')
  const mobile = resources.find((r) => r.id === 'mobile/desk')
  assert(web.perResource && mobile.perResource)
  assert.deepEqual(
    web.credentials.map((c) => c.alias),
    ['TOKEN'],
  )
  assert.deepEqual(mobile.credentials.map((c) => c.alias).sort(), ['KEY', 'REPO'])
  assert.equal(web.destination.origin, 'https://service.invalid')
  assert.equal(mobile.destination, undefined)
  const approved = await approve(options, original)
  const text = JSON.stringify(approved)
  for (const forbidden of [
    JSON.stringify(base).slice(1, -1),
    'missing/one',
    'NO_SUCH_ENV_VARIABLE',
    'unavailable/repository',
    'hidden/project',
  ])
    assert(!text.includes(forbidden))
  for (const [name, destination] of [
    ['missing/two', first],
    ['missing/one', other],
  ]) {
    await configure(name, destination)
    const changed = await reviewActivation(options)
    assert.notEqual(changed.review, original.review)
    await assert.rejects(approve(options, original))
  }
})

test('the operator must supply exactly one unambiguous connection per instance', async (t) => {
  const { options, propose } = await activationFixture(t)
  const entry = { package: component, secretFiles: { TOKEN: 'not-present' } }
  for (const connections of [
    { 'web/desk': entry },
    { 'web/desk': entry, 'mobile/desk': entry, other: entry },
    { 'web/desk': entry, 'mobile/desk': { ...entry, secrets: { TOKEN: 'OTHER' } } },
    { 'web/desk': entry, 'mobile/desk': { ...entry, package: 'other/package' } },
  ]) {
    await propose((grant) => (grant.connections = connections))
    await assert.rejects(reviewActivation(options))
  }
  for (const destination of [
    'https://hidden:secret@service.invalid/',
    'https://@service.invalid/',
    'https://service.invalid/hidden\npath',
    'https://service.invalid/hidden?',
    'https://service.invalid/?q=hidden',
    'https://service.invalid/#hidden',
  ]) {
    await propose((grant) => (grant.destination = destination))
    await assert.rejects(reviewActivation(options), (err) => {
      assert.doesNotMatch(err.message, /hidden|secret/)
      return true
    })
  }
  await propose((grant) => (grant.secretFiles = { TOKEN: 'hidden\0path' }))
  await assert.rejects(reviewActivation(options))
})

test('isolated execution rejects credentials, destinations and incompatible runners during review', async (t) => {
  const node = await activationFixture(t)
  const wasm = await activationFixture(t, false, {
    runner: 'wasm',
    program: Buffer.from('0061736d01000000', 'hex'),
  })
  for (const fixture of [node, wasm]) {
    for (const changes of [
      { secrets: {} },
      { secretFiles: {} },
      { destination: 'https://service.invalid/' },
    ]) {
      await fixture.propose((grant) =>
        Object.assign(grant, fixture === node ? { container: image } : {}, changes),
      )
      await assert.rejects(reviewActivation(fixture.options))
    }
  }
  await wasm.propose((grant) => (grant.container = image))
  await assert.rejects(reviewActivation(wasm.options))
})

test('review never consults a network registry and refuses changed provider or trust boundaries', async (t) => {
  const { options, propose, file } = await activationFixture(t)
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Network access during review')
  })
  const remote = 'https://registry.invalid/'
  for (const change of [
    (grant) => delete grant.flows,
    (grant) => grant.flows.push('forge/queue@^1.0.0'),
    (grant) => grant.releases.push('0'.repeat(64)),
    (grant) => grant.packages.push('forge/other'),
    (grant) => (grant.origin.signer = '0'.repeat(64)),
    (grant) => (grant.file = file('another-entry.mjs')),
    (grant, policy) => (policy.providers['forge/other'] = grant),
    (grant, policy) => (policy.sources.forge.location = remote),
  ]) {
    await propose(change)
    await assert.rejects(reviewActivation(options))
  }
  const candidate = await propose((grant) => (grant.actions = [open]))
  const outside = file('other/operation.json')
  await write(outside, candidate)
  await assert.rejects(reviewActivation({ ...options, candidate: outside }))
  await writeFile(
    options.candidate,
    JSON.stringify(candidate).replace('"actions":', '"actions":[],"actions":'),
  )
  await assert.rejects(reviewActivation(options))
  await write(options.candidate, candidate)
  const policy = await read(options.policy)
  policy.sources.forge.location = remote
  await write(options.policy, policy)
  await assert.rejects(reviewActivation(options), /local catalog/i)
  assert.equal(network.mock.callCount(), 0)
})

test('review rejects linked policy files and approval binds the path of a regular candidate', async (t) => {
  const { options, output, propose, file } = await activationFixture(t)
  await propose((grant) => (grant.actions = [open]))
  const original = await reviewActivation(options)
  const alias = file('other.json')
  for (const path of [output, options.candidate]) {
    await link(path, alias)
    await assert.rejects(reviewActivation(options))
    await unlink(alias)
  }
  const changed = { ...options, candidate: alias }
  if (process.platform !== 'win32') {
    await symlink(options.candidate, alias)
    await assert.rejects(reviewActivation(changed))
    await unlink(alias)
  }
  await copyFile(options.candidate, alias)
  const copy = await reviewActivation(changed)
  assert.equal(copy.policyDigest, original.policyDigest)
  assert.notEqual(copy.review, original.review)
  await assert.rejects(approve(changed, original), /activation review changed/i)
  assert.deepEqual(await reviewActivation(options), original)
})

test('approval rechecks installed bytes, signed evidence and the exact installation mode', async (t) => {
  const { options, propose, file, installed, output } = await activationFixture(t, true)
  await propose((grant) => (grant.actions = [open]))
  const result = await reviewActivation(options)
  await assert.rejects(approve({ ...options, checks: undefined, withoutEvidence: true }, result))
  const proof = await read(file('proof.jws'))
  const draft = await read(options.root)
  for (const [path, replacement] of [
    [file('proof.jws'), JSON.stringify({ ...proof, signature: Buffer.alloc(64).toString('base64url') })],
    [options.root, JSON.stringify({ ...draft, title: 'Different project' })],
    [installed.providers[provider].file, '// replacement program'],
    [output, JSON.stringify(installed)],
  ]) {
    const original = await readFile(path)
    await writeFile(path, replacement)
    await assert.rejects(reviewActivation(options))
    await assert.rejects(approve(options, result))
    await writeFile(path, original)
  }
  assert.deepEqual(await reviewActivation(options), result)
})
