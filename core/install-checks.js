import { dirname, resolve } from 'node:path'
import { z } from 'zod'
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

// An in-toto subject alone only proves inclusion in a test. Follow the
// tested export all the way to its component, including any nested aliases.
export async function installChecks(path, catalog, graph, releases, bindings) {
  const doc = await checkedDocument(path, 'Installation checks')
  const parsed = installChecksSchema.safeParse(doc)
  ensure(parsed.success, 'Invalid installation checks')
  const local = (name) => resolve(dirname(path), name)
  const expected = new Map()
  for (const resource of graph.resources) {
    const ref = resource.package + '@' + resource.version
    const outputs = Object.entries(resource.provides)
    ensure(outputs.length, 'Component has no testable outputs: ' + ref)
    for (const [port, contract] of outputs) expected.set(ref + '#' + port, contract)
  }
  const checks = []
  for (const item of parsed.data.checks) {
    const root = await checkedDocument(local(item.harness), 'Test harness')
    const fixtures = item.fixtures ? await checkedDocument(local(item.fixtures), 'Fixtures') : {}
    const mapping = item.releases ? await readMappings(local(item.releases)) : releases
    const envelope = await checkedDocument(local(item.evidence), 'Signed evidence')
    const { report, component, port, provider } = await catalogEvidence(
      envelope,
      local(item.publicKey),
      { root, fixtures, port: item.port, releases: mapping, reviewer: item.reviewer },
      catalog,
    )
    ensure(report.review === item.review, 'Behavior evidence review changed')
    ensure(
      !bindings.publishers.some((p) => p.signer === report.verifier),
      'Reviewer is a selected publisher',
    )
    const key = component + '#' + port
    ensure(expected.has(key), 'Duplicate or unrelated behavior check: ' + key)
    const { contract, completed, suite, cases, adapters } = report.predicate
    ensure(expected.get(key) === contract, 'Evidence contract differs from the component output')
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
      cases: cases.length,
      completed,
      reviewer: report.verifier,
      review: report.review,
    })
  }
  ensure(!expected.size, 'Missing behavior checks for ' + [...expected.keys()].slice(0, 8).join(', '))
  return { checks, checksDigest: digest(doc) }
}
