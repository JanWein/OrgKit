// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto'
import { lstat, open, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const digest = (value) => sha(JSON.stringify(value))
export const check = (condition) => {
  if (!condition) throw Error('Inconsistent portfolio evidence')
}
export const hex = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
export function fields(obj, ...keys) {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length &&
      keys.every((key) => Object.hasOwn(obj, key)),
  )
}

// JSON.parse keeps the last occurrence, including keys with escaped aliases.
// Every object member accounts for one colon outside a JSON string.
export function parseJSON(bytes) {
  const text =
    typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  check(Buffer.byteLength(text) <= 1024 * 1024)
  const value = JSON.parse(text)
  let members = 0
  function visit(v, depth) {
    check(depth < 48)
    if (typeof v === 'number') check(Number.isFinite(v))
    if (typeof v === 'string') check(v.isWellFormed())
    if (v && typeof v === 'object') {
      const keys = Object.keys(v)
      if (!Array.isArray(v)) members += keys.length
      for (const key of keys) {
        check(key.isWellFormed() && !['__proto__', 'constructor', 'prototype'].includes(key))
        visit(v[key], depth + 1)
      }
    }
  }
  visit(value, 0)
  check(text.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length === members + 1)
  return value
}

// Installation data cannot choose arbitrary paths for the examiner to read.
// The caller supplies the trusted private directory, quiescent during capture.
export async function checkedPath(base, relative) {
  let path = resolve(base)
  check((await lstat(path)).isDirectory())
  for (const segment of relative.split('/')) {
    check(/^[A-Za-z0-9_.@-]+$/.test(segment) && !segment.endsWith('.'))
    path = resolve(path, segment)
    check(!(await lstat(path)).isSymbolicLink())
  }
  check((await lstat(path)).isFile())
  return path
}

export async function fileBytes(path) {
  check((await lstat(path)).isFile())
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size > 0 && stat.size <= 1024 * 1024)
    const bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    check(offset === stat.size)
    return bytes.subarray(0, offset)
  } finally {
    await file.close()
  }
}
export const readBytes = async (base, relative) => fileBytes(await checkedPath(base, relative))
export const readJSON = async (base, relative) => parseJSON(await readBytes(base, relative))

export const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n')
export const load = async (path) => parseJSON(await fileBytes(path))
export async function pinned(path, expected) {
  check(hex(expected))
  const bytes = await fileBytes(path)
  check(sha(bytes) === expected)
  const data = parseJSON(bytes)
  check(bytes.equals(encode(data)))
  return data
}
export async function save(path, data) {
  const bytes = encode(data)
  check(bytes.length <= 1024 * 1024)
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
  return sha(bytes)
}
