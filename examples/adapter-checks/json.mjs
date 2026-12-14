// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto'
import { lstat, open } from 'node:fs/promises'

export const limit = 1024 * 1024
export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const digest = (value) => sha(JSON.stringify(value))
export function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

// JSON.parse discards earlier duplicate members. Count key separators in
// the original, outside strings, then compare with the parsed tree.
export function parse(bytes, max = limit) {
  try {
    if (Buffer.byteLength(bytes) > max) throw Error()
    const source =
      typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const value = JSON.parse(source)
    let members = 0
    function inspect(item, depth) {
      if (depth > 40) throw Error()
      if (
        typeof item === 'number' &&
        (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))
      )
        throw Error()
      if (typeof item === 'string' && !item.isWellFormed()) throw Error()
      if (item && typeof item === 'object') {
        const list = Array.isArray(item)
        for (const [k, v] of Object.entries(item)) {
          if (!k.isWellFormed() || ['__proto__', 'prototype', 'constructor'].includes(k)) throw Error()
          if (!list) members++
          inspect(v, depth + 1)
        }
      }
    }
    inspect(value, 0)
    if (members !== source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1) throw Error()
    return value
  } catch {
    throw Error('Expected bounded UTF-8 JSON with unique, safe member names')
  }
}

// Check before opening, then check the opened file and bound the read.
export async function file(path, max = limit) {
  const valid = (stat) => stat.isFile() && stat.nlink === 1 && stat.size <= max
  let handle
  try {
    const stat = await lstat(path)
    if (!valid(stat)) throw Error()
    handle = await open(path, 'r')
    const actual = await handle.stat()
    if (!valid(actual) || stat.ino !== actual.ino || stat.dev !== actual.dev) throw Error()
    const out = Buffer.alloc(actual.size + 1)
    let offset = 0
    while (offset < out.length) {
      const { bytesRead } = await handle.read(out, offset, out.length - offset, null)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== actual.size) throw Error()
    return out.subarray(0, offset)
  } catch {
    throw Error('Expected a bounded regular file without links')
  } finally {
    await handle?.close()
  }
}

export const read = async (path, max = limit) => parse(await file(path, max), max)
