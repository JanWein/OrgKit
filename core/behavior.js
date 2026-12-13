import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { FlattenedSign, flattenedVerify } from 'jose'
import { z } from 'zod'
import { digest, ensure, inspect, parse } from './io.js'
import { compose } from './compose.js'
import { fingerprint, openCatalog } from './registry.js'
import { verifyPlan } from './conformance.js'
import { conform } from './schema.js'

const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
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
const hex = z.string().regex(/^[0-9a-f]{64}$/)
const date = z.iso.datetime()
const kind = 'https://in-toto.io/Statement/v1'
const predicateType = 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#v1'
const ref = z.string().regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@[0-9.]+$/)
export const statementSchema = z.strictObject({
  _type: z.literal(kind),
  predicateType: z.literal(predicateType),
  subject: z
    .array(z.strictObject({ name: ref, digest: z.strictObject({ sha256: hex }) }))
    .min(1)
    .max(1024),
  predicate: z.strictObject({
    contract: ref,
    port: id,
    suite: hex,
    fixtures: hex,
    blueprint: hex,
    completed: date,
    cases: z
      .array(
        z.strictObject({
          id,
          lock: hex,
          reads: z.number().int().min(0).max(8),
          events: z.number().int().min(0).max(100).nullable(),
        }),
      )
      .min(1)
      .max(16),
  }),
})
const header = { alg: 'Ed25519', typ: 'application/vnd.in-toto+json' }
function substitute(v, fixtures) {
  if (Array.isArray(v)) return v.map((x) => substitute(x, fixtures))
  if (!v || typeof v !== 'object') return v
  if (Object.hasOwn(v, '$fixture')) {
    const name = v.$fixture
    ensure(
      Object.keys(v).length === 1 && typeof name === 'string' && Object.hasOwn(fixtures, name),
      'Missing or invalid fixture',
    )
    return fixtures[name]
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, substitute(x, fixtures)]))
}

async function prepare({ policy, root, port, fixtures = {} }) {
  inspect(root)
  id.parse(port)
  z.record(id, z.union([z.string().max(256), z.boolean(), z.number(), z.null()])).parse(
    inspect(fixtures),
  )
  const catalog = await openCatalog(policy)
  const contract = root.provides?.[port]
  const cap = catalog.packages.get(contract)?.manifest
  ensure(cap?.kind === 'Capability', 'Choose an exact contract exported by the test blueprint')
  const spec = cap.metadata?.['orgkit.behavior']
  ensure(spec && Buffer.byteLength(JSON.stringify(spec)) <= 65536, 'Missing or oversized behavior suite')
  const suite = behaviorSchema.parse(spec)
  const cases = [],
    subjects = new Map(),
    seen = new Set()
  for (const item of suite.cases) {
    ensure(!seen.has(item.id), 'Duplicate case ID')
    seen.add(item.id)
    const inputs = substitute(item.inputs, fixtures)
    const expected = substitute(item.expected, fixtures)
    conform(cap.schema, expected, 'Expected port value')
    const plan = await compose(catalog, root, inputs)
    ensure(
      !plan.workflows.length && !Object.keys(plan.moves).length && !plan.steps.some((s) => s.transfer),
      'Use a dedicated test blueprint without workflows, moves or transfers',
    )
    const where = plan.outputs[port]
    const node = plan.steps.find((s) => s.id === where.id)
    const grant = catalog.policy.providers[node.provider]
    const reads = (item.reads || []).map((example) => {
      const op = cap.actions?.[example.action]
      const key = cap.name + '#' + example.action
      ensure(
        op?.effect === 'read' && grant.actions?.includes(key) && grant.readOnly?.includes(key),
        'Suite requires an explicitly read-only action in the contract and operator grant',
      )
      const input = substitute(example.input, fixtures)
      const output = substitute(example.expected, fixtures)
      conform(op.input, input, 'Vector request')
      conform(op.output, output, 'Vector response')
      return {
        id: node.id,
        port: where.port,
        action: example.action,
        input,
        expected: output,
        repeat: true,
      }
    })
    const events = item.events?.map(({ event, data }) => {
      const expected = substitute(data, fixtures)
      ensure(cap.events?.[event], 'Unknown event in vector')
      conform(cap.events[event], expected, 'Vector event')
      return { event, data: expected }
    })
    for (const [req, pin] of Object.entries(plan.lock.selections)) {
      const name = req.split('@')[0] + '@' + pin.version
      subjects.set(name, { name, digest: { sha256: pin.sha256 } })
    }
    const alias = node.aliases?.find((a) => a.target === where.port)
    cases.push({
      id: item.id,
      inputs,
      expected,
      reads,
      events,
      plan,
      subject: alias ? alias.id + '.' + alias.port : node.id + '.' + where.port,
    })
  }
  function statement(completed) {
    return statementSchema.parse({
      _type: kind,
      predicateType,
      subject: [...subjects.keys()].sort().map((k) => subjects.get(k)),
      predicate: {
        contract,
        port,
        suite: digest(spec),
        fixtures: digest(fixtures),
        blueprint: digest(root),
        completed,
        cases: cases.map((c) => ({
          id: c.id,
          lock: digest(c.plan.lock),
          reads: c.reads.length,
          events: c.events?.length ?? null,
        })),
      },
    })
  }
  return { catalog, cases, contract, statement }
}

