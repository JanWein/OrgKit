// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { read, sha, write } from '../core/io.js'
import { openCatalog, publicFingerprint } from '../core/registry.js'
import { scratch } from './support.js'

const publish = fileURLToPath(new URL('../examples/projects/publish-stages.mjs', import.meta.url))
const receive = fileURLToPath(new URL('../examples/projects/staged-portfolio.mjs', import.meta.url))
const projects = [
  { id: 'web', project: 'Site' },
  { id: 'mobile', project: 'App' },
  { id: 'ops', project: 'Operations' },
]
const initial = ['ops', 'web']
const privateData =
  /private-marker|\.secret|synthetic-credential|private\.test|builder-only|PRIVATE KEY/i
const run = (cwd, ...args) => promisify(execFile)(process.execPath, args, { cwd, windowsHide: true })

async function report(cwd, ...args) {
  const { stdout, stderr } = await run(cwd, ...args)
  assert.doesNotMatch(stdout + stderr, privateData)
  return JSON.parse(stdout)
}

async function reject(cwd, ...args) {
  await assert.rejects(run(cwd, ...args), (error) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.doesNotMatch(error.stderr, privateData)
    assert.ok(error.stderr.trim())
    return true
  })
}

async function setup(t) {
  const base = resolve(await scratch(t), 'private-marker with spaces')
  await mkdir(base)
  const path = (name) => resolve(base, name)
  const teams = []
  for (const { id, project } of projects) {
    async function credential(role) {
      const name = id + ' ' + role + '.secret'
      await writeFile(path(name), 'synthetic-credential-' + id + '-' + role, { mode: 0o600 })
      return name
    }
    teams.push({
      id,
      project,
      gitea: {
        url: 'https://code.private.test/api/v1/repos/acme/' + id + '/',
        credentialFile: await credential('write'),
      },
      commitStatus: {
        context: 'ci/test',
        creator: 'builder-only',
        credentialFile: await credential('read'),
      },
      matrix: {
        url: 'https://chat.private.test/_matrix/client/v3/rooms/%21' + id + '%3Aprivate.test/',
        credentialFile: await credential('chat'),
      },
    })
  }
  const list = path('project names.json')
  const config = path('recipient connections.json')
  await write(list, { teams: projects })
  await write(config, { teams })
  return { base, path, list, config }
}

