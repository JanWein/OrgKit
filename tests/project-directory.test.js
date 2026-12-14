// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint, makeDraft } from '../core/closure.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { packBlueprint, unpackBlueprint } from '../core/transfer.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { variants } from '../examples/projects/templates.mjs'
import { scratch } from './support.js'

const source = resolve('examples/project-directory/sample/policy.json')
const selected = 'organisations/engineering-gitea-ci-matrix@1.0.0'

test('all 16 signed organisations can be exported into independent pinned recipient designs', async (t) => {
  const base = await scratch(t)
  const catalog = await openCatalog(source)
  assert.equal(catalog.packages.size, 66)
  assert.deepEqual(catalog.policy.providers, {})
  const scopes = new Set()
  for (const { layout, source: reader, channel } of variants) {
    const name = [layout, reader, channel].join('-')
    const project = 'forge/' + name + '@1.1.0'
    const department = 'departments/' + name + '@1.0.0'
    const org = 'organisations/' + name + '@1.0.0'
    const checked = reader === 'gitea-ci'
    const draft = makeDraft(catalog, org, 'agency/rollout@1.0.0')
    const plan = designBlueprint(catalog, { root: draft.manifest })
    assert.deepEqual(plan.parameters, ['project'])
    assert.equal(plan.resources.length, checked ? 4 : 3)
    assert.equal(plan.workflows.length, 2)
    assert(plan.workflows.every((w) => w.approval))
    assert.equal(plan.published, false)
    const preview = await packBlueprint(source, org, resolve(base, name + '.json'))
    assert.equal(preview.releases.length, 8 + Number(layout === 'engineering') + 2 * Number(checked) + 1)
    assert.deepEqual(preview.adapters, [])
    assert.equal(preview.providerGrantsAdded, 0)
    assert.equal(new Set(preview.releases.map((r) => r.signer)).size, 3)
    for (const ref of [project, department, org]) assert(preview.releases.some((r) => r.ref === ref))
    scopes.add(preview.sha256)
  }
  assert.equal(scopes.size, 16)
  for (const [ref, file] of [
    ['forge/project-adapter@1.0.0', 'examples/projects/provider.mjs'],
    ['forge/cursor-adapter@1.0.1', 'examples/git-cursor/provider.mjs'],
  ]) {
    const { manifest } = catalog.packages.get(ref)
    assert.deepEqual(Buffer.from(manifest.content, 'base64'), await readFile(file))
  }
})

async function recipient(t) {
  const base = await scratch(t)
  const path = (...parts) => resolve(base, ...parts)
  const file = path('organisation.json')
  const target = path('import')
  const preview = await packBlueprint(source, selected, file)
  await packBlueprint(source, selected, file, [], preview.review)
  const check = await unpackBlueprint(source, file, target, preview.sha256)
  const { output: policy } = await unpackBlueprint(source, file, target, preview.sha256, check.review)
  const config = path('connections.json')
  const auth = async (name) => {
    const credentialFile = name + '.secret'
    await writeFile(path(credentialFile), 'synthetic-' + name, { mode: 0o600 })
    return { credentialFile }
  }
  await write(config, {
    teams: [
      {
        id: 'web',
        project: 'LocalWeb-9',
        gitea: { url: 'https://code.example.org/api/v1/repos/private/web/', ...(await auth('issues')) },
        commitStatus: { context: 'ci/web', creator: 'web-check', ...(await auth('ci')) },
        matrix: {
          url: 'https://chat.example.org/_matrix/client/v3/rooms/%21web%3Aexample.org/',
          ...(await auth('room')),
        },
      },
    ],
  })
  const authority = async () => ({ policy, sha256: sha(await readFile(policy)) })
  return { path, policy, config, authority }
}

test('the documented activation CLI accepts fresh paths with bundled and imported policies', async (t) => {
  const { path, config, authority } = await recipient(t)
  const { policy, sha256 } = await authority()
  const run = (name, ...options) =>
    execFileSync(
      process.execPath,
      ['examples/project-directory/activate.mjs', path(name), config, ...options, '--port', '4360'],
      { encoding: 'utf8', windowsHide: true, stdio: 'pipe' },
    )
  for (const [name, ...options] of [
    ['bundled stack'],
    ['imported stack', '--policy', policy, '--sha256', sha256],
  ]) {
    assert.deepEqual(JSON.parse(run(name, ...options)), {
      port: 4360,
      projects: 1,
      organisation: selected,
      started: false,
    })
    const company = await read(path(name, 'company.json'))
    assert.deepEqual(company.nodes.projects.inputs, { web: 'LocalWeb-9' })
  }
  for (const options of [['--policy', policy], ['--sha256', sha256], ['unexpected']]) {
    assert.throws(() => run('invalid', ...options), /NEW_DIR CONNECTIONS/)
    await assert.rejects(stat(path('invalid')), { code: 'ENOENT' })
  }
})

test('activation uses only the recipient connection and an approved imported policy, without publishing private codes', async (t) => {
  const { path, policy, config, authority } = await recipient(t)
  const stack = path('live')
  const approved = await authority()
  await activate(stack, config, 4330, approved)
  const local = await openCatalog(path('live/registry/policy.json'))
  assert.deepEqual(local.policy.providers, {})
  assert.equal(local.packages.size, 13)
  assert.equal(
    local.packages.get(selected).signer,
    (await openCatalog(policy)).packages.get(selected).signer,
  )
  for (const item of local.packages.values())
    assert.doesNotMatch(JSON.stringify(item.manifest), /LocalWeb|example\.org|synthetic-|\.secret/)
  const root = await read(path('live/company.json'))
  assert.deepEqual(root.nodes.projects.inputs, { web: 'LocalWeb-9' })
  const doc = await read(policy)
  const ref = 'forge/gitea@1.0.0'
  doc.sources.forge.revoked = [doc.sources.forge.snapshot[ref]]
  await write(policy, doc)
  const blocked = path('denied')
  await assert.rejects(activate(blocked, config, 4330, approved), /policy changed/)
  await assert.rejects(activate(blocked, config, 4330, await authority()), /Revoked release/)
  await assert.rejects(stat(blocked), { code: 'ENOENT' })
  doc.sources.forge.location = 'https://registry.example.org/forge'
  await write(policy, doc)
  await assert.rejects(activate(blocked, config, 4330, await authority()), /offline project registry/)
  await assert.rejects(stat(blocked), { code: 'ENOENT' })
})

test('even a correctly signed replacement may not hardcode a project instead of forwarding its code', async (t) => {
  const { path, policy, config, authority } = await recipient(t)
  const original = await openCatalog(policy)
  const root = structuredClone(original.packages.get(selected).manifest)
  root.nodes.imported.inputs.project = 'wrong-team'
  const { publicKey, privateKey } = await keygen(path('alternate'))
  const entry = await publish(root, path('import/organisations'), privateKey)
  const configDoc = await read(policy)
  const key = await readFile(publicKey)
  await writeFile(path('import/organisations.pub'), key, { flag: 'wx' })
  configDoc.sources.organisations = {
    location: 'organisations',
    publicKey: 'organisations.pub',
    fingerprint: publicFingerprint(key),
    snapshot: { [selected]: entry.sha256 },
  }
  await write(policy, configDoc)
  assert.deepEqual((await openCatalog(policy)).packages.get(selected).manifest, root)
  const dest = path('denied')
  await assert.rejects(
    activate(dest, config, 4330, await authority()),
    /Unreviewed project definition organisations/,
  )
  await assert.rejects(stat(dest), { code: 'ENOENT' })
})