export async function exercise(options) {
  ensure(options.directory, 'Use --state with a fresh test directory')
  const { catalog, cases, contract, statement } = await prepare(options)
  await mkdir(options.directory, { mode: 0o700 })
  for (const [index, c] of cases.entries()) {
    try {
      await verifyPlan({
        catalog,
        root: options.root,
        inputs: c.inputs,
        plan: c.plan,
        directory: resolve(options.directory, 'case-' + index),
        cases: c.reads,
        async observe(engine, first) {
          ensure(
            isDeepStrictEqual(first.outputs[options.port], c.expected),
            'Port output differs from expected value',
          )
          if (!c.events) return
          const events = []
          let after = 0
          for (;;) {
            const page = await engine.events(after)
            if (!page.items.length) break
            after = page.cursor
            for (const e of page.items)
              if (e.subject === c.subject) {
                const prefix = 'urn:orgkit:capability:' + encodeURIComponent(contract) + ':'
                ensure(e.dataschema.startsWith(prefix), 'Unexpected event contract')
                events.push({ event: e.dataschema.slice(prefix.length), data: e.data })
                ensure(events.length <= c.events.length, 'Extra event')
              }
          }
          ensure(isDeepStrictEqual(events, c.events), 'Event sequence differs')
        },
      })
    } catch (error) {
      throw Error('Behavior case ' + c.id + ' failed. ' + error.message)
    }
  }
  return statement(new Date().toISOString())
}

// A report is signed in a different invocation, so a workload machine never
// needs access to a verifier's signing key.
export async function endorse(report, keyFile) {
  const payload = Buffer.from(JSON.stringify(statementSchema.parse(inspect(report))))
  const key = createPrivateKey(await readFile(keyFile))
  ensure(key.asymmetricKeyType === 'ed25519', 'Expected Ed25519 verifier key')
  return new FlattenedSign(payload).setProtectedHeader(header).sign(key)
}

export async function evidence(envelope, keyFile, options) {
  const publicKey = await readFile(keyFile, 'utf8')
  ensure(publicKey.startsWith('-----BEGIN PUBLIC KEY-----'), 'Supply the verifier public key')
  const key = createPublicKey(publicKey)
  ensure(key.asymmetricKeyType === 'ed25519', 'Expected Ed25519 verifier key')
  z.strictObject({
    protected: z.string(),
    payload: z.string().max(512 * 1024),
    signature: z.string(),
  }).parse(envelope)
  const result = await flattenedVerify(envelope, key, { algorithms: [header.alg] })
  ensure(isDeepStrictEqual(result.protectedHeader, header), 'Unexpected evidence header')
  const report = statementSchema.parse(parse(Buffer.from(result.payload)))
  const timestamp = Date.parse(report.predicate.completed)
  ensure(
    timestamp <= Date.now() + 60000 && timestamp >= Date.now() - 30 * 86400000,
    'Evidence expired or dated in the future',
  )
  const { statement } = await prepare(options)
  ensure(
    isDeepStrictEqual(report, statement(report.predicate.completed)),
    'Evidence does not match the selected releases, suite, inputs or execution pins',
  )
  return { verified: true, verifier: fingerprint(key), ...report }
}
