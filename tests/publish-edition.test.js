// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, lstat, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { inventory } from '../core/artifacts.js'
import { sha } from '../core/io.js'
import { keygen, openCatalog } from '../core/registry.js'
import { receive } from '../examples/project-directory/activate.mjs'
import { publishEdition } from '../examples/project-directory/publish-edition.mjs'
import { scratch } from './support.js'

const cli = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['examples/project-directory/publish-edition.mjs', ...args], {
      windowsHide: true,
      encoding: 'utf8',
      stdio: 'pipe',
    }),
  )

test('publish later editions with the same keys and unchanged original signed bytes', async (t) => {
  const base = await scratch(t)
  const keys = resolve(base, 'issuer keys')
  let prior
  for (const stage of [0, 1, 2]) {
    const dir = resolve(base, 'edition ' + stage)
    const approved =
      stage === 1
        ? cli(dir, keys, '1', prior.approved.policy, prior.approved.sha256)
        : await publishEdition(dir, keys, stage, prior?.approved)
    assert.deepEqual(approved, {
      policy: resolve(await realpath(dir), 'policy.json'),
      sha256: sha(await readFile(approved.policy)),
    })
    const catalog = await openCatalog(approved.policy)
    assert.equal(catalog.packages.size, 12 + stage * 4)
    assert.deepEqual(catalog.policy.providers, {})
    assert.equal(new Set([...catalog.packages.values()].map((r) => r.signer)).size, 3)
    const accepted = await receive(approved, [0, 1, 2].slice(0, stage + 1), { strict: true })
    assert.deepEqual(accepted.proofs, catalog.proofs)
    for (const [file] of await inventory(dir, true))
      assert.doesNotMatch(await readFile(resolve(dir, file), 'utf8'), /PRIVATE KEY/)
    if (prior) {
      for (const [id, proof] of prior.catalog.proofs) assert.deepEqual(catalog.proofs.get(id), proof)
      assert.deepEqual(await inventory(prior.dir), prior.files)
      assert.deepEqual(await inventory(keys), prior.keys)
    }
    prior = { approved, dir, catalog, files: await inventory(dir), keys: await inventory(keys) }
  }
})

test('wrong predecessor, digest, signing key or modified source cannot produce a new snapshot', async (t) => {
  const base = await scratch(t)
  const keys = resolve(base, 'keys')
  const target = resolve(base, 'next')
  const first = cli(resolve(base, 'first'), keys, '0')
  assert.throws(() => cli(target, keys, '1', first.policy), /Usage/)
  await assert.rejects(publishEdition(target, keys, 2, first), /exact cumulative edition/)
  await assert.rejects(
    publishEdition(target, keys, 1, { ...first, sha256: '0'.repeat(64) }),
    /Approved project policy changed/,
  )
  const second = await publishEdition(resolve(base, 'second'), keys, 1, first)
  await assert.rejects(publishEdition(target, keys, 1, second), /exact cumulative edition/)
  const other = await keygen(resolve(base, 'other'))
  await writeFile(resolve(keys, 'forge.key'), await readFile(other.privateKey))
  await writeFile(resolve(keys, 'forge.pub'), await readFile(other.publicKey))
  await assert.rejects(publishEdition(target, keys, 1, first), /Signing key differs/)
  const { location, snapshot } = (await openCatalog(first.policy)).policy.sources.forge
  const file = resolve(dirname(first.policy), location, Object.values(snapshot)[0] + '.json')
  await appendFile(file, ' ')
  await assert.rejects(publishEdition(target, keys, 1, first), /Digest mismatch/)
  await assert.rejects(lstat(target), { code: 'ENOENT' })
})

test('key storage, previous release and fresh public destinations cannot overlap', async (t) => {
  const base = await scratch(t)
  const keys = resolve(base, 'keys')
  const target = resolve(base, 'first')
  await assert.rejects(publishEdition(target, target, 0), /separate/)
  await assert.rejects(publishEdition(base, keys, 0), /new directory/)
  await assert.rejects(lstat(keys), { code: 'ENOENT' })
  const first = await publishEdition(target, keys, 0)
  const before = await inventory(base)
  await assert.rejects(publishEdition(target, keys, 1, first), /new directory/)
  for (const dir of [keys, target])
    await assert.rejects(publishEdition(resolve(dir, 'next'), keys, 1, first), /separate/)
  assert.deepEqual(await inventory(base), before)
  const alias = resolve(base, 'alias')
  await symlink(keys, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(publishEdition(resolve(alias, 'next'), keys, 1, first), /separate/)
})
