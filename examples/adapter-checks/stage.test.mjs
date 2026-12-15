// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { digest, sha } from './json.mjs'
import { checkStage, stageReviewed } from './stage.mjs'

async function fixture(t, language = 'node') {
  const root = await mkdtemp(join(tmpdir(), 'orgkit stage '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const stage = join(root, 'staged')
  const code = join(stage, 'code')
  await mkdir(code, { recursive: true })
  const names =
    language === 'node'
      ? ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json']
      : ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json']
  const bytes = new Map()
  for (const name of names) {
    const data = Buffer.from('local · ' + name + '\r\n')
    bytes.set(name, data)
    await writeFile(join(code, name), data)
  }
  const files = [...bytes].map(([name, data]) => [name, sha(data)])
  const component = { name: 'author/updates', provider: 'author/updates', version: '2.1.0' }
  const review = {
    language,
    component: 'author/updates@2.1.0',
    componentDigest: sha(JSON.stringify(component, null, 2) + '\n'),
    entry: names[1],
    inventory: digest(files),
    files,
  }
  const plan = { statement: { predicate: { revision: { commit: 'a'.repeat(40) } } } }
  const prepared = { bytes, component, review, plan }
  const publication = {
    component: review.component,
    componentDigest: review.componentDigest,
    componentSigner: sha('author'),
    adapter: 'other/bridge@1.2.0',
    adapterSigner: sha('other'),
    release: sha('release'),
    entry: review.entry,
    inventory: review.inventory,
  }
  const check = () => checkStage(prepared, publication, stage)
  return { root, stage, code, prepared, publication, check, handler: join(code, names[2]) }
}

const changed = /^Error: Expected exactly the reviewed adapter files in the staging directory$/
for (const language of ['node', 'python']) {
  test(language + ' stage audit checks every reviewed byte, entry and inventory', async (t) => {
    const { check, publication, prepared, code } = await fixture(t, language)
    assert.equal(await check(), true)
    for (const [name, original] of prepared.bytes) {
      const path = join(code, name)
      await writeFile(path, Buffer.alloc(original.length))
      await assert.rejects(check(), changed)
      await writeFile(path, original)
    }
    for (const key of ['inventory', 'entry', 'component', 'componentDigest']) {
      const original = publication[key]
      publication[key] = sha('other')
      await assert.rejects(check(), changed)
      publication[key] = original
    }
    assert.equal(await check(), true)
    prepared.bytes.set('LICENSE', Buffer.from('Edited'))
    await assert.rejects(check(), changed)
  })
}

test('stage audit refuses extra files, missing files and empty subdirectories', async (t) => {
  const { stage, code, check, handler } = await fixture(t)
  for (const path of [join(stage, 'extra.json'), join(code, 'unreviewed.mjs')]) {
    await writeFile(path, 'unexpected')
    await assert.rejects(check(), changed)
    await unlink(path)
  }
  await unlink(handler)
  await assert.rejects(check(), changed)
  await mkdir(handler)
  await assert.rejects(check(), changed)
})

test('identical file bytes do not permit hard links or directory aliases', async (t) => {
  const { root, check, handler, code, stage } = await fixture(t)
  const other = join(root, 'other')
  await link(handler, other)
  await assert.rejects(check(), changed)
  await unlink(other)
  assert.equal(await check(), true)
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  for (const path of [code, stage]) {
    await rename(path, other)
    await symlink(other, path, type)
    await assert.rejects(check(), changed)
    await unlink(path)
    await rename(other, path)
  }
  if (process.platform !== 'win32') {
    await rename(handler, other)
    await symlink(other, handler)
    await assert.rejects(check(), changed)
  }
})

test('staging cannot reuse an existing directory, granted policy or unpinned checkout', async (t) => {
  const { root, stage, check, publication, prepared } = await fixture(t)
  const policy = join(root, 'policy.json')
  const path = join(root, 'new')
  const stageAt = (dir) => stageReviewed(prepared, publication, dir, policy)
  const failed =
    /^Error: Adapter staging failed\. Check the new directory, policy and verified publication\.$/
  await writeFile(policy, JSON.stringify({ sources: {}, providers: {} }))
  await assert.rejects(stageAt(stage), failed)
  assert.equal(await check(), true)
  await writeFile(policy, JSON.stringify({ sources: {}, providers: { other: {} } }))
  await assert.rejects(stageAt(path), failed)
  await writeFile(policy, JSON.stringify({ sources: {}, providers: {} }))
  delete prepared.plan.statement.predicate.revision
  await assert.rejects(stageAt(path), failed)
  assert.deepEqual((await readdir(root)).sort(), ['policy.json', 'staged'])
})
