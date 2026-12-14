// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint } from '../core/closure.js'
import { profile, signed } from '../core/ecosystem.js'
import { intake } from '../core/intake.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { examples } from '../core/setup.js'
import { starter } from '../core/starter.js'
import { scratch } from './support.js'

const ticket = 'forge/tickets@1.0.0'
const queue = 'forge/queue@1.0.0'
const revision = 'forge/revision@1.0.0'
const latest = 'forge/revision@1.1.0'
const desk = 'forge/triage@1.0.0'
const project = 'forge/engineering@1.0.0'
const nextProject = 'forge/engineering@1.1.0'
const trackerRequest = 'forge/tickets@^1.0.0'
const adapter = 'forge/code@1.0.0'
const names = (report) => report.releases.map((r) => r.name).sort()

// Use a real signed listing and registry. The server serves only fixture bytes,
// never a filesystem path from a request.
async function fixture(t, nested = false) {
  const dir = await scratch(t)
  const file = (name) => resolve(dir, name)
  const sample = (name) => read(resolve(examples, 'projects', name + '.json'))
  const { publicKey, privateKey } = await keygen(file('publisher'))
  const location = file('forge')
  const author = file('author.json')
  await write(author, { sources: { forge: { publicKey, location } }, providers: {} })
  const publishLocal = (manifest) => publish(manifest, location, privateKey)
  const component = await sample('catalog/tickets')
  component.requires.head = 'forge/revision@^1.0.0'
  const head = await sample('catalog/revision')
  for (const manifest of [
    head,
    component,
    await sample('catalog/queue'),
    await sample('catalog/channel'),
  ])
    await publishLocal(manifest)
  if (nested) {
    const triage = await sample('blueprints/triage')
    triage.nodes.tracker.use = trackerRequest
    for (const manifest of [triage, await sample('catalog/channel-log'), await sample('catalog/git')])
      await publishLocal(manifest)
    const root = await sample('blueprints/engineering')
    await publishLocal(designBlueprint(await openCatalog(author), { root }).manifest)
    // The closed project must retain its selected tracker after this publication.
    await publishLocal({ ...component, version: '1.1.0' })
    // Both roots share the very same unpinned triage release.
    const updated = { ...root, version: '1.1.0' }
    await publishLocal(designBlueprint(await openCatalog(author), { root: updated }).manifest)
  }
  await publishLocal({ ...head, version: '1.1.0' })
  const code = Buffer.from('throw Error("unexpected adapter execution")')
  await publishLocal({
    apiVersion: 'orgkit/v1',
    kind: 'Adapter',
    name: 'forge/code',
    title: 'Unused adapter',
    version: '1.0.0',
    runner: 'node',
    sha256: sha(code),
    content: code.toString('base64'),
  })

  const files = new Map()
  for (const name of await readdir(location))
    files.set('/forge/' + name, await readFile(resolve(location, name)))
  const seen = []
  const control = {}
  const server = createServer(async (req, res) => {
    seen.push(req.url)
    try {
      await control.beforeReply?.(req.url)
      if (req.method !== 'GET' || !files.has(req.url)) return res.writeHead(404).end()
      res.end(files.get(req.url))
    } catch (error) {
      control.error = error
      res.writeHead(500).end()
    }
  })
  const close = async () => {
    if (server.listening) await new Promise((done) => server.close(done))
    if (control.error) throw control.error
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(close)
  const origin = 'http://127.0.0.1:' + server.address().port
  const forge = {
    location: origin + '/forge',
    fingerprint: publicFingerprint(await readFile(publicKey)),
  }
  const description = file('publisher.json')
  await write(description, {
    namespace: 'forge',
    owner: 'Example',
    license: 'MIT',
    source: 'https://example.org',
    location: forge.location,
    expires: new Date(Date.now() + 3600000).toISOString(),
  })
  const listing = await profile(author, description, privateKey, true)
  const offer = (ref) => listing.data.packages.find((p) => p.name + '@' + p.version === ref)
  const blob = (ref) => '/forge/' + offer(ref).sha256 + '.json'
  const setListings = (...list) => files.set('/listings', JSON.stringify(list))
  setListings(listing)
  const options = {
    catalogOnly: true,
    roots: [ticket],
    destination: file('snapshot'),
    anchors: file('anchors.json'),
    indexes: file('indexes.json'),
  }
  const anchors = { apiVersion: 'orgkit/intake-v1', publishers: { forge } }
  await write(options.anchors, anchors)
  const policy = file('operator.json')
  await write(policy, { sources: { forge: { ...forge, publicKey } }, providers: {} })
  await write(options.indexes, {
    apiVersion: 'orgkit/indexes-v1',
    indexes: { directory: { url: origin + '/listings' } },
  })
  return {
    file,
    options,
    anchors,
    policy,
    control,
    seen,
    files,
    blob,
    offer,
    close,
    listing,
    setListings,
    privateKey,
  }
}

test('a ticket component retrieves only its contracts and seeds an offline adapter starter', async (t) => {
  const { options, file, blob, offer, seen, close, anchors } = await fixture(t)
  const expected = [ticket, latest, queue].sort()
  const requests = ['/listings', '/forge/index.json', ...expected.map(blob)].sort()
  const preview = await intake(options)
  assert.equal(preview.scope, 'authoring')
  assert.deepEqual(preview.roots, [ticket])
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.ready, true)
  assert.equal(preview.executed, false)
  assert.equal(preview.providerGrantsAdded, 0)
  assert.equal(preview.draft, undefined)
  assert.deepEqual(
    preview.links.find((link) => link.selected === latest),
    {
      root: ticket,
      parent: ticket,
      request: 'forge/revision@^1.0.0',
      selected: latest,
    },
  )
  const signer = anchors.publishers.forge.fingerprint
  assert.deepEqual(preview.interfaces, [
    {
      ref: ticket,
      kind: 'Component',
      requires: {
        head: { request: 'forge/revision@^1.0.0', ref: latest, sha256: offer(latest).sha256, signer },
      },
      provides: { queue: { request: queue, ref: queue, sha256: offer(queue).sha256, signer } },
    },
  ])
  assert.deepEqual(names(preview), expected)
  assert.deepEqual(seen.splice(0).sort(), requests)
  assert(!existsSync(options.destination))
  const { output } = await intake({ ...options, review: preview.review })
  assert.deepEqual(seen.sort(), requests)
  await close()
  assert.equal(output, file('snapshot/policy.json'))
  assert.deepEqual((await readdir(options.destination)).sort(), [
    'key-forge.pub',
    'policy.json',
    'registry-forge',
  ])
  const catalog = await openCatalog(output)
  assert.deepEqual(catalog.policy.providers, {})
  assert.deepEqual([...catalog.packages.keys()].sort(), expected)
  assert.deepEqual(
    catalog.policy.sources.forge.snapshot,
    Object.fromEntries(expected.map((ref) => [ref, offer(ref).sha256])),
  )
  const draft = await starter('adapter', 'partner/queue', file('draft'), output, ticket, 'node')
  const contracts = await read(draft.contracts)
  assert.equal(contracts.requires.head.request, 'forge/revision@^1.0.0')
  assert.equal(contracts.requires.head.ref, latest)
  assert.equal(contracts.provides.queue.ref, queue)
  assert.deepEqual(Object.keys(contracts.definitions).sort(), [queue, latest].sort())
})

