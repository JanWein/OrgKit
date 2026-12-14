import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { requiredOutputs } from './check-requirements.js'
import { catalogEvidence } from './behavior.js'
import { adapterMappings } from './intake-sources.js'
import { checkedDocument, digest, ensure } from './io.js'

const file = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\x00-\x1f]+$/)
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
export const installChecksSchema = z.strictObject({
  apiVersion: z.literal('orgkit/install-checks-v1'),
  checks: z
    .array(
      z.strictObject({
        harness: file,
        port: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
        fixtures: file.optional(),
        releases: file.optional(),
        evidence: file,
        publicKey: file,
        reviewer: fingerprint,
        review: fingerprint,
      }),
    )
    .min(1)
    .max(256),
})

export async function readMappings(path) {
  const result = adapterMappings.safeParse(await checkedDocument(path, 'Adapter mappings'))
  ensure(result.success, 'Invalid adapter mappings')
  return result.data
}

// The first proof or source can expire while later files are still being
// checked. Assess the whole set at the same instant before reporting success.
export function checkExpiry(catalog, checks, now = Date.now()) {
  for (const source of Object.values(catalog.policy.sources))
    ensure(!source.expires || Date.parse(source.expires) > now, 'Expired installation source')
  for (const check of checks)
    ensure(Date.parse(check.completed) >= now - 30 * 86400000, 'Expired installation evidence')
}

export async function installChecks(path, catalog, graph, releases, bindings) {
  const { expected, untestable } = requiredOutputs(graph.resources)
  ensure(!untestable.length, 'Component has no testable outputs: ' + untestable[0])
  const result = await verifySubmittedChecks(path, catalog, expected, releases, bindings)
  ensure(!expected.size, 'Missing behavior checks for ' + [...expected.keys()].slice(0, 8).join(', '))
  return result
}

// Consume one expected entry per verified proof. A subject alone only proves
// inclusion in a test. Follow the tested export through its nested aliases.
export async function verifySubmittedChecks(path, catalog, expected, releases, bindings) {
  const doc = await checkedDocument(path, 'Installation checks')
  return verifyCheckDocument(doc, path, catalog, expected, releases, bindings)
}

export function parseChecks(doc) {
  const parsed = installChecksSchema.safeParse(doc)
  ensure(parsed.success, 'Invalid installation checks')
  return parsed.data
}

// An in-memory combination uses absolute local paths and the same verifier.
// Only validated input can contribute to the resulting coverage.
export async function verifyCheckDocument(doc, path, catalog, expected, releases, bindings) {
  const parsed = parseChecks(doc)
  const local = (name) => resolve(dirname(path), name)
  const checks = []
  const fixturesByContract = new Map()
  const publishers = new Set(bindings.publishers.map(({ signer }) => signer))
  for (const item of parsed.checks) {
    const root = await checkedDocument(local(item.harness), 'Test harness')
    const fixtures = item.fixtures ? await checkedDocument(local(item.fixtures), 'Fixtures') : {}
    const mapping = item.releases ? await readMappings(local(item.releases)) : releases
    const envelope = await checkedDocument(local(item.evidence), 'Signed evidence')
    const { report, component, port, provider, suiteSource } = await catalogEvidence(
      envelope,
      local(item.publicKey),
      { root, fixtures, port: item.port, releases: mapping, reviewer: item.reviewer },
      catalog,
    )
    ensure(report.review === item.review, 'Behavior evidence review changed')
    for (const { signer } of report.predicate.publishers) publishers.add(signer)
    const key = component + '#' + port
    ensure(expected.has(key), 'Duplicate or unrelated behavior check: ' + key)
    const { contract, completed, suite, cases, adapters } = report.predicate
    ensure(
      expected.get(key).contract === contract,
      'Evidence contract differs from the component output',
    )
    if (suiteSource?.target) {
      ensure(suiteSource.target === key, 'Test output differs from the component output')
      const value = report.predicate.fixtures
      ensure(
        !fixturesByContract.has(contract) || fixturesByContract.get(contract) === value,
        'Use identical test fixtures for the same contract',
      )
      fixturesByContract.set(contract, value)
    }
    // A harness may contain test-only fixtures. A provider it has in common
    // with the deployment must use the very same signed release, even if an
    // alternative has identical executable bytes.
    for (const binding of adapters)
      ensure(
        !Object.hasOwn(releases, binding.provider) || releases[binding.provider] === binding.release,
        'Evidence adapter differs from the installation for ' + binding.provider,
      )
    ensure(releases[provider] === mapping[provider], 'Evidence provider differs from the installation')
    expected.delete(key)
    checks.push({
      component,
      port,
      provider,
      contract,
      adapter: releases[provider],
      suite,
      ...(suiteSource && { suiteSource }),
      cases: cases.length,
      completed,
      reviewer: report.verifier,
      review: report.review,
    })
  }
  // A reviewer can be a publisher of a different proof's test-only
  // dependency. Check the entire set together, regardless of input order.
  for (const { reviewer } of checks)
    ensure(!publishers.has(reviewer), 'Reviewer is a selected publisher')
  return { checks, checksDigest: digest(doc) }
}
