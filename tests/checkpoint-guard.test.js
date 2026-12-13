import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, symlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { backup, inventory, restore, treeDigest } from '../core/artifacts.js'
import { baselinePath, separateBaseline } from '../core/baseline.js'
import { digest, read, write } from '../core/io.js'
import { scratch } from './support.js'

async function local(t) {
  const saved = process.env.ORGKIT_REVOCATIONS
  delete process.env.ORGKIT_REVOCATIONS
  t.after(() => {
    if (saved === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = saved
  })
  const root = await scratch(t)
  const file = (name) => resolve(root, name)
  const stores = file('stores.json')
  const archive = file('checkpoint')
  const destination = file('recovered')
  const index = resolve(archive, 'manifest.json')
  await write(stores, { archive: 'live', empty: 'empty' })
  await mkdir(file('empty'))
  await write(file('live/records.json'), { ticket: 1 })
  const pin = await treeDigest(file('live'))
  await mkdir(file('live/archive/reports'), { recursive: true })
  assert.equal(await treeDigest(file('live')), pin)
  return { file, stores, archive, index, destination }
}

test('backups preserve empty leaves, check them before restore and retain file-only bundle pins', async (t) => {
  const { stores, archive, index, destination } = await local(t)
  const { sha256 } = await backup(stores, archive)
  const image = await read(index)
  assert.deepEqual(image.emptyDirectories, { archive: ['archive/reports'], empty: [] })
  assert.deepEqual(image.stores.archive, await inventory(resolve(archive, 'archive')))
  const reports = resolve(archive, 'archive/archive/reports')
  await rename(reports, reports + '-other')
  await assert.rejects(restore(archive, destination, sha256), /Backup data changed/)
  assert.equal(existsSync(destination), false)
  await rename(reports + '-other', reports)
  await write(index, { ...image, emptyDirectories: { archive: ['../outside'], empty: [] } })
  await assert.rejects(restore(archive, destination, sha256), /trusted backup digest/)
  await assert.rejects(restore(archive, destination, digest(await read(index))), /Backup data changed/)
  assert.equal(existsSync(destination), false)
  await write(index, image)
  await restore(archive, destination, sha256)
  assert.deepEqual(await readdir(resolve(destination, 'archive/archive/reports')), [])
  assert.deepEqual(await readdir(resolve(destination, 'empty')), [])
})

test('old file-only manifests restore exactly their original inventory', async (t) => {
  const { stores, archive, index, destination } = await local(t)
  await backup(stores, archive)
  const old = await read(index)
  delete old.emptyDirectories
  await write(index, old)
  await restore(archive, destination, digest(old))
  assert.deepEqual(await read(resolve(destination, 'archive/records.json')), { ticket: 1 })
  assert.deepEqual(await readdir(resolve(destination, 'archive')), ['records.json'])
})

test('operator denials stay outside source, backup, recovered and service roots, including aliases', async (t) => {
  const { file, stores, archive, destination } = await local(t)
  const denied = /outside service storage/
  for (const root of [file('live'), archive]) {
    process.env.ORGKIT_REVOCATIONS = resolve(root, 'denials.json')
    await assert.rejects(backup(stores, archive), denied)
    assert.equal(existsSync(archive), false)
    await assert.rejects(separateBaseline([root], true), denied)
  }
  process.env.ORGKIT_REVOCATIONS = file('independent/list.json')
  await assert.rejects(separateBaseline([file('live')], true), /Missing revocation baseline/)
  await write(baselinePath(), {
    apiVersion: 'orgkit/revocations-v1',
    publishers: [{ namespace: 'team', fingerprint: 'a'.repeat(64), revoked: ['b'.repeat(64)] }],
  })
  await separateBaseline([file('live')], true)
  const { sha256 } = await backup(stores, archive)
  for (const root of [archive, destination]) {
    process.env.ORGKIT_REVOCATIONS = resolve(root, 'empty/floor.json')
    await assert.rejects(restore(archive, destination, sha256), denied)
    assert.equal(existsSync(destination), false)
  }
  await symlink(file('live'), file('alias'), process.platform === 'win32' ? 'junction' : 'dir')
  process.env.ORGKIT_REVOCATIONS = file('alias/missing/guard.json')
  await assert.rejects(separateBaseline([file('live')]), denied)
})