test('open blueprints include parent requirements and closed nested designs retain signed selections', async (t) => {
  const { options, policy, seen, blob, file } = await fixture(t, true)
  const operator = await read(policy)
  operator.providers['forge/tickets'] = {
    runner: 'node',
    file: 'private-provider.mjs',
    sha256: digest('local'),
    packages: ['forge/tickets'],
  }
  await write(policy, operator)
  const request = { ...options, anchors: undefined, policy, roots: [desk], destination: file('desk') }
  const open = await intake(request)
  assert.deepEqual(open.issues, [])
  assert.equal(open.ready, true)
  assert.equal(open.interfaces[0].requires.head.ref, revision)
  assert(names(open).includes(revision))
  assert(names(open).includes('forge/tickets@1.1.0'))
  const { output } = await intake({ ...request, review: open.review })
  assert.deepEqual((await read(output)).providers, {})
  assert.deepEqual(await read(policy), operator)
  assert(!JSON.stringify(open).includes('private-provider.mjs'))
  seen.length = 0
  const roots = [project, queue, 'forge/git@1.0.0']
  const closed = await intake({ ...options, roots })
  assert.deepEqual(closed.issues, [])
  assert.deepEqual(
    closed.interfaces.find((i) => i.ref === queue),
    {
      ref: queue,
      kind: 'Capability',
      requires: {},
      provides: {},
    },
  )
  assert.deepEqual(closed.roots, roots)
  assert.deepEqual(
    names(closed),
    [
      project,
      desk,
      ticket,
      queue,
      revision,
      'forge/git@1.0.0',
      'forge/channel@1.0.0',
      'forge/channel-log@1.0.0',
    ].sort(),
  )
  assert(!seen.includes(blob('forge/tickets@1.1.0')))
  assert(!seen.includes(blob(adapter)))
})

test('a shared unpinned child keeps each root’s tracker selection in either request order', async (t) => {
  const { options } = await fixture(t, true)
  for (const roots of [
    [project, nextProject],
    [nextProject, project],
  ]) {
    const report = await intake({ ...options, roots })
    assert.deepEqual(report.issues, [])
    assert.equal(report.ready, true)
    assert(report.links.every((link) => roots.includes(link.root)))
    const links = report.links.filter((link) => link.parent === desk && link.request === trackerRequest)
    assert.equal(links.length, 2)
    for (const [root, selected] of [
      [project, ticket],
      [nextProject, 'forge/tickets@1.1.0'],
    ]) {
      assert.deepEqual(
        links.find((link) => link.root === root),
        {
          root,
          parent: desk,
          request: trackerRequest,
          selected,
        },
      )
    }
  }
})

