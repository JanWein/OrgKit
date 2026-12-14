import { createReadStream } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { FlattenedSign, flattenedVerify } from 'jose'
import { z } from 'zod'
import { digest, ensure, inspect, parse } from './io.js'
import { compose } from './compose.js'
import { fingerprint, openCatalog, publicFingerprint } from './registry.js'
import { verifyPlan } from './conformance.js'
import { conform, validateManifest } from './schema.js'
import { harnessGraph, makeDraft, updateGraph } from './closure.js'
import { resolveSuite, suiteTarget } from './suite-profiles.js'
import { releaseBindings } from './release-bindings.js'
import { id, behaviorSchema, readSuite, transformFixtures } from './behavior-suite.js'
import { bounded } from './http.js'

export { behaviorSchema }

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
const releaseType = 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1'
const provider = z.string().regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/)
const exact = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}$/)
export const releaseStatementSchema = statementSchema.extend({
  predicateType: z.literal(releaseType),
  subject: z
    .array(statementSchema.shape.subject.element.extend({ name: exact }))
    .min(3)
    .max(1024),
  predicate: statementSchema.shape.predicate.extend({
    contract: exact,
    completed: z.iso.datetime({ precision: 3 }),
    publishers: z
      .array(z.strictObject({ name: exact, signer: hex }))
      .min(3)
      .max(1024),
    adapters: z
      .array(
        z.strictObject({
          provider,
          release: exact,
          runner: z.enum(['node', 'python', 'wasm']),
        }),
      )
      .min(1)
      .max(256),
  }),
})
const header = { alg: 'Ed25519', typ: 'application/vnd.in-toto+json' }
function substitute(value, fixtures) {
  return transformFixtures(value, (name) => {
    ensure(Object.hasOwn(fixtures, name), 'Missing or invalid fixture')
    return fixtures[name]
  })
}

