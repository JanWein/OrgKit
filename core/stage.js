import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ensure, regularBytes } from './io.js'
import { adapterFiles } from './release-bindings.js'

const changed = 'Staged adapter files changed'
const device = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i

// Preflight the complete tree before creating anything. The shared inventory
// check only permits portable ASCII segments. Also reject names that alias
// one another or a device on Windows, even when staging on a Unix host.
export function inspectStage({ files, payload }) {
  const tree = new Map()
  for (const [file] of files) {
    let folder = tree
    const parts = file.split('/')
    for (const [index, name] of parts.entries()) {
      ensure(!device.test(name) && !name.endsWith('.'), 'Invalid adapter path on Windows')
      const key = name.toLowerCase()
      const leaf = index === parts.length - 1
      const prior = folder.get(key)
      ensure(!prior || (!leaf && prior.children && prior.name === name), 'Conflicting adapter paths')
      if (leaf) {
        folder.set(key, { name, bytes: Buffer.from(payload[file], 'base64') })
        break
      }
      if (!prior) folder.set(key, { name, children: new Map() })
      folder = folder.get(key).children
    }
  }
  return tree
}

async function create(directory, tree) {
  await mkdir(directory, { mode: 0o700 })
  for (const { name, children, bytes } of tree.values()) {
    const path = join(directory, name)
    if (children) await create(path, children)
    else await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
  }
}

function unchanged(original, current) {
  ensure(
    original.dev === current.dev &&
      original.ino === current.ino &&
      original.nlink === current.nlink &&
      original.size === current.size &&
      original.ctimeNs === current.ctimeNs &&
      original.mtimeNs === current.mtimeNs,
    changed,
  )
}

async function check(directory, tree) {
  const original = await lstat(directory, { bigint: true })
  ensure(original.isDirectory() && !original.isSymbolicLink(), changed)
  const names = await readdir(directory)
  ensure(
    names.length === tree.size && names.every((name) => tree.get(name.toLowerCase())?.name === name),
    changed,
  )
  for (const { name, children, bytes } of tree.values()) {
    const path = join(directory, name)
    if (children) await check(path, children)
    else ensure((await regularBytes(path, bytes.length, changed)).equals(bytes), changed)
  }
  unchanged(original, await lstat(directory, { bigint: true }))
}

// The caller owns the parent directory and has verified the signed manifest.
export async function stageFiles(directory, adapter) {
  const root = resolve(directory)
  const tree = inspectStage(adapterFiles(adapter))
  await create(root, tree)
  await check(root, tree)
}

export async function verifyStage(directory, adapter) {
  await check(resolve(directory), inspectStage(adapterFiles(adapter)))
}
