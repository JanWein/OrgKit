import { lstat, mkdir, readdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { loadPolicy, separateBaseline } from './baseline.js'
import { updateGraph } from './closure.js'
import { checkExpiry, installChecks, readMappings } from './install-checks.js'
import { checkedDocument, digest, ensure, MAX_BYTES, pretty, regularBytes, sha } from './io.js'
import { adapterFiles, releaseBindings } from './release-bindings.js'
import { fingerprint, installationCatalog, publisherKeys } from './registry.js'
import { validateManifest, validatePolicy } from './schema.js'
import { inspectStage, stageFiles, verifyStage } from './stage.js'

// Narrow the resulting catalog to exactly the authenticated deployment and
// adapter releases. Test-only helpers and historical keys are not installed.
function selectedSources(catalog, bindings) {
  const sources = {}
  for (const [index, subject] of bindings.subject.entries()) {
    const ns = subject.name.split('/')[0]
    const signer = bindings.publishers[index].signer
    if (!Object.hasOwn(sources, ns)) {
      const { previousKeys, transition, ...source } = catalog.policy.sources[ns]
      ensure(!source.fingerprint || source.fingerprint === signer, 'Use the active publisher for ' + ns)
      sources[ns] = { ...source, fingerprint: signer, snapshot: {} }
    }
    ensure(sources[ns].fingerprint === signer, 'Mixed signing keys for ' + ns)
    sources[ns].snapshot[subject.name] = subject.digest.sha256
  }
  return sources
}

function installation(catalog, graph, bindings, destination) {
  let total = 0
  const grants = {}
  const providers = bindings.adapters.map(({ provider, release: adapter, runner }, index) => {
    const record = catalog.packages.get(adapter)
    const inspected = adapterFiles(record.manifest)
    inspectStage(inspected)
    const { entry, files, inventory, payload } = inspected
    for (const encoded of Object.values(payload)) total += Buffer.byteLength(encoded, 'base64')
    ensure(total <= 32 * MAX_BYTES, 'Staged adapters exceed 32 MiB')
    const directory = resolve(destination, 'provider-' + (index + 1))
    const steps = graph.resources.filter((step) => step.provider === provider)
    const refs = new Set(steps.map((step) => step.package + '@' + step.version))
    const components = [...refs].sort().map((ref) => {
      const { sha256, signer } = catalog.packages.get(ref)
      return { ref, sha256, signer }
    })
    // Only the exact contracts actually connected to this provider. Do not
    // grant an entire range or a flow needed by some other provider.
    const inputs = steps.flatMap((step) => Object.values(step.bindings).map((link) => link.contract))
    const flows = [...new Set(inputs)].sort()
    grants[provider] = {
      file: resolve(directory, entry),
      runner,
      sha256: record.manifest.sha256,
      inventory,
      inventoryRoot: directory,
      origin: { namespace: adapter.split('/')[0], release: record.sha256, signer: record.signer },
      releases: components.map((c) => c.sha256),
      packages: [...new Set(steps.map((step) => step.package))].sort(),
      actions: [],
      flows,
    }
    return {
      provider,
      adapter,
      sha256: record.sha256,
      signer: record.signer,
      runner,
      components,
      flows,
      actions: [],
      secrets: [],
      directory,
      entry,
      files,
      inventory,
    }
  })
  const sources = selectedSources(catalog, bindings)
  // A test host needs the same approval as the catalog reviewer. A deployment
  // excludes all test-only dependencies, including the corresponding options.
  const selected = new Set(bindings.subject.map(({ name }) => name))
  const behaviorSuites = Object.fromEntries(
    Object.entries(catalog.policy.behaviorSuites || {}).filter(
      ([contract, source]) => selected.has(contract) && selected.has(source.harness),
    ),
  )
  const policy = validatePolicy({
    sources,
    providers: grants,
    ...(Object.keys(behaviorSuites).length && { behaviorSuites }),
  })
  const bytes = pretty(policy)
  ensure(Buffer.byteLength(bytes) <= MAX_BYTES, 'Installed policy exceeds 1 MiB')
  return { providers, policy, bytes }
}

async function verifyTrust(file, catalog, policy, checks) {
  ensure(
    digest(await loadPolicy(file, checkedDocument)) === digest(catalog.policy),
    'Installation policy changed',
  )
  for (const [ns, source] of Object.entries(policy.sources)) {
    const [active] = await publisherKeys(catalog.base, source)
    ensure(fingerprint(active) === source.fingerprint, 'Use the active publisher for ' + ns)
  }
  checkExpiry(catalog, checks)
}

async function verifyDirectory(destination, providers, catalog) {
  const before = await lstat(destination, { bigint: true })
  ensure(before.isDirectory() && !before.isSymbolicLink(), 'Invalid staging directory')
  const entries = await readdir(destination)
  ensure(
    entries.length === providers.length &&
      providers.every((p) => entries.includes(basename(p.directory))),
    'Staged providers changed',
  )
  for (const { directory, adapter } of providers)
    await verifyStage(directory, catalog.packages.get(adapter).manifest)
  const after = await lstat(destination, { bigint: true })
  ensure(
    before.dev === after.dev && before.ino === after.ino && before.ctimeNs === after.ctimeNs,
    'Staging directory changed',
  )
}

async function installationReview(options, offline) {
  const { root, policy: file, releases, checks, withoutEvidence = false, review } = options
  ensure(
    [root, file, releases, options.destination].every((path) => typeof path === 'string' && path.trim()),
    'Choose a blueprint, grant-free policy, release mappings and staging directory',
  )
  ensure(
    (withoutEvidence === true && checks === undefined) ||
      (withoutEvidence === false && typeof checks === 'string' && checks.trim()),
    'Choose behavior checks or explicitly install without evidence',
  )
  ensure(
    review === undefined || (typeof review === 'string' && /^[a-f0-9]{64}$/.test(review)),
    'Expected installation review digest',
  )
  const destination = resolve(options.destination)
  await separateBaseline([destination])
  const draft = validateManifest(await checkedDocument(root, 'Installation blueprint'))
  ensure(draft.kind === 'Blueprint', 'Choose a Blueprint to install')
  const mapping = await readMappings(releases)
  const catalog = await installationCatalog(file, offline)
  const graph = updateGraph(catalog, draft)
  const bindings = releaseBindings(catalog, graph.selections, graph.resources, mapping, false)
  const proof = withoutEvidence
    ? { checks: [] }
    : await installChecks(checks, catalog, graph, mapping, bindings)
  const { providers, policy, bytes } = installation(catalog, graph, bindings, destination)
  // Recheck the generated grants using exactly the same inventory and
  // component conditions as an installed behavior proof.
  releaseBindings({ ...catalog, policy }, graph.selections, graph.resources, mapping, true)
  const summary = {
    scope: 'install-blueprint',
    root: draft.name + '@' + draft.version,
    blueprint: sha(pretty(draft)),
    destination,
    parent: await realpath(dirname(destination)),
    policy: resolve(file),
    policyDigest: digest(catalog.policy),
    installedDigest: sha(bytes),
    withoutEvidence,
    ...proof,
    releases: bindings.subject.map(({ name, digest }, index) => ({
      name,
      kind: catalog.packages.get(name).manifest.kind,
      sha256: digest.sha256,
      signer: bindings.publishers[index].signer,
    })),
    providers,
    resources: graph.resources.map((step) => ({
      id: step.id,
      component: step.package + '@' + step.version,
      provider: step.provider,
      bindings: step.bindings,
      provides: step.provides,
    })),
    workflows: graph.workflows.map(({ name, source, target, approval }) => ({
      name,
      source,
      target,
      approval,
    })),
    executed: false,
    executionPinsChecked: false,
  }
  ensure(
    Buffer.byteLength(JSON.stringify(summary)) <= 2 * MAX_BYTES,
    'Installation report exceeds 2 MiB',
  )
  const result = { ...summary, review: digest(summary) }
  return { result, catalog, graph, bytes, policy }
}

async function confirm({ result, catalog, policy }, options) {
  const { review, policy: file } = options
  ensure(review === result.review, 'Blueprint installation review changed')
  const output = resolve(catalog.base, 'policy-install-' + review.slice(0, 12) + '.json')
  await separateBaseline([output])
  await verifyDirectory(result.destination, result.providers, catalog)
  await verifyTrust(file, catalog, policy, result.checks)
  return output
}

export async function verifyInstalled(options) {
  const prepared = await installationReview(options, true)
  const output = await confirm(prepared, options)
  const expected = Buffer.from(prepared.bytes)
  const bytes = await regularBytes(output, expected.length, 'Installed policy changed')
  ensure(bytes.equals(expected), 'Installed policy changed')
  return prepared
}

export async function installBlueprint(options) {
  const prepared = await installationReview(options, false)
  const { catalog, result, policy, bytes } = prepared
  const { providers, destination } = result
  if (options.review === undefined) {
    await verifyTrust(options.policy, catalog, policy, result.checks)
    await mkdir(destination, { mode: 0o700 })
    for (const { directory, adapter } of providers)
      await stageFiles(directory, catalog.packages.get(adapter).manifest)
    return result
  }
  const output = await confirm(prepared, options)
  await writeFile(output, bytes, { flag: 'wx', mode: 0o600 })
  return { ...result, output }
}
