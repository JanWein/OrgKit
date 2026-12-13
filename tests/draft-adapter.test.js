import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { client } from '../core/client.js'
import { hub } from '../core/hub.js'
import { read, sha, write } from '../core/io.js'
import { keygen, publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { starter } from '../core/starter.js'
import { serve } from '../core/studio.js'
import { scratch } from './support.js'

const name = 'partner/adapter'
const from = 'atlas/sqlite-crm@1.0.0'
const endpoint = (s) => 'http://127.0.0.1:' + s.address().port
const release = (workspace, ref) =>
  workspace.packages.find(({ manifest }) => manifest.name + '@' + manifest.version === ref)

async function setup(t) {
  const servers = []
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomBytes(32).toString('hex')
  // Close the SQLite writer before scratch removes the test directory on Windows.
  t.after(async () => {
    delete process.env[tokenEnv]
    for (const s of servers) await new Promise((done) => s.close(done))
  })
  const base = await scratch(t)
  const { policy } = await demo(resolve(base, 'demo'))
  const root = resolve(examples, 'team.json')
  const project = { root, policy, trustedLocal: true }
  const config = resolve(base, 'hub.json')
  await write(config, {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects: { sales: project, reader: project, planner: project },
    identities: {
      author: {
        tokenEnv,
        projects: {
          sales: { permissions: ['catalog', 'plan', 'audit', 'history'] },
          reader: { permissions: ['catalog'] },
          planner: { permissions: ['plan'] },
        },
      },
    },
  })
  const team = await hub(config)
  servers.push(team)
  const studio = await serve({ policy, root, state: resolve(base, 'state') })
  servers.push(studio)
  const url = endpoint(team)
  const api = (project) => client(url, project, tokenEnv)
  const author = api('sales')
  const origin = endpoint(studio)
  const local = (data, source = origin) =>
    fetch(origin + '/api/draftadapter', {
      method: 'POST',
      headers: { origin: source, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  const workspace = await author('workspace')
  const standalone = await (await fetch(origin + '/api/workspace')).json()
  assert.equal(workspace.canDraftAdapter, true)
  assert.equal(standalone.canDraftAdapter, true)
  const { sha256, signer } = release(workspace, from)
  assert.deepEqual(release(standalone, from), release(workspace, from))
  const data = { name, from, sha256, signer, language: 'node' }
  return { api, author, base, data, local, policy, url, workspace }
}

async function snapshot(base) {
  const results = {}
  for (const e of await readdir(base, { recursive: true, withFileTypes: true })) {
    const file = resolve(e.parentPath, e.name)
    const path = relative(base, file).split(sep).join('/')
    if (/^control\/(?:control|leader)\.sqlite(?:-journal|-wal|-shm)?$/.test(path)) continue
    results[path] = e.isDirectory() ? null : sha(await readFile(file))
  }
  return results
}

test('Hub and local Studio return exactly the CLI adapter files without writing a project', async (t) => {
  const { author, base, data, local, policy } = await setup(t)
  const before = await snapshot(base)
  const cli = await scratch(t)
  for (const language of ['node', 'python']) {
    const input = { ...data, language }
    const draft = await author('draftadapter', input)
    const response = await local(input)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), draft)
    const { files, ...summary } = draft
    assert.deepEqual(summary, input)
    const expected = [
      '.gitattributes',
      '.gitignore',
      'README.md',
      'component.json',
      'contracts.json',
      'adapter/LICENSE',
      'adapter/routes.json',
      ...(language === 'node'
        ? ['adapter/adapter.mjs', 'adapter/handlers.mjs', 'adapter/provider.mjs']
        : ['adapter/adapter.py', 'adapter/handlers.py', 'adapter/orgkit_provider.py']),
    ].sort()
    assert.deepEqual(Object.keys(files).sort(), expected)
    assert.equal(JSON.parse(files['component.json']).name, name)
    const dir = resolve(cli, language)
    await starter('adapter', name, dir, policy, from, language)
    assert.deepEqual(Object.keys(await snapshot(dir)).sort(), [...expected, 'adapter'].sort())
    for (const path of expected) {
      assert.equal(typeof files[path], 'string')
      assert.deepEqual(Buffer.from(files[path]), await readFile(resolve(dir, path)), path)
    }
  }
  assert.deepEqual(await snapshot(base), before)
  assert.deepEqual((await author('history')).revisions, [])
  const { items } = await author('audit')
  assert.equal(
    items.filter(
      (e) => e.operation === 'draftadapter' && e.actor === 'author' && e.outcome === 'succeeded',
    ).length,
    2,
  )
  assert.doesNotMatch(JSON.stringify(items), /handlers\.mjs|orgkit_provider\.py|PRIVATE KEY/)
})

test('adapter drafting needs both project permissions and a same-origin local POST', async (t) => {
  const { api, author, data, local, url } = await setup(t)
  assert.equal((await api('reader')('workspace')).canDraftAdapter, false)
  for (const id of ['reader', 'planner'])
    await assert.rejects(api(id)('draftadapter', data), /HTTP 403|permission required/i)
  await assert.rejects(author('draftadapter'), /HTTP 405/)
  const anonymous = await fetch(url + '/v1/projects/sales/draftadapter', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
  assert.equal(anonymous.status, 401)
  assert.equal((await local(data, 'https://other.example.org')).status, 403)
})

test('both endpoints reject unverified inputs and recheck revocations after loading the workspace', async (t) => {
  const { author, base, data, local, policy, workspace } = await setup(t)
  const before = await snapshot(base)
  async function reject(input) {
    await assert.rejects(author('draftadapter', input), /HTTP 400/)
    const response = await local(input)
    assert.equal(response.status, 400)
    assert.equal((await response.json()).files, undefined)
  }
  for (const patch of [
    { sha256: release(workspace, 'atlas/sqlite-crm@1.1.0').sha256 },
    { signer: release(workspace, 'relay/segment@1.0.0').signer },
    { sha256: 'invalid' },
    { signer: 'invalid' },
    { sha256: undefined },
    { signer: undefined },
    { from: 'atlas/sqlite-crm@^1.0.0' },
    { name: '../outside' },
    { language: 'shell' },
    { manifest: { ...release(workspace, from).manifest, title: 'Unverified' } },
    { directory: resolve(base, 'unexpected') },
  ])
    await reject({ ...data, ...patch })
  assert.deepEqual(await snapshot(base), before)
  const config = await read(policy)
  const refs = [from, 'atlas/contacts@1.0.0']
  for (const ref of refs) {
    config.sources.atlas.revoked = [release(workspace, ref).sha256]
    await write(policy, config)
    await reject(data)
  }

  // An operator accepts a replacement signer for byte-identical releases.
  // The earlier workspace selection still names the previous publisher key.
  const location = resolve(base, 'replacement')
  const { publicKey, privateKey } = await keygen(resolve(base, 'replacement-key'))
  for (const ref of refs) await publish(release(workspace, ref).manifest, location, privateKey)
  config.sources.atlas = { location, publicKey }
  await write(policy, config)
  await reject(data)
  const latest = release(await author('workspace'), from)
  assert.equal(latest.sha256, data.sha256)
  assert.notEqual(latest.signer, data.signer)
  const fresh = { ...data, signer: latest.signer }
  assert.equal((await author('draftadapter', fresh)).signer, latest.signer)
  assert.equal((await local(fresh)).status, 200)
})