test('authoring validates the root set and excludes installation options before discovery', async (t) => {
  const { options, policy, file, seen, anchors } = await fixture(t)
  const many = Array.from({ length: 32 }, (_, i) => 'forge/item-' + i + '@1.0.0')
  const mappings = { 'forge/tickets': adapter }
  await write(file('adapters.json'), mappings)
  for (const changes of [
    { roots: undefined },
    { root: project },
    { catalogOnly: false },
    { catalogOnly: 'true' },
    { roots: [] },
    { roots: [ticket, ticket] },
    { roots: [...many, ticket] },
    { roots: ['forge/tickets@^1.0.0'] },
    { as: 'partner/project@1.0.0' },
    { releases: file('adapters.json') },
    { anchors: undefined },
    { policy },
    { indexes: undefined },
  ])
    await assert.rejects(intake({ ...options, ...changes }))
  await write(options.anchors, { ...anchors, adapters: mappings })
  await assert.rejects(intake(options))
  assert.deepEqual(seen, [])
  await write(options.anchors, anchors)
  const boundary = await intake({ ...options, roots: many })
  assert.equal(boundary.roots.length, 32)
  assert.equal(boundary.ready, false)
  const wrong = await intake({ ...options, roots: [adapter] })
  assert.equal(wrong.ready, false)
  assert(wrong.issues.some((issue) => issue.code === 'wrong-kind'))
  assert(seen.every((url) => url === '/listings'))
  assert(!existsSync(options.destination))
})

test('publisher trust and withdrawals are checked again during approval', async (t) => {
  const { options, anchors, offer, blob, seen, control } = await fixture(t)
  const { forge } = anchors.publishers
  const preview = await intake(options)
  const approve = () => intake({ ...options, review: preview.review })
  await assert.rejects(intake({ ...options, roots: [queue], review: preview.review }), /review changed/i)
  assert(!existsSync(options.destination))
  for (const [publishers, error] of [
    [{}, 'publisher-unapproved'],
    [{ forge: { ...forge, fingerprint: digest('unknown') } }, 'publisher-key-mismatch'],
    [{ forge: { ...forge, snapshot: { [ticket]: offer(ticket).sha256 } } }, 'outside-snapshot'],
    [{ forge: { ...forge, revoked: [offer(latest).sha256] } }, 'release-revoked'],
  ]) {
    seen.length = 0
    await write(options.anchors, { ...anchors, publishers })
    const report = await intake(options)
    assert(
      report.issues.some((issue) => issue.code === error),
      error,
    )
    assert.equal(report.ready, false)
    assert.equal(report.review, undefined)
    assert(!seen.includes(blob(latest)))
    assert(!seen.includes(blob(revision)), 'do not fall back to an older version after withdrawal')
    if (error.startsWith('publisher-')) assert.deepEqual(seen, ['/listings'])
  }
  await write(options.anchors, anchors)
  // Change the local trust decision after reading the approved release list.
  control.beforeReply = async (path) => {
    if (path !== blob(queue)) return
    forge.revoked = [offer(queue).sha256]
    await write(options.anchors, anchors)
  }
  await assert.rejects(approve(), /Operator review changed/)
  assert(!existsSync(options.destination))
})

test('ambiguous, omitted, mistyped and tampered contracts never yield an approvable catalog', async (t) => {
  const { options, listing, setListings, privateKey, files, blob, seen } = await fixture(t)
  const key = await readFile(privateKey)
  function revised(queueFields) {
    const data = structuredClone(listing.data)
    const item = data.packages.find((p) => p.name === 'forge/queue')
    if (queueFields) Object.assign(item, queueFields)
    else data.packages.splice(data.packages.indexOf(item), 1)
    return { ...listing, data, signature: sign(null, signed(data), key).toString('base64') }
  }
  async function denied(code, ...listings) {
    seen.length = 0
    setListings(...listings)
    const report = await intake(options)
    assert.equal(report.ready, false)
    assert.equal(report.review, undefined)
    assert(
      report.issues.some((issue) => issue.code === code),
      code,
    )
    assert(!seen.includes(blob(adapter)))
    assert(!existsSync(options.destination))
  }
  const invalid = Buffer.alloc(64).toString('base64')
  await denied('listing-missing', { ...listing, signature: invalid })
  assert.deepEqual(seen, ['/listings'])
  await denied('listing-ambiguous', listing, revised({ sha256: digest('other') }))
  assert.deepEqual(seen, ['/listings'])
  await denied('release-missing', revised())
  await denied('wrong-kind', revised({ kind: 'Adapter' }))
  assert(!seen.includes(blob(queue)))
  const path = blob(queue)
  const bytes = files.get(path)
  files.set(path, Buffer.concat([bytes, Buffer.from('\n')]))
  await denied('release-unverified', listing)
  assert(seen.includes(path))
  files.set(path, bytes)
  const index = JSON.parse(files.get('/forge/index.json'))
  index.packages.find((p) => p.name === 'forge/queue').signature = invalid
  files.set('/forge/index.json', JSON.stringify(index))
  await denied('release-unverified', listing)
  await assert.rejects(intake({ ...options, review: digest('forced') }), /incomplete/i)
  assert(!existsSync(options.destination))
})
