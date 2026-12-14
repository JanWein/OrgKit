import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { loadPolicy, separateBaseline } from './baseline.js'
import { checkCoverage } from './check-coverage.js'
import { checkedSize } from './check-requirements.js'
import { checkContext, markChecks, outputRows } from './checklist.js'
import { makeDraft } from './closure.js'
import { harnessCandidate } from './harness-candidates.js'
import { harnessBindings, harnessTemplate } from './harnesses.js'
import { checkExpiry, parseChecks, readMappings, verifyCheckDocument } from './install-checks.js'
import { checkedDocument, digest, ensure, MAX_BYTES, pretty, sha } from './io.js'

const protect = { mode: 0o600, flag: 'wx' }
const selection = (providers, map) => Object.fromEntries(providers.map((p) => [p, map[p]]))
const outputKey = ({ component, port }) => component + '#' + port

// Saving an incomplete set is useful when handing off independent work.
// In strict mode only the preview is returned and no destination is created.
async function approved(options, context, summary, artifacts, proofs, saveTo) {
  const { catalog, bindings } = context
  const { policy, save, review, requireComplete } = options
  ensure((save === undefined) === (review === undefined), 'Use --save and --review together')
  const policyDigest = digest(catalog.policy)
  const approval = digest({ summary, bindings, policyDigest, artifacts })
  const result = checkedSize({ ...summary, review: approval })
  checkExpiry(catalog, proofs)
  if (save === undefined) return result
  ensure(approval === review, 'Check selection review changed')
  if (requireComplete && !result.complete) return result
  const output = resolve(save)
  await separateBaseline([output])
  ensure(digest(await loadPolicy(policy, checkedDocument)) === policyDigest, 'Policy changed')
  checkExpiry(catalog, proofs)
  await saveTo(output)
  return { ...result, output }
}

// The order is an explicit preference, including across search pages.
// Generate only the proofs assigned to each active blueprint.
export async function prepareChecks(options) {
  const { refs, testReleases } = options
  ensure(
    Array.isArray(refs) && refs.length >= 1 && refs.length <= 16 && new Set(refs).size === refs.length,
    'Select 1 to 16 distinct test blueprints',
  )
  const context = await checkContext(options)
  const { catalog, report, mapping } = context
  const matches = refs.map((ref) => harnessCandidate(catalog, report, ref, makeDraft))
  const coverage = checkCoverage(
    report,
    matches.map((m) => m.candidate),
  )
  const active = matches.filter((m) => !coverage.unused.includes(m.candidate.ref))
  const providers = [...new Set(active.flatMap((m) => m.candidate.providers))].sort()
  const proposed =
    testReleases === undefined ? selection(providers, mapping) : await readMappings(testReleases)
  ensure(
    Object.keys(proposed).length === providers.length &&
      providers.every((p) => Object.hasOwn(proposed, p)),
    'Map exactly the providers in the assigned test blueprints',
  )
  const owners = new Map(coverage.assignments.map((row) => [outputKey(row), row.ref]))
  const entries = new Map()
  const artifacts = []
  const files = []
  const plans = active.map(({ candidate, draft }, i) => {
    const { ref, signer, sha256, pinned, resources, providers } = candidate
    const folder = 'test-' + String(i + 1).padStart(2, '0')
    const { bindings, testing } = harnessBindings(
      catalog,
      draft.graph,
      mapping,
      providers,
      selection(providers, proposed),
    )
    const tests = candidate.tests.filter((t) => owners.get(outputKey(t)) === ref)
    const rooted = harnessTemplate(tests, folder + '/')
    tests.forEach((test, index) => entries.set(outputKey(test), rooted.checks[index]))
    const contents = {
      'harness.json': pretty(draft.manifest),
      'bindings.json': pretty(bindings),
      'checks-template.json': pretty(harnessTemplate(tests)),
    }
    files.push({ folder, contents })
    artifacts.push({ testing, files: digest(contents) })
    return {
      ref,
      folder,
      harness: draft.sha256,
      bindings,
      signer,
      sha256,
      pinned,
      resources,
      providers,
      tests,
    }
  })
  const template = pretty({
    apiVersion: 'orgkit/install-checks-v1',
    checks: coverage.assignments.map((row) => entries.get(outputKey(row))),
  })
  const summary = {
    scope: 'prepare-checks',
    blueprint: report.blueprint,
    executed: false,
    verified: false,
    ...coverage,
    plans,
  }
  // Include shadowed selections in the review, even though no files are
  // written for them. The digest also binds the exact preference order.
  const inputs = matches.map(({ candidate, draft }) => ({ ref: candidate.ref, harness: draft.sha256 }))
  return approved(
    options,
    context,
    summary,
    { inputs, artifacts, template: sha(template) },
    [],
    async (output) => {
      await mkdir(output, { mode: 0o700 })
      for (const { folder, contents } of files) {
        const directory = join(output, folder)
        await mkdir(directory, { mode: 0o700 })
        for (const [name, value] of Object.entries(contents))
          await writeFile(join(directory, name), value, protect)
      }
      await writeFile(join(output, 'checks-template.json'), template, protect)
    },
  )
}

// Resolve references once from each operator-supplied list, before merging.
// The verifier sees the same absolute paths the resulting document contains.
// Neither publisher data nor proof contents can supply any additional paths.
export async function combineChecks(options) {
  const { checks: paths } = options
  ensure(Array.isArray(paths) && paths.length >= 1 && paths.length <= 32, 'Supply 1 to 32 check files')
  const context = await checkContext(options)
  const { catalog, report, mapping, bindings } = context
  const inputs = [],
    checks = []
  for (const path of paths) {
    const doc = await checkedDocument(path, 'Installation checks')
    const parsed = parseChecks(doc)
    ensure(checks.length + parsed.checks.length <= 256, 'Too many submitted checks')
    inputs.push({ path: resolve(path), digest: digest(doc) })
    for (const item of parsed.checks) {
      for (const name of ['harness', 'releases', 'fixtures', 'evidence', 'publicKey'])
        if (Object.hasOwn(item, name)) item[name] = resolve(dirname(path), item[name])
      checks.push(item)
    }
  }
  const combined = { apiVersion: 'orgkit/install-checks-v1', checks }
  const contents = pretty(combined)
  ensure(Buffer.byteLength(contents) <= MAX_BYTES, 'Combined checks exceed 1 MiB')
  const rows = outputRows(report)
  const verified = await verifyCheckDocument(combined, '.', catalog, new Map(rows), mapping, bindings)
  markChecks(catalog, report, rows, verified.checks)
  const summary = { ...report, scope: 'combine-checks', sources: paths.length }
  const deployment = [options.root, options.policy, options.releases].map((path) => resolve(path))
  return approved(
    options,
    context,
    summary,
    { deployment, inputs, document: sha(contents) },
    verified.checks,
    (output) => writeFile(output, contents, protect),
  )
}
