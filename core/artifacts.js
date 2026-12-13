import { lstat, readdir, mkdir, writeFile, copyFile, constants } from 'node:fs/promises'
import { resolve, dirname, relative, isAbsolute } from 'node:path'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { ensure, digest, read, pretty } from './io.js'

async function fileDigest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

// Services keep an exclusive transaction for their lifetime. The lock is
// released by the OS if a process exits without running its shutdown hook.
export async function storageLease(path) {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE')
    return db
  } catch (error) {
    db.close()
    if (error.errcode === 5) throw Error('Storage in use. Stop all writers before continuing.')
    throw error
  }
}

// Never follow symlinks out of a code or storage tree.
export async function inventory(root, bundle = false) {
  const entries = []
  async function visit(name) {
    const path = resolve(root, name)
    const info = await lstat(path)
    ensure(!info.isSymbolicLink(), 'Links are not portable')
    if (info.isDirectory()) {
      for (const child of (await readdir(path)).sort()) {
        ensure(!/\.lock$/.test(child), 'Stop writers before taking a snapshot')
        if (bundle)
          ensure(
            /^[\w@-][\w@.-]{0,100}$/.test(child) && !/\.(key|pem|pfx|secret|sqlite)$/i.test(child),
            'Unexpected distribution file ' + child,
          )
        await visit(name ? name + '/' + child : child)
      }
    } else {
      ensure(info.isFile() && name, 'Expected directory of regular files')
      entries.push([name, await fileDigest(path)])
    }
  }
  await visit('')
  return entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}
export const treeDigest = async (root) => digest(await inventory(root, true))
function outside(parent, child) {
  const path = relative(parent, child)
  return path === '..' || /^\.\.[\\/]/.test(path) || isAbsolute(path)
}
async function copyTree(from, to, files) {
  ensure(outside(from, to) && outside(to, from), 'Source and destination overlap')
  await mkdir(to, { mode: 0o700 })
  for (const [name] of files) {
    const path = resolve(to, name)
    ensure(!outside(to, path), 'Invalid archive path')
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await copyFile(resolve(from, name), path, constants.COPYFILE_EXCL)
  }
  ensure(digest(await inventory(to)) === digest(files), 'Copy verification failed')
}
export async function backup(config, destination) {
  const roots = await read(config)
  const leases = []
  try {
    for (const dir of Object.values(roots)) {
      const root = resolve(dirname(config), dir)
      const info = await lstat(root)
      ensure(info.isDirectory() && !info.isSymbolicLink(), 'Invalid store directory')
      for (const filename of ['leader.sqlite', '.orgkit-worker.sqlite']) {
        const path = resolve(root, filename)
        const info = await lstat(path).catch((e) => {
          if (e.code !== 'ENOENT') throw e
        })
        if (!info) continue
        ensure(info.isFile() && !info.isSymbolicLink(), 'Invalid storage lease')
        leases.push(await storageLease(path))
      }
    }
    return await snapshot(config, roots, destination)
  } finally {
    for (const lock of leases) lock.close()
  }
}
async function snapshot(config, roots, destination) {
  const manifest = { apiVersion: 'orgkit/backup-v1', created: new Date().toISOString(), stores: {} }
  const sources = []
  for (const [name, path] of Object.entries(roots)) {
    ensure(/^[a-z][a-z0-9-]{0,47}$/.test(name), 'Invalid storage identifier')
    const root = resolve(dirname(config), path)
    ensure(outside(root, resolve(destination)), 'Backup must be outside source')
    sources.push([name, root])
    manifest.stores[name] = await inventory(root)
  }
  ensure(sources.length, 'No stores supplied')
  await mkdir(destination, { mode: 0o700 })
  for (const [name, root] of sources)
    await copyTree(root, resolve(destination, name), manifest.stores[name])
  for (const [name, root] of sources)
    ensure(
      digest(await inventory(root)) === digest(manifest.stores[name]),
      'Storage changed during backup',
    )
  await writeFile(resolve(destination, 'manifest.json'), pretty(manifest), { flag: 'wx', mode: 0o600 })
  return { sha256: digest(manifest), stores: Object.keys(roots) }
}
export async function restore(source, target, expected) {
  const manifest = await read(resolve(source, 'manifest.json'))
  ensure(
    manifest.apiVersion === 'orgkit/backup-v1' && digest(manifest) === expected,
    'Expected a trusted backup digest',
  )
  for (const [name, files] of Object.entries(manifest.stores)) {
    ensure(
      /^[a-z][a-z0-9-]{0,47}$/.test(name) &&
        digest(await inventory(resolve(source, name))) === digest(files),
      'Backup data changed',
    )
  }
  ensure(outside(resolve(source), resolve(target)), 'Restore outside backup')
  await mkdir(target, { mode: 0o700 })
  for (const [name, files] of Object.entries(manifest.stores))
    await copyTree(resolve(source, name), resolve(target, name), files)
  return { restored: Object.keys(manifest.stores), created: manifest.created }
}
