import { z } from 'zod'
import { ensure } from './io.js'

export const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const value = z.json()
const vector = z.strictObject({
  id,
  inputs: z.record(id, value),
  expected: value,
  reads: z
    .array(z.strictObject({ action: id, input: value, expected: value }))
    .max(8)
    .optional(),
  events: z
    .array(z.strictObject({ event: id, data: value }))
    .max(100)
    .optional(),
})
export const behaviorSchema = z.strictObject({
  apiVersion: z.literal('orgkit/behavior-v1'),
  cases: z.array(vector).min(1).max(16),
})

export function readSuite(spec) {
  ensure(spec && Buffer.byteLength(JSON.stringify(spec)) <= 65536, 'Missing or oversized behavior suite')
  const suite = behaviorSchema.parse(spec)
  ensure(new Set(suite.cases.map((item) => item.id)).size === suite.cases.length, 'Duplicate case ID')
  return suite
}

// Walk exactly the same placeholders for static planning and for the runner.
export function transformFixtures(value, resolve) {
  if (Array.isArray(value)) return value.map((v) => transformFixtures(v, resolve))
  if (!value || typeof value !== 'object') return value
  if (Object.hasOwn(value, '$fixture')) {
    const name = value.$fixture
    ensure(
      Object.keys(value).length === 1 &&
        id.safeParse(name).success &&
        name !== 'prototype' &&
        name !== 'constructor',
      'Missing or invalid fixture',
    )
    return resolve(name)
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, transformFixtures(v, resolve)]))
}
