import { createReadStream } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { applyIntakeBaseline, loadPolicy } from './baseline.js'
import { bounded, serviceURL } from './http.js'
import { checkedDocument, ensure } from './io.js'
import { publicFingerprint } from './publisher.js'
import { validatePolicy } from './schema.js'

const hex = z.string().regex(/^[a-f0-9]{64}$/)
const namespace = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const name = '[a-z][a-z0-9-]{0,47}/[a-z][a-z0-9-]{0,47}'
const provider = z.string().regex(new RegExp('^' + name + '$'))
const exact = z
  .string()
  .regex(new RegExp('^' + name + '@(0|[1-9][0-9]{0,8})(\\.(0|[1-9][0-9]{0,8})){2}$'))
const publisher = z.strictObject({
  fingerprint: hex,
  location: z.string().min(1).max(500),
  listing: hex.optional(),
  expires: z.string().min(10).optional(),
  snapshot: z.record(exact, hex).meta({ minProperties: 1, maxProperties: 512 }).optional(),
  revoked: z.array(hex).max(512).meta({ uniqueItems: true }).optional(),
  tokenEnv: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
})
export const adapterMappings = z
  .record(provider, exact)
  .refine((value) => Object.keys(value).length <= 256, 'Too many adapter mappings')
  .meta({ maxProperties: 256 })
export const intakeSchema = z.strictObject({
  apiVersion: z.literal('orgkit/intake-v1'),
  publishers: z
    .record(namespace, publisher)
    .refine((value) => Object.keys(value).length <= 100, 'Too many publishers')
    .meta({ maxProperties: 100 }),
  adapters: adapterMappings.optional(),
})

function localPath(value) {
  const drive = process.platform === 'win32' && /^[a-z]:[\\/](?![\\/])/i.test(value)
  return (
    value.trim() === value &&
    !/^[\\/]{2}|[\x00-\x1f\x7f]/.test(value) &&
    !(drive ? value.slice(2) : value).includes(':')
  )
}

function remoteRegistry(value) {
  try {
    const url = serviceURL(value)
    return (
      (value === url.origin || value === url.origin + url.pathname) &&
      url.port !== '0' &&
      !url.hostname.endsWith('.') &&
      !url.pathname.includes('//') &&
      !/%(?:2f|5c)|%(?![0-9a-f]{2})/i.test(url.pathname)
    )
  } catch {
    // URL errors can contain credentials. Never forward the input.
    return false
  }
}

function checkSource({ location, expires, tokenEnv }) {
  ensure(
    remoteRegistry(location) || (localPath(location) && !tokenEnv),
    'Invalid intake registry location or credential configuration',
  )
  ensure(!expires || Number.isFinite(Date.parse(expires)), 'Invalid publisher expiry')
}

export async function intakeSources(file) {
  const result = intakeSchema.safeParse(await checkedDocument(file, 'Intake configuration'))
  ensure(result.success, 'Invalid intake configuration')
  const { publishers: sources, adapters = {} } = result.data
  // Reuse policy checks, including snapshot ownership, without reading a key.
  const pins = {}
  for (const [ns, { listing, ...source }] of Object.entries(sources)) {
    checkSource(source)
    pins[ns] = { ...source, publicKey: 'pending.pub' }
  }
  if (Object.keys(pins).length) validatePolicy({ sources: pins, providers: {} })
  await applyIntakeBaseline(sources)
  return { base: dirname(resolve(file)), sources, adapters }
}

async function readIntakePolicy(file) {
  const data = await checkedDocument(file, 'Operator policy')
  // A configured revocation baseline may open active keys inside loadPolicy.
  if (data?.sources && typeof data.sources === 'object')
    for (const source of Object.values(data.sources))
      if (typeof source?.publicKey === 'string')
        ensure(localPath(source.publicKey), 'Expected a local publisher key')
  return data
}

export async function intakePolicy(file) {
  const base = dirname(resolve(file))
  const policy = await loadPolicy(file, readIntakePolicy)
  const sources = {}
  for (const [ns, { publicKey, previousKeys, transition, ...source }] of Object.entries(
    policy.sources,
  )) {
    checkSource(source)
    const key = await bounded(createReadStream(resolve(base, publicKey)), 4096)
    const fingerprint = publicFingerprint(key)
    ensure(
      !source.fingerprint || source.fingerprint === fingerprint,
      'Publisher key differs from approved fingerprint',
    )
    sources[ns] = { ...source, fingerprint }
  }
  return { base, sources, adapters: {} }
}
