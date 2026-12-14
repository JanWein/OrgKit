import { createReadStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createPublicKey } from 'node:crypto'
import { z } from 'zod'
import semver from 'semver'
import { inspectProfile } from './ecosystem.js'
import { serviceFields } from './config.js'
import { bearer, bounded, listen, matches, secret, serviceURL } from './http.js'
import { checkedDocument, digest, ensure, MAX_BYTES, parse, pretty, read } from './io.js'

const tokenEnv = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
const label = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const source = z.union([
  z.strictObject({ file: z.string().min(1) }),
  z.strictObject({ url: z.string().min(1), tokenEnv: tokenEnv.optional() }),
])
export const indexesSchema = z.strictObject({
  apiVersion: z.literal('orgkit/indexes-v1'),
  indexes: z.record(label, source),
})
export const marketSchema = z.strictObject({
  apiVersion: z.literal('orgkit/market-v1'),
  ...serviceFields,
  access: z.union([z.strictObject({ public: z.literal(true) }), z.strictObject({ tokenEnv })]),
})

function checked(item) {
  const { packages, fingerprint, ...data } = inspectProfile(item)
  const publicKey = createPublicKey(item.publicKey).export({ format: 'pem', type: 'spki' }).toString()
  const envelope = {
    data: { ...data, packages },
    publicKey,
    signature: Buffer.from(item.signature, 'base64').toString('base64'),
  }
  return { publisher: { ...data, fingerprint }, packages, envelope, listing: digest(envelope) }
}
const terms = (query) => {
  ensure(typeof query === 'string' && query.length <= 160, 'Use up to 160 search characters')
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}
function relevant(p, item, words) {
  const text = [
    p.owner,
    p.license,
    item.kind,
    item.name + '@' + item.version,
    item.title,
    item.description,
    ...item.offers,
    ...item.requires,
  ]
    .join(' ')
    .toLowerCase()
  return words.every((w) => text.includes(w))
}
function items(value) {
  const list = Array.isArray(value) ? value : [value]
  ensure(list.length <= 128, 'Too many publisher profiles')
  return list
}
const readIndex = async (file) => parse(await bounded(createReadStream(file), MAX_BYTES))

// The service reads only a curated file. It has no endpoint for registering URLs,
// uploading releases, signing packages or changing a consumer's trust policy.
export async function market(file) {
  const config = marketSchema.parse(await read(file))
  const base = dirname(resolve(file))
  const token = config.access.public ? null : secret(config.access.tokenEnv)
  const snapshots = items(await readIndex(resolve(base, config.storage))).map(checked)
  ensure(
    Buffer.byteLength(JSON.stringify(snapshots.map((s) => s.envelope))) <= MAX_BYTES,
    'Index too large',
  )
  return listen({ ...config, base }, async (req, res, send) => {
    if (token && !matches(bearer(req), token)) return send(401, { error: 'Read denied' })
    if (req.method !== 'GET' || !/^\/v1\/profiles(?:\?.*)?$/.test(req.url))
      return send(404, { error: 'Unknown route' })
    const params = new URL(req.url, 'http://localhost').searchParams
    ensure([...params.keys()].every((k) => k === 'q') && params.getAll('q').length <= 1, 'Invalid query')
    const words = terms(params.get('q') || '')
    const now = Date.now()
    const result = snapshots.filter(
      (s) =>
        Date.parse(s.publisher.expires) > now &&
        (!words.length || s.packages.some((item) => relevant(s.publisher, item, words))),
    )
    send(
      200,
      result.map((s) => s.envelope),
    )
  })
}
async function load(base, source) {
  if (source.file) return readIndex(resolve(base, source.file))
  const url = serviceURL(source.url)
  const headers = { Accept: 'application/json' }
  if (source.tokenEnv) headers.Authorization = 'Bearer ' + secret(source.tokenEnv)
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Error('Index HTTP ' + response.status)
  }
  return parse(await bounded(response.body, MAX_BYTES))
}

function collect(documents) {
  const sources = [],
    errors = [],
    snapshots = new Map()
  for (const [name, doc] of documents) {
    if (doc.error) {
      errors.push({ source: name, error: doc.error })
      continue
    }
    const report = { name, accepted: 0, rejected: 0 }
    sources.push(report)
    for (const [index, item] of doc.list.entries()) {
      try {
        const entry = checked(item)
        const { listing } = entry
        report.accepted++
        if (snapshots.has(listing)) {
          snapshots.get(listing).indexes.add(name)
          continue
        }
        snapshots.set(listing, { ...entry, indexes: new Set([name]) })
      } catch (e) {
        report.rejected++
        errors.push({
          source: name,
          index,
          error: e.message === 'Expired profile' ? 'Expired profile' : 'Invalid signed profile',
        })
      }
    }
  }
  return { snapshots, errors, sources }
}