// A catalog review has no installed providers. The case locks belong to the
// test host and are opaque in this mode. Only a full comparison recomputes them.
async function prepare({ policy, root, port, fixtures = {}, releases }, catalogOnly = false, catalog) {
  inspect(root)
  id.parse(port)
  z.record(id, z.union([z.string().max(256), z.boolean(), z.number(), z.null()])).parse(
    inspect(fixtures),
  )
  catalog ??= await openCatalog(policy)
  const contract = root.provides?.[port]
  const cap = catalog.packages.get(contract)?.manifest
  ensure(cap?.kind === 'Capability', 'Choose an exact contract exported by the test blueprint')
  const byOutput = catalog.policy.behaviorSuites?.[contract]?.outputs
  if (byOutput)
    ensure(
      releases !== undefined && validateManifest(root).kind === 'Blueprint',
      'Signed output tests require a blueprint and adapter releases',
    )
  const output = byOutput ? suiteTarget(updateGraph(catalog, root), port, contract) : undefined
  const { spec, suiteSource } = resolveSuite(catalog, contract, { target: output, trace: updateGraph })
  if (suiteSource) {
    // The test author and the suite bytes must be subjects of this report.
    // An unrelated use of the harness cannot stand in for its tested export.
    ensure(releases !== undefined, 'Signed test suites require adapter releases')
    ensure(
      port === suiteSource.port && validateManifest(root).kind === 'Blueprint',
      'Use the approved suite export',
    )
    const wrapper = makeDraft(catalog, suiteSource.harness, root.name + '@' + root.version)
    ensure(isDeepStrictEqual(root, wrapper.manifest), 'Use the approved signed test Blueprint wrapper')
  }
  const suite = readSuite(spec)
  let graph, bindings, target
  if (releases !== undefined)
    ensure(validateManifest(root).kind === 'Blueprint', 'Expected a test blueprint')
  const cases = [],
    subjects = new Map()
  for (const item of suite.cases) {
    const inputs = substitute(item.inputs, fixtures)
    const expected = substitute(item.expected, fixtures)
    conform(cap.schema, expected, 'Expected port value')
    let plan
    if (releases !== undefined && (catalogOnly || !graph)) {
      graph = harnessGraph(catalog, root, inputs)
      ensure(!graph.workflows.length, 'Use a dedicated test blueprint without workflows')
      // Package selection is independent of case inputs. Verify the signed
      // inventories once and validate each case's forwarded inputs separately.
      bindings ??= releaseBindings(
        catalog,
        graph.selections,
        graph.resources,
        inspect(releases),
        !catalogOnly,
      )
    }
    if (!catalogOnly) {
      plan = await compose(catalog, root, inputs)
      ensure(
        !plan.workflows.length && !Object.keys(plan.moves).length && !plan.steps.some((s) => s.transfer),
        'Use a dedicated test blueprint without workflows, moves or transfers',
      )
      if (graph)
        ensure(
          isDeepStrictEqual(graph.selections, plan.lock.selections),
          'Installed releases differ from the harness',
        )
    }
    const where = (plan || graph).outputs[port]
    const node = (plan?.steps || graph.resources).find((s) => s.id === where.id)
    if (output)
      ensure(node.package + '@' + node.version + '#' + where.port === output, 'Test output changed')
    if (catalogOnly) {
      const leaf = {
        component: node.package + '@' + node.version,
        port: where.port,
        provider: node.provider,
      }
      ensure(!target || isDeepStrictEqual(leaf, target), 'Cases must cover the same component port')
      target = leaf
    }
    const reads = (item.reads || []).map((example) => {
      const op = cap.actions?.[example.action]
      const key = cap.name + '#' + example.action
      ensure(
        op?.effect === 'read' &&
          (catalogOnly ||
            (catalog.policy.providers[node.provider].actions?.includes(key) &&
              catalog.policy.providers[node.provider].readOnly?.includes(key))),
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
    if (!bindings) {
      for (const [req, pin] of Object.entries(plan.lock.selections)) {
        const name = req.split('@')[0] + '@' + pin.version
        subjects.set(name, { name, digest: { sha256: pin.sha256 } })
      }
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
  function statement(completed, recorded) {
    const schema = bindings ? releaseStatementSchema : statementSchema
    const report = schema.parse({
      _type: kind,
      predicateType: bindings ? releaseType : predicateType,
      subject: bindings?.subject ?? [...subjects.keys()].sort().map((k) => subjects.get(k)),
      predicate: {
        contract,
        port,
        suite: digest(spec),
        fixtures: digest(fixtures),
        blueprint: digest(root),
        completed,
        cases: cases.map((c, i) => ({
          id: c.id,
          lock: catalogOnly ? recorded[i]?.lock : digest(c.plan.lock),
          reads: c.reads.length,
          events: c.events?.length ?? null,
        })),
        ...(bindings && { publishers: bindings.publishers, adapters: bindings.adapters }),
      },
    })
    if (bindings) checkSize(report)
    return report
  }
  if (bindings && !catalogOnly) statement(new Date().toISOString())
  return { catalog, cases, contract, statement, target, suiteSource }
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
      // Adapters can echo a fixture or local file name in their error.
      // Never forward their diagnostic text in a release exercise.
      const detail =
        options.releases === undefined ||
        [
          'Port output differs from expected value',
          'Unexpected event contract',
          'Extra event',
          'Event sequence differs',
          'Changed desired state on second application',
          'Outputs changed on identical reapplication',
          'Repeated apply emitted additional events',
          'Repeated result differs',
          'Repeated contract result differs',
          'Provider health check failed',
          'Teardown left resources',
        ].includes(error.message)
          ? error.message
          : 'Check the test host, provider and read expectations'
      throw Error('Behavior case ' + c.id + ' failed. ' + detail)
    }
  }
  return statement(new Date().toISOString())
}

function checkSize(report) {
  ensure(Buffer.byteLength(JSON.stringify(report)) <= 384 * 1024, 'Release statement too large')
}

function fresh(completed) {
  const timestamp = Date.parse(completed)
  ensure(
    timestamp <= Date.now() + 60000 && timestamp >= Date.now() - 30 * 86400000,
    'Evidence expired or dated in the future',
  )
}

function checkReleaseReport(report) {
  releaseStatementSchema.parse(inspect(report))
  checkSize(report)
  const { completed, contract, publishers, adapters, cases } = report.predicate
  fresh(completed)
  ensure(new Date(completed).toISOString() === completed, 'Expected a UTC timestamp with milliseconds')
  const names = report.subject.map(({ name }) => name)
  const sorted = (value, i, values) => !i || value > values[i - 1]
  ensure(
    names.every(sorted) &&
      names.includes(contract) &&
      publishers.length === names.length &&
      publishers.every(({ name }, i) => name === names[i]),
    'Expected one ordered publisher per release, including the contract',
  )
  const runners = new Map()
  ensure(adapters.map((a) => a.provider).every(sorted), 'Expected unique, ordered providers')
  for (const { release, runner } of adapters) {
    ensure(
      release !== contract &&
        names.includes(release) &&
        (!runners.has(release) || runners.get(release) === runner),
      'Invalid adapter subject or runner',
    )
    runners.set(release, runner)
  }
  ensure(names.length > runners.size + 1, 'Expected a component subject')
  ensure(new Set(cases.map((item) => item.id)).size === cases.length, 'Duplicate case ID')
}

function checkReviewer(report, reviewer) {
  ensure(
    !report.predicate.publishers.some(({ signer }) => signer === reviewer),
    'Use a reviewer key distinct from release publishers',
  )
}

async function compare(report, options, catalogOnly, catalog) {
  const { statement, target, suiteSource } = await prepare(options, catalogOnly, catalog)
  ensure(
    isDeepStrictEqual(report, statement(report.predicate.completed, report.predicate.cases)),
    catalogOnly
      ? 'Evidence differs from the reviewed releases, suite or inputs'
      : 'Evidence does not match the selected releases, suite, inputs or execution pins',
  )
  return suiteSource ? { ...target, suiteSource } : target
}

// Before signing, match all public claims against the reviewer's own catalog.
// The compact digest includes even the execution pins that require host review.
export async function reviewStatement(report, options) {
  ensure(options.releases !== undefined, 'Supply explicit adapter releases')
  checkReleaseReport(report)
  const target = await compare(report, options, true)
  return {
    scope: 'catalog',
    executed: false,
    executionPinsChecked: false,
    signed: false,
    review: digest(report),
    contract: report.predicate.contract,
    ...(target.suiteSource && { suiteSource: target.suiteSource }),
    subjects: report.subject.length,
    adapters: report.predicate.adapters.length,
    cases: report.predicate.cases.length,
  }
}

// A report is signed in a different invocation, so a workload machine never
// needs access to a verifier's signing key.
export async function endorse(report, keyFile, review) {
  const release = report?.predicateType === releaseType
  if (release) {
    report = structuredClone(report)
    checkReleaseReport(report)
    ensure(review === digest(report), 'Review the exact release statement before signing')
  } else {
    ensure(review === undefined, 'A release review requires a release statement')
    report = statementSchema.parse(inspect(report))
  }
  const key = createPrivateKey(await readFile(keyFile))
  ensure(key.asymmetricKeyType === 'ed25519', 'Expected Ed25519 verifier key')
  if (release) checkReviewer(report, fingerprint(createPublicKey(key)))
  return new FlattenedSign(Buffer.from(JSON.stringify(report))).setProtectedHeader(header).sign(key)
}

const envelopeSchema = z.strictObject({
  protected: z.string().max(4096),
  payload: z.string().max(512 * 1024),
  signature: z.string().max(128),
})

export async function evidence(envelope, keyFile, options) {
  const { report } = await verifyEvidence(envelope, keyFile, options)
  return report
}

// Installation checks already hold a verified catalog. Keep the comparison
// and the resolved leaf on that same snapshot, without reopening the policy.
export async function catalogEvidence(envelope, keyFile, options, catalog) {
  ensure(catalog?.packages instanceof Map, 'Expected a verified catalog')
  const { root, port, fixtures, releases, reviewer } = options
  ensure(releases !== undefined, 'Supply explicit adapter releases')
  ensure(hex.safeParse(reviewer).success, 'Supply the reviewer fingerprint')
  return verifyEvidence(
    envelope,
    keyFile,
    { root, port, fixtures, releases, reviewer, catalogOnly: true },
    catalog,
  )
}

async function verifyEvidence(envelope, keyFile, options, catalog) {
  const release = options.releases !== undefined
  const catalogOnly = options.catalogOnly === true
  ensure(release || (!catalogOnly && options.reviewer === undefined), 'Supply explicit adapter releases')
  envelopeSchema.parse(envelope)
  const publicKey = release ? await bounded(createReadStream(keyFile), 4096) : await readFile(keyFile)
  const verifier = release ? publicFingerprint(publicKey) : undefined
  const key = createPublicKey(publicKey)
  if (release) {
    ensure(verifier === options.reviewer, 'Reviewer fingerprint mismatch')
    ensure(
      publicKey.toString('utf8').replaceAll('\r\n', '\n') ===
        key.export({ type: 'spki', format: 'pem' }),
      'Expected canonical SPKI public key with final newline',
    )
    for (const field of Object.values(envelope))
      ensure(
        Buffer.from(field, 'base64url').toString('base64url') === field,
        'Noncanonical JWS encoding',
      )
    ensure(
      Buffer.from(envelope.protected, 'base64url').equals(Buffer.from(JSON.stringify(header))),
      'Unexpected release evidence header',
    )
  }
  const result = await flattenedVerify(envelope, key, { algorithms: [header.alg] })
  ensure(isDeepStrictEqual(result.protectedHeader, header), 'Unexpected evidence header')
  const bytes = Buffer.from(result.payload)
  const report = parse(bytes)
  if (release) {
    checkReleaseReport(report)
    checkReviewer(report, verifier)
    ensure(bytes.equals(Buffer.from(JSON.stringify(report))), 'Expected compact UTF-8 release evidence')
    const target = await compare(report, options, catalogOnly, catalog)
    return {
      report: {
        scope: catalogOnly ? 'catalog' : 'installation',
        verified: true,
        verifier,
        executed: false,
        executionPinsChecked: !catalogOnly,
        review: digest(report),
        ...(target?.suiteSource && { suiteSource: target.suiteSource }),
        ...report,
      },
      ...target,
    }
  }
  statementSchema.parse(report)
  fresh(report.predicate.completed)
  await compare(report, options, false)
  return { report: { verified: true, verifier: fingerprint(key), ...report } }
}
