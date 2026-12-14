import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { loadPolicy, separateBaseline } from './baseline.js'
import { checkedSize } from './check-requirements.js'
import { checkEntry } from './check-template.js'
import { checkContext } from './checklist.js'
import { makeDraft } from './closure.js'
import { harnessCandidate, harnessPage } from './harness-candidates.js'
import { checkExpiry, readMappings } from './install-checks.js'
import { checkedDocument, digest, ensure, pretty } from './io.js'
import { releaseBindings } from './release-bindings.js'

export async function findHarnesses({
  root,
  ref,
  policy,
  releases,
  offset,
  testReleases,
  save,
  review,
}) {
  ensure(
    (save === undefined) === (review === undefined) &&
      (ref === undefined ? testReleases === undefined && save === undefined : offset === undefined),
    'Select one test blueprint before reviewing or saving',
  )
  const {
    catalog,
    report,
    mapping,
    bindings: deployment,
  } = await checkContext({ root, policy, releases })
  const base = {
    blueprint: report.blueprint,
    expected: report.expected,
    executed: false,
    verified: false,
  }
  if (ref === undefined) {
    const page = harnessPage(catalog, report, offset === undefined ? 0 : offset, makeDraft)
    checkExpiry(catalog, [])
    return checkedSize({ scope: 'test-harnesses', ...base, ...page })
  }
  const { candidate, draft } = harnessCandidate(catalog, report, ref, makeDraft)
  const proposed =
    testReleases === undefined
      ? Object.fromEntries(candidate.providers.map((provider) => [provider, mapping[provider]]))
      : await readMappings(testReleases)
  const { testing, bindings } = harnessBindings(
    catalog,
    draft.graph,
    mapping,
    candidate.providers,
    proposed,
  )
  const template = harnessTemplate(candidate.tests)
  const summary = { scope: 'test-harness', ...base, candidate, harness: draft.sha256, bindings }
  const files = {
    'harness.json': pretty(draft.manifest),
    'bindings.json': pretty(bindings),
    'checks-template.json': pretty(template),
  }
  // Bind both sets of signed subjects, including test-only providers and
  // deployment-only releases. No local paths from a publisher are accepted.
  const approval = digest({ summary, deployment, testing, policy: digest(catalog.policy), files })
  const result = checkedSize({ ...summary, review: approval })
  checkExpiry(catalog, [])
  if (save === undefined) return result
  ensure(review === approval, 'Test harness review changed')
  const output = resolve(save)
  await separateBaseline([output])
  ensure(digest(await loadPolicy(policy, checkedDocument)) === digest(catalog.policy), 'Policy changed')
  checkExpiry(catalog, [])
  await mkdir(output, { mode: 0o700 })
  for (const [file, contents] of Object.entries(files))
    await writeFile(join(output, file), contents, { mode: 0o600, flag: 'wx' })
  return { ...result, output }
}

export function harnessBindings(catalog, graph, mapping, providers, proposed) {
  const { selections, resources } = graph
  for (const provider of providers) {
    ensure(proposed[provider], 'Map the test provider with --test-releases: ' + provider)
    ensure(
      !Object.hasOwn(mapping, provider) || mapping[provider] === proposed[provider],
      'Test adapter differs from the installation for ' + provider,
    )
  }
  const testing = releaseBindings(catalog, selections, resources, proposed, false)
  const bindings = Object.fromEntries(
    testing.adapters.map(({ provider, release }) => [provider, release]),
  )
  return { testing, bindings }
}

export function harnessTemplate(tests, prefix = '') {
  return {
    apiVersion: 'orgkit/install-checks-v1',
    checks: tests.map((test) => ({
      ...checkEntry(test.export, test.fixtures),
      harness: prefix + 'harness.json',
      releases: prefix + 'bindings.json',
    })),
  }
}
