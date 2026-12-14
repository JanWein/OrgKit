import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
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
export async function checkedDocument(file, label = 'JSON') {
  // The end offset is inclusive. Read at most one byte past the limit.
  const bytes = await buffer(createReadStream(file, { end: MAX_BYTES }))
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
