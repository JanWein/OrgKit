// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { pretty, sha, write } from '../core/io.js'
import { keygen, publish } from '../core/registry.js'
import { scratch } from './support.js'

const run = promisify(execFile)
const cli = (cwd, ...args) =>
  run(process.execPath, [resolve('bin/orgkit.js'), 'migration-route', ...args], {
    cwd,
    windowsHide: true,
  })
const denied = (cwd, args, stderr) => assert.rejects(cli(cwd, ...args), { code: 1, stdout: '', stderr })
const resource = 'team/book'
const port = 'count'
const from = 'notes/source@1.0.0'
const to = 'notes/target@1.0.0'
const policy = ['--policy', 'policy.json']
const args = [resource, port, from, to, ...policy]

test('migration-route rejects malformed or ambiguous requests before opening the catalog', async (t) => {
  const cwd = await scratch(t)
  for (const invalid of [
    ['team//book', port, from, to, ...policy],
    [resource, 'count.0', from, to, ...policy],
    [resource, port, 'notes/source', to, ...policy],
    [resource, port, from, 'notes/target@^1.0.0', ...policy],
    [resource, port, from, from, ...policy],
    [resource, port, from, to],
    [...args, '--yes'],
    [...args, '--policy=policy.json'],
  ])
    await denied(cwd, invalid, /Use migration-route/)
  assert.deepEqual(await readdir(cwd), [])
})

test('migration-route prints only the signed release pins without writing files or executing providers', async (t) => {
  const cwd = await scratch(t)
  const file = (name) => resolve(cwd, name)
  async function inventory() {
    const files = {}
    for (const entry of await readdir(cwd, { recursive: true, withFileTypes: true })) {
      const path = resolve(entry.parentPath, entry.name)
      files[path] = entry.isFile() ? sha(await readFile(path)) : null
    }
    return files
  }
  const { publicKey, privateKey } = await keygen(file('notes'))
  const sources = { notes: { publicKey, location: 'registry' } }
  const release = async (item) =>
    (
      await publish(
        { apiVersion: 'orgkit/v1', title: 'Notes', version: '1.0.0', ...item },
        file('registry'),
        privateKey,
      )
    ).sha256
  const contract = 'notes/count@1.0.0'
  const capability = { kind: 'Capability', name: 'notes/count', schema: { type: 'integer' } }
  const contractSha256 = await release(capability)
  await release({ ...capability, version: '1.1.0' })
  const component = (name, change) =>
    release({ kind: 'Component', name, provider: name, provides: { count: contract }, ...change })
  const fromSha256 = await component('notes/source')
  const toSha256 = await component('notes/target')
  await component('notes/source', { version: '1.1.0' })
  await component('notes/other', { provides: { count: 'notes/count@1.1.0' } })
  const row = { resource, port, contract, contractSha256, from, fromSha256, to, toSha256 }
  await write(file('policy.json'), { sources, providers: {} })
  const marker = `import { writeFileSync } from 'node:fs'
    writeFileSync(${JSON.stringify(file('unexpected-call'))}, 'called')
    throw Error('unexpected provider execution')`
  await writeFile(file('provider.mjs'), marker)
  const providers = {}
  for (const name of ['notes/source', 'notes/target'])
    providers[name] = { runner: 'node', file: 'provider.mjs', sha256: sha(marker), packages: [name] }
  await write(file('granted.json'), { sources, providers })
  await write(file('withdrawn.json'), {
    sources: { notes: { ...sources.notes, revoked: [fromSha256] } },
    providers: {},
  })

  const before = await inventory()
  for (const path of ['policy.json', 'granted.json']) {
    const { stdout, stderr } = await cli(cwd, resource, port, from, to, '--policy', path)
    assert.equal(stderr, '')
    assert.equal(stdout, pretty(row))
  }
  const unavailable = /Choose two signed component releases/
  await denied(cwd, [resource, port, from, 'notes/target@2.0.0', ...policy], unavailable)
  await denied(cwd, [resource, port, from, to, '--policy', 'withdrawn.json'], unavailable)
  await denied(cwd, [resource, port, from, 'notes/source@1.1.0', ...policy], /in-place update/)
  const incompatible = /same signed capability/
  await denied(cwd, [resource, 'absent', from, to, ...policy], incompatible)
  await denied(cwd, [resource, port, from, 'notes/other@1.0.0', ...policy], incompatible)
  assert.deepEqual(await inventory(), before)

  // Keep the JSON valid and the same release identity, but alter the signed bytes.
  const entry = file('registry/' + contractSha256 + '.json')
  await writeFile(entry, (await readFile(entry, 'utf8')) + ' ')
  const changed = await inventory()
  await denied(cwd, args, /Digest mismatch for notes\/count@1\.0\.0/)
  assert.deepEqual(await inventory(), changed)
})
