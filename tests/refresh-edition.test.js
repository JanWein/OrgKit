// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { storageLease } from '../core/artifacts.js'
import { read, sha, write } from '../core/io.js'
import { keygen, transferCatalog } from '../core/registry.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { publishEdition } from '../examples/project-directory/publish-edition.mjs'
import { refresh } from '../examples/project-directory/refresh.mjs'
import { scratch } from './support.js'

async function connections(base, ids) {
  const file = resolve(base, 'connections.json')
  const teams = []
  for (const id of ids) {
    for (const role of ['reader', 'writer', 'chat'])
      await writeFile(resolve(base, id + '-' + role), 'synthetic-' + role, { mode: 0o600 })
    teams.push({
      id,
      project: 'PrivateCode-' + teams.length,
      gitea: {
        url: 'https://code.example.org/api/v1/repos/acme/' + id + '/',
        credentialFile: id + '-writer',
      },
      commitStatus: { context: 'ci/' + id, creator: 'builder', credentialFile: id + '-reader' },
      matrix: {
        url: 'https://chat.example.org/_matrix/client/v3/rooms/%21' + id + '%3Achat.example.org/',
        credentialFile: id + '-chat',
      },
    })
  }
  await write(file, { teams })
  return file
}

async function setup(t) {
  const base = await scratch(t)
  const signing = resolve(base, 'publishers')
  const zero = await publishEdition(resolve(base, 'first'), signing, 0)
  const settings = await connections(base, ['web', 'mobile'])
  const { privateKey: recipientKey } = await keygen(resolve(base, 'owner/key'))
  const stack = resolve(base, 'deployment')
  const path = (name) => resolve(stack, name)
  const content = (file) => readFile(path(file))
  const names = [
    'company.json',
    'policy.json',
    'worker/policy.json',
    'registry/policy.json',
    'registry/forge/index.json',
    'registry/departments/index.json',
    'registry/organisations/index.json',
    'registry/local/index.json',
  ]
  const snapshot = async () =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, sha(await content(name))])))
  const install = (overrides = {}) =>
    activate(stack, settings, 4344, zero, { recipientKey, ...overrides })
  const publish = (stage, previous = zero) =>
    publishEdition(resolve(base, 'edition' + stage), signing, stage, previous)
  return {
    base,
    signing,
    settings,
    stack,
    recipientKey,
    path,
    content,
    snapshot,
    install,
    publish,
    zero,
  }
}

test('late setup requires a distinct recipient key and just the initial releases', async (t) => {
  const { path, base, stack, signing, settings, install, recipientKey, zero, publish } = await setup(t)
  await assert.rejects(install({ updates: true }), /without --updates/)
  await assert.rejects(install({ recipientKey: resolve(signing, 'forge.key') }), /distinct recipient/)
  await assert.rejects(
    activate(stack, settings, 4344, await publish(1), { recipientKey }),
    /exact cumulative/,
  )
  const config = await read(settings)
  config.teams[0].matrix.credentialFile = recipientKey
  await write(settings, config)
  await assert.rejects(install(), /separate from service credentials/)
  await assert.rejects(
    activate(stack, await connections(base, ['web', 'notices-web']), 4344, zero, { recipientKey }),
    /duplicate output/,
  )
  await assert.rejects(readdir(stack), { code: 'ENOENT' })
  await connections(base, ['web', 'mobile'])
  await install()
  const record = await read(path('recipient.json'))
  assert.equal(record.signer, (await read(path('policy.json'))).sources.local.fingerprint)
  const names = await readdir(stack, { recursive: true })
  assert(
    !names.some((n) => n.endsWith('.key') || n === 'next-company.json' || n === 'final-company.json'),
  )
  for (const name of names.filter((n) => /\.(json|pub)$/.test(n))) {
    const body = await readFile(path(name), 'utf8')
    assert(!body.includes('PRIVATE KEY') && !body.includes(recipientKey))
  }
})