function collate(documents, query, offset, save) {
  const words = terms(query)
  ensure(Number.isSafeInteger(offset) && offset >= 0, 'Invalid page offset')
  const { snapshots, errors, sources } = collect(documents)
  const identities = new Map(),
    revisions = new Map()
  for (const { publisher, packages } of snapshots.values()) {
    if (!identities.has(publisher.namespace)) identities.set(publisher.namespace, new Set())
    identities.get(publisher.namespace).add(publisher.fingerprint)
    for (const item of packages) {
      if (!item.sha256) continue
      const ref = item.name + '@' + item.version
      if (!revisions.has(ref)) revisions.set(ref, new Set())
      revisions.get(ref).add(item.sha256)
    }
  }
  const matches = []
  for (const { listing, publisher, packages, indexes } of snapshots.values()) {
    for (const item of packages) {
      if (!relevant(publisher, item, words)) continue
      const ref = item.name + '@' + item.version
      matches.push({
        listing,
        publisher,
        ...item,
        indexes: [...indexes],
        conflictingKeys: identities.get(publisher.namespace).size > 1,
        conflictingDigests: revisions.get(ref)?.size > 1,
      })
    }
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  matches.sort(
    (a, b) => cmp(a.name, b.name) || semver.rcompare(a.version, b.version) || cmp(a.listing, b.listing),
  )
  const page = []
  let bytes = 0
  for (const m of matches.slice(offset, offset + 50)) {
    const n = Buffer.byteLength(JSON.stringify(m))
    if (bytes + n > MAX_BYTES && page.length) break
    bytes += n
    page.push(m)
  }
  const result = {
    matches: page,
    total: matches.length,
    sources,
    errors,
    next: offset + page.length < matches.length ? offset + page.length : null,
  }
  if (save) {
    ensure(
      matches.some((m) => m.listing === save.listing),
      'Selected listing missing or changed',
    )
    return writeFile(save.file, pretty(snapshots.get(save.listing).envelope), {
      flag: 'wx',
      mode: 0o600,
    }).then(() => result)
  }
  return result
}
export function compare(profiles, query = '', offset = 0) {
  return collate([['upload', { list: items(profiles) }]], query, offset)
}

async function loadIndexes(file, config) {
  const indexes = Object.entries(config.indexes)
  ensure(indexes.length >= 1 && indexes.length <= 8, 'Configure one to eight indexes')
  const base = dirname(resolve(file))
  return Promise.all(
    indexes.map(async ([name, source]) => {
      try {
        return [name, { list: items(await load(base, source)) }]
      } catch (e) {
        return [
          name,
          { error: /^Index HTTP \d+$/.test(e.message) ? e.message : 'Index unavailable or invalid' },
        ]
      }
    }),
  )
}

// Keep every verified listing for the caller's comparison, including conflicts
// outside the first search page. Publisher locations are never contacted here.
export async function intakeIndexes(file) {
  ensure(file, 'No indexes configured')
  const data = await checkedDocument(file, 'Intake indexes').catch((error) => {
    if (error.code) throw new Error('Intake indexes unavailable or invalid')
    throw error
  })
  const config = indexesSchema.safeParse(data)
  ensure(config.success, 'Invalid intake indexes')
  return collect(await loadIndexes(file, config.data))
}

// Search locally, including conflict detection before filtering. The same bytes
// and credentials go to an index regardless of the user's business requirements.
export async function search(file, query = '', offset = 0, save) {
  ensure(file, 'No indexes configured')
  const config = indexesSchema.parse(await read(file))
  return collate(await loadIndexes(file, config), query, offset, save)
}

// Browser callers can select a search term and offset only. File names, URLs,
// credentials and CLI export destinations never come from the request.
export function browse(file, data) {
  ensure(
    Object.keys(data).every((k) => ['query', 'offset', 'profiles'].includes(k)),
    'Unexpected search option',
  )
  if (Object.hasOwn(data, 'profiles')) return compare(data.profiles, data.query, data.offset)
  return search(file, data.query, data.offset)
}