test('issuer publishes two pinned archives and the recipient accepts the default or a separate initial archive', async (t) => {
  const { base, path, list, config } = await setup(t)
  const issuer = path('issuing office')
  const outbox = resolve(issuer, 'Outbox')
  const issued = await report(base, publish, issuer, list, ...initial)
  const { publisher, versions, sha256, initialSha256 } = issued
  assert.deepEqual(issued, {
    projects: 3,
    publisher,
    initial,
    versions,
    sha256,
    initialSha256,
    deployed: false,
  })
  assert.deepEqual(Object.keys(versions).sort(), ['0.9.0', '1.0.0'])
  assert.notEqual(versions['0.9.0'], versions['1.0.0'])
  assert.notEqual(sha256, initialSha256)
  const names = ['forge.pub', 'blueprint.json', 'initial.json', 'SHA256.txt', 'initial-SHA256.txt']
  assert.deepEqual((await readdir(outbox)).sort(), names.sort())
  for (const name of names)
    assert.doesNotMatch(await readFile(resolve(outbox, name), 'utf8'), privateData)
  assert.equal(publisher, publicFingerprint(await readFile(resolve(outbox, 'forge.pub'))))
  for (const [file, checksum, hash] of [
    ['blueprint.json', 'SHA256.txt', sha256],
    ['initial.json', 'initial-SHA256.txt', initialSha256],
  ]) {
    assert.equal(sha(await readFile(resolve(outbox, file))), hash)
    assert.equal((await readFile(resolve(outbox, checksum), 'utf8')).trim(), hash)
  }
  const pins = ['--publisher', publisher, '--sha256', sha256, '--initial-sha256', initialSha256]
  const install = async (directory, source, port, ...extra) => {
    const result = await report(
      base,
      receive,
      directory,
      config,
      ...initial,
      '--from',
      source,
      ...pins,
      ...extra,
    )
    assert.deepEqual(result, { projects: 3, port, publisher, initial, versions, deployed: false })
    assert.deepEqual(await read(resolve(directory, 'staged-targets.json')), {
      publisher,
      initial,
      versions,
    })
    const files = await readdir(directory, { recursive: true })
    assert(!files.some((name) => name.endsWith('.key')))
    const catalog = await openCatalog(resolve(directory, 'catalog/policy.json'))
    assert.equal(catalog.packages.size, 12)
    for (const [name, version] of [
      ['company.json', '0.9.0'],
      ['next-company.json', '1.0.0'],
    ]) {
      const root = await read(resolve(directory, name))
      const ref = 'forge/live-portfolio@' + version
      assert.equal(root.nodes.projects.use, ref)
      const record = catalog.packages.get(ref)
      assert.equal(record.signer, publisher)
      assert.equal(record.sha256, versions[version])
    }
  }
  const local = path('first recipient')
  await install(local, outbox, 4344)
  // Only the public files cross this boundary. The second recipient has no
  // initial.json beside the full archive and must use the explicit path.
  const inbox = path('separate import')
  await mkdir(inbox)
  for (const name of names.filter((name) => name !== 'initial.json'))
    await copyFile(resolve(outbox, name), resolve(inbox, name))
  const archive = path('reviewed first stage.json')
  await copyFile(resolve(outbox, 'initial.json'), archive)
  await install(path('second recipient'), inbox, 5820, '--initial', archive, '--port', '5820')
  await reject(base, publish, issuer, list, ...initial)
  await reject(base, receive, local, config, ...initial, '--from', outbox, ...pins)
  assert.equal(sha(await readFile(resolve(outbox, 'initial.json'))), initialSha256)
  assert.deepEqual(await read(resolve(local, 'staged-targets.json')), { publisher, initial, versions })
})

test('the issuer requires a project-only document and a distinct proper subset', async (t) => {
  const { base, path, list, config } = await setup(t)
  const directory = path('invalid issuer')
  const invalid = async (file, ...ids) => {
    await reject(base, publish, directory, file, ...ids)
    assert(!existsSync(directory))
  }
  for (const ids of [[], ['web', 'web'], ['unknown'], ['web', 'ops', 'mobile']])
    await invalid(list, ...ids)
  await invalid(config, ...initial)
  for (const change of [
    (doc) => (doc.extra = 'private-marker'),
    (doc) => (doc.teams[0].credentialFile = 'private-marker.secret'),
    (doc) => (doc.teams[1].project = doc.teams[0].project),
    (doc) => (doc.teams[1].id = doc.teams[0].id),
    (doc) => (doc.teams[0].project = 'private-marker/invalid'),
  ]) {
    const doc = { teams: structuredClone(projects) }
    change(doc)
    await write(list, doc)
    await invalid(list, ...initial)
  }
})

test('incomplete or duplicated transfer options cannot switch the recipient to local publishing', async (t) => {
  const { base, path, config, list } = await setup(t)
  const issuer = path('issuer')
  const { publisher, sha256, initialSha256 } = await report(base, publish, issuer, list, ...initial)
  const outbox = resolve(issuer, 'Outbox')
  const destination = path('invalid receiver')
  const args = [receive, destination, config, ...initial]
  const requirements = [
    ['--from', outbox],
    ['--publisher', publisher],
    ['--sha256', sha256],
    ['--initial-sha256', initialSha256],
  ]
  const override = ['--initial', resolve(outbox, 'initial.json')]
  const all = requirements.flat()
  for (const options of [
    ...requirements.map((omit) => requirements.filter((item) => item !== omit).flat()),
    override,
    ...requirements.map((item) => [...all, ...item]),
    [...all, ...override, ...override],
    [...all.slice(0, -1), 'A'.repeat(64)],
  ]) {
    await reject(base, ...args, ...options)
    assert(!existsSync(destination))
  }
  // A valid default archive cannot rescue an explicit but incorrect override.
  await reject(base, ...args, ...all, '--initial', resolve(outbox, 'blueprint.json'))
  assert(!existsSync(resolve(destination, 'catalog/forge.key')))
})