test('only the exact approved publication, local identity and configuration may expand the catalog', async (t) => {
  const { path, base, stack, recipientKey, snapshot, install, publish } = await setup(t)
  await install()
  const authority = await publish(1)
  const initial = await snapshot()
  const { review, installed, releases, outputs } = await refresh(stack, 1, authority)
  assert.deepEqual([installed, releases.length, outputs.length], [false, 5, 4])
  const options = { review, recipientKey }
  assert(!JSON.stringify(releases).includes('PrivateCode-'))
  assert(!JSON.stringify(releases).includes(base))
  const other = await keygen(resolve(base, 'wrong/key'))
  await assert.rejects(
    refresh(stack, 1, authority, { review, recipientKey: other.privateKey }),
    /Wrong recipient/,
  )
  await assert.rejects(
    refresh(stack, 1, authority, { ...options, review: '0'.repeat(64) }),
    /Review changed/,
  )
  await assert.rejects(
    refresh(stack, 1, { ...authority, sha256: '0'.repeat(64) }, options),
    /policy changed/,
  )
  const lease = await storageLease(path('refresh.sqlite'))
  try {
    await assert.rejects(refresh(stack, 1, authority, options), /Storage in use/)
  } finally {
    lease.close()
  }
  for (const [name, mutate] of [
    [
      'hub.json',
      (d) => {
        d.projects.portfolio.protectDeliveries = false
      },
    ],
    [
      'worker/policy.json',
      (d) => {
        d.providers = {}
      },
    ],
    [
      'worker.json',
      (d) => {
        d.storage = 'other'
      },
    ],
    [
      'registry.json',
      (d) => {
        d.storage = 'other'
      },
    ],
    [
      'policy.json',
      (d) => {
        d.sources.forge.location = 'http://127.0.0.1:4330/forge'
      },
    ],
    [
      'company.json',
      (d) => {
        d.nodes.projects.inputs.web = 'changed'
      },
    ],
  ]) {
    const file = path(name)
    const doc = await read(file)
    const changed = structuredClone(doc)
    mutate(changed)
    await write(file, changed)
    await assert.rejects(refresh(stack, 1, authority, options), /configuration changed|service port/)
    await write(file, doc)
  }
  const alternative = await publishEdition(resolve(base, 'foreign'), resolve(base, 'others'), 0)
  const replacement = await publishEdition(
    resolve(base, 'replacement'),
    resolve(base, 'others'),
    1,
    alternative,
  )
  await assert.rejects(refresh(stack, 1, replacement), /Publisher or trust rules changed/)
  assert.deepEqual(await snapshot(), initial)
  await assert.rejects(readFile(path('next-company.json')), { code: 'ENOENT' })
})

test('an interrupted append resumes without duplicating pins or accepting changed bytes', async (t) => {
  const { path, stack, recipientKey, snapshot, install, publish, content } = await setup(t)
  await install()
  const first = await publish(1)
  const second = await publish(2, first)
  const candidate = path('next-company.json')
  const hub = path('policy.json')
  const baseline = await content('policy.json')
  const localIndex = path('registry/local/index.json')
  const initialIndex = await readFile(localIndex)
  await assert.rejects(refresh(stack, 2, second), { code: 'ENOENT' })
  const preview = await refresh(stack, 1, first)
  const confirmed = { review: preview.review, recipientKey }
  const applied = await refresh(stack, 1, first, confirmed)
  assert.equal(applied.deployed, false)
  assert.equal(applied.alreadyAvailable, false)
  const expected = await snapshot()
  const canonical = await readFile(candidate)
  assert.equal(sha(canonical), preview.sha256)
  // Reproduce an interruption after some namespace indexes and all blobs,
  // before writing the last index, the private candidate or the policy.
  await writeFile(hub, baseline)
  await writeFile(localIndex, initialIndex)
  await unlink(candidate)
  const partial = await snapshot()
  assert.equal((await refresh(stack, 1, first)).review, preview.review)
  const target = preview.releases.find((item) => item.ref.startsWith('local/'))
  const orphan = path('registry/local/' + target.sha256 + '.json')
  const original = await readFile(orphan)
  await writeFile(orphan, '{}')
  await assert.rejects(refresh(stack, 1, first, confirmed), /Conflicting registry blob/)
  await writeFile(orphan, original)
  assert.deepEqual(await snapshot(), partial)
  await refresh(stack, 1, first, confirmed)
  assert.deepEqual(await snapshot(), expected)
  assert.deepEqual(await readFile(candidate), canonical)
  assert.equal((await refresh(stack, 1, first, confirmed)).alreadyAvailable, true)
  await writeFile(candidate, canonical.toString().replaceAll('\n', '\r\n'))
  await assert.rejects(refresh(stack, 1, first, confirmed), /Conflicting private company design/)
  await writeFile(candidate, canonical)
  // Recover a missing private design from a committed local selection.
  await unlink(candidate)
  await refresh(stack, 1, first, confirmed)
  assert.deepEqual(await readFile(candidate), canonical)
  const { review } = await refresh(stack, 2, second)
  await refresh(stack, 2, second, { review, recipientKey })
  await assert.rejects(refresh(stack, 1, first, confirmed), /preceding Hub catalog/)
  const offline = await read(path('registry/policy.json'))
  const current = await read(hub)
  const refs = []
  for (const [name, source] of Object.entries(offline.sources)) {
    source.snapshot = current.sources[name].snapshot
    refs.push(...Object.keys(source.snapshot))
  }
  const verified = await transferCatalog(path('registry'), offline, refs)
  assert.equal(verified.packages.size, 23)
  assert.deepEqual(current.providers, JSON.parse(baseline).providers)
})
