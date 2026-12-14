import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { setTimeout as delay } from 'node:timers/promises'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const pretty = (value) => JSON.stringify(value, null, 2) + '\n'
export const digest = (value) => sha(JSON.stringify(value))
export const MAX_BYTES = 1024 * 1024
export function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

export function inspect(value, depth = 0) {
  ensure(depth <= 40, 'JSON exceeds maximum depth')
  if (typeof value === 'number') ensure(Number.isFinite(value), 'Non-finite number')
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      ensure(!['__proto__', 'prototype', 'constructor'].includes(k), 'Reserved property: ' + k)
      inspect(v, depth + 1)
    }
  }
  return value
}
export function parse(bytes, label = 'JSON') {
  try {
    return inspect(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')))
  } catch (e) {
    throw new Error(label + ': ' + (e instanceof SyntaxError ? 'invalid JSON' : e.message))
  }
}
export const read = async (file) => parse(await readFile(file), file)
// A policy approved for activation must be a regular file with one name.
// The operator must also protect its parent directories.
export async function regularBytes(path, limit, changed) {
  const original = await lstat(path, { bigint: true })
  ensure(original.isFile() && original.nlink === 1n && original.size <= BigInt(limit), changed)
  function unchanged(current) {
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
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  let bytes
  try {
    unchanged(await file.stat({ bigint: true }))
    bytes = await buffer(file.createReadStream({ autoClose: false, end: Number(original.size) }))
    ensure(BigInt(bytes.length) === original.size, changed)
    unchanged(await file.stat({ bigint: true }))
  } finally {
    await file.close()
  }
  unchanged(await lstat(path, { bigint: true }))
  return bytes
}

export async function checkedDocument(file, label = 'JSON') {
  // The end offset is inclusive. Read at most one byte past the limit.
  const bytes = await buffer(createReadStream(file, { end: MAX_BYTES }))
  return checkedJSON(bytes, label)
}
export function checkedJSON(bytes, label = 'JSON') {
  ensure(bytes.length <= MAX_BYTES, 'Message too large')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const data = parse(text, label)
  // JSON.parse drops earlier duplicate keys, including escaped spellings.
  // Compare the number of member separators outside strings before and after.
  const count = (json) => json.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length
  ensure(count(text) === count(JSON.stringify(data)), 'Duplicate key in ' + label.toLowerCase())
  return data
}
export async function optional(file, fallback) {
  try {
    return await read(file)
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw e
  }
}

// A Windows sync client can briefly hold an open handle without delete sharing.
// Retry the same atomic operation. Never truncate the previous state in place.
async function retryBusy(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (e) {
      if (attempt >= 7 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e
      await delay(25 * 2 ** attempt)
    }
  }
}

export async function write(file, value) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.' + randomUUID() + '.tmp'
  const handle = await open(tmp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(pretty(value))
      await handle.sync()
    } finally {
      await handle.close()
    }
    await retryBusy(() => rename(tmp, file))
  } catch (e) {
    await retryBusy(() => unlink(tmp)).catch(() => {})
    throw e
  }
}

export async function exclusive(file, fn) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const guard = await open(file, 'wx', 0o600).catch((e) => {
    if (e.code === 'EEXIST') throw new Error('Busy or stale lock: ' + file)
    throw e
  })
  try {
    await guard.writeFile(String(process.pid))
    return await fn()
  } finally {
    await guard.close()
    await retryBusy(() => unlink(file))
  }
}
