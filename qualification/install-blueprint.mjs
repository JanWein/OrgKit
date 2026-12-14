// SPDX-License-Identifier: MIT
// The recipient verifies the installation without executing it. The optional
// Hub trials use a separate policy and start with a planner's proposal.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { operateProject } from './installation-hub.mjs'
import { combineTests, prepareTests, publishTests } from './split-checks.mjs'

const { values, positionals } = parseArgs({
  options: { operate: { type: 'boolean' }, studio: { type: 'boolean' }, split: { type: 'boolean' } },
  allowPositionals: true,
})
assert(
  positionals.length <= 1 && Object.keys(values).length <= 1,
  'Usage: node qualification/install-blueprint.mjs [runtime] [--operate | --studio | --split]',
)
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('..', import.meta.url)))
const studio = values.studio ? new AbortController() : undefined
if (studio) {
  assert(existsSync(join(runtime, 'dist/index.html')), 'Use a runtime with a built Studio')
  const stop = () => studio.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.stdin.once('data', stop)
  process.stdin.once('end', stop)
  process.stdin.resume()
}
const operate = !!(values.operate || studio)
const split = !!values.split
const projectTrial = operate || split
const revision = projectTrial ? 'head' : 'revision'
const home = await mkdtemp(join(tmpdir(), 'orgkit installation-'))
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: home,
  TEMP: home,
  TMP: home,
  TMPDIR: home,
  GIT_CONFIG_NOSYSTEM: '1',
}
const path = (file) => resolve(home, file)
const read = async (file) => JSON.parse(await readFile(path(file), 'utf8'))
const save = (file, value) =>
  writeFile(path(file), typeof value === 'string' ? value : JSON.stringify(value), {
    flag: 'wx',
    mode: 0o600,
  })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const apiVersion = 'orgkit/v1'
const version = '1.0.0'
const ref = (m) => m.name + '@' + m.version
const source = 'gitops/source'
const shared = 'forge/work'
const adapters = { [source]: 'gitops/reader@1.0.0', [shared]: 'forge/work-code@1.0.0' }
const intakePolicy = 'catalog/policy.json'
const policy = split ? 'catalog/test-publishers.json' : intakePolicy
const draft = 'catalog/draft.json'
const releases = 'catalog/bindings.json'
const recipientRoot = projectTrial ? 'project.json' : draft
const harness = 'tests/harness.json'
const testReleases = 'tests/bindings.json'
const trial = { read, save, path, cli, identity, intakePolicy, policy, releases, root: recipientRoot }

function command(executable, args, options = {}) {
  studio?.signal.throwIfAborted()
  const result = spawnSync(executable, args, {
    cwd: home,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 90000,
    ...options,
  })
  if (result.error) throw result.error
  assert.equal(result.signal, null)
  return result
}
function cli(args, expected = 0) {
  const result = command(process.execPath, [join(runtime, 'bin/orgkit.js'), ...args])
  const refused = expected instanceof RegExp
  assert.equal(result.status, refused ? 1 : expected, args[0] + ' ' + result.stderr)
  if (refused) {
    assert.equal(result.stdout, '')
    return assert.match(result.stderr, expected)
  }
  return JSON.parse(result.stdout)
}

// Git's own errors can include the private checkout path. Emit only an
// operation name and a bounded diagnostic from the child process status.
function git(operation, args, timeout = 90000) {
  studio?.signal.throwIfAborted()
  const result = spawnSync('git', args, {
    cwd: path('checkout'),
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout,
  })
  const code = result.error?.code
  if (code === 'ENOENT')
    throw Error('Git unavailable for ' + operation + '. Install Git and check PATH.')
  if (code === 'ETIMEDOUT') throw Error('Git ' + operation + ' exceeded ' + timeout + ' ms')
  if (result.error || result.status !== 0)
    throw Error(
      'Git ' +
        operation +
        ' failed' +
        (Number.isInteger(result.status) ? ' with exit ' + result.status : ''),
    )
  return result.stdout.trim()
}

const readHead = () =>
  git('HEAD lookup', ['rev-parse', '--verify', 'HEAD^{commit}'], projectTrial ? 4500 : 5000)

async function checkout() {
  await mkdir(path('checkout'))
  git('init', ['init', '--quiet', '--template='])
  await save('checkout/project.json', { project: 'analytics', task: 'Review the latest revision' })
  git('add', ['add', 'project.json'])
  git('commit', [
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.org',
    'commit',
    '-qm',
    'Project plan',
  ])
  const commit = readHead()
  assert(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit), 'Git returned an invalid commit ID')
  await save('checkout.path', path('checkout'))
  await save('proofs/fixtures.json', { commit })
  return commit
}

async function identity(name) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  await save(name + '.key', privateKey.export({ type: 'pkcs8', format: 'pem' }))
  await save(name + '.pub', publicKey.export({ type: 'spki', format: 'pem' }))
  return { privateKey, fingerprint: sha(publicKey.export({ type: 'spki', format: 'der' })) }
}

// Sign ephemeral local fixture files. No registry service or network is needed.
async function fixture(namespace, manifests) {
  const { privateKey, fingerprint } = await identity(namespace)
  await mkdir(path(namespace))
  const packages = []
  for (const manifest of manifests) {
    const bytes = JSON.stringify(manifest, null, 2) + '\n'
    const sha256 = sha(bytes)
    const message = Buffer.from([apiVersion, manifest.name, version, sha256, ''].join('\n'))
    const signature = sign(null, message, privateKey).toString('base64')
    packages.push({ name: manifest.name, version, sha256, signature })
    await save(join(namespace, sha256 + '.json'), bytes)
  }
  await save(join(namespace, 'index.json'), { apiVersion, packages })
  const operator = namespace + '-policy.json'
  const details = namespace + '-details.json'
  await save(operator, {
    sources: { [namespace]: { publicKey: namespace + '.pub', location: namespace } },
    providers: {},
  })
  await save(details, {
    namespace,
    owner: 'Local test',
    license: 'MIT',
    source: 'https://example.invalid',
    location: 'https://example.invalid/' + namespace,
    expires: new Date(Date.now() + 3600000).toISOString(),
  })
  const listing = cli([
    'profile',
    details,
    '--policy',
    operator,
    '--key',
    namespace + '.key',
    '--detailed',
  ])
  await save(join(namespace, 'listing.json'), listing)
  return { fingerprint, location: namespace }
}

async function receive() {
  const example = (name) => join(runtime, 'examples', name)
  const contract = await read(example('exchange/vocab/revision.json'))
  const git = await read(example('exchange/gitops/source.json'))
  const project = (name) => read(example('projects/catalog/' + name + '.json'))
  const [tickets, log, queue, channel] = await Promise.all(
    ['tickets', 'channel-log', 'queue', 'channel'].map(project),
  )
  // The project trials use the existing event-producing Git reader. Their
  // two adapter releases have identical bytes but different publisher keys.
  if (projectTrial) {
    git.name = 'forge/git'
    git.provides = { head: ref(contract) }
    contract.events = (await project('revision')).events
    for (const item of contract.metadata['orgkit.behavior'].cases)
      item.events = [{ event: 'changed', data: item.expected }]
  }
  // Keep the original program and package dispatch. These test manifests
  // share one provider and accept the exchange reader's matching data shape.
  tickets.provider = log.provider = shared
  tickets.requires.head = ref(contract)
  for (const [cap, expected] of [
    [queue, { opened: 0 }],
    [channel, { tickets: 0, messages: 0 }],
  ]) {
    cap.metadata = {
      'orgkit.behavior': {
        apiVersion: 'orgkit/behavior-v1',
        cases: contract.metadata['orgkit.behavior'].cases.map(({ id, inputs }) => ({
          id,
          inputs,
          expected,
          events: [],
          reads: [{ action: 'recent', input: {}, expected: [] }],
        })),
      },
    }
  }
  const desk = {
    apiVersion,
    kind: 'Blueprint',
    name: 'forge/desk',
    version,
    title: 'Review desk',
    inputs: git.inputs,
    nodes: {
      git: { use: ref(git), inputs: { project: { $input: 'project' } } },
      issues: { use: ref(tickets), bindings: { head: 'git.' + revision } },
      log: { use: ref(log), bindings: { queue: 'issues.queue' } },
    },
    provides: { [revision]: ref(contract), queue: ref(queue), channel: ref(channel) },
    exports: { [revision]: 'git.' + revision, queue: 'issues.queue', channel: 'log.channel' },
  }
  const adapter = async (provider, file) => {
    const bytes = await readFile(example(file))
    return {
      apiVersion,
      kind: 'Adapter',
      name: adapters[provider].split('@')[0],
      version,
      title: provider,
      runner: 'node',
      sha256: sha(bytes),
      content: bytes.toString('base64'),
    }
  }
  const reader = await adapter(
    source,
    projectTrial ? 'projects/provider.mjs' : 'exchange/gitops/source.mjs',
  )
  const work = await adapter(shared, 'projects/provider.mjs')
  const publishers = {
    vocab: await fixture('vocab', [contract]),
    gitops: await fixture('gitops', projectTrial ? [reader] : [git, reader]),
    forge: await fixture('forge', [
      ...(projectTrial ? [git] : []),
      tickets,
      log,
      queue,
      channel,
      desk,
      work,
    ]),
  }
  const indexes = Object.fromEntries(
    Object.keys(publishers).map((ns) => [ns, { file: ns + '/listing.json' }]),
  )
  await save('indexes.json', { apiVersion: 'orgkit/indexes-v1', indexes })
  await save('sources.json', { apiVersion: 'orgkit/intake-v1', publishers, adapters })
  const args = [
    'intake',
    ref(desk),
    'catalog',
    '--as',
    'team/desk@1.0.0',
    '--indexes',
    'indexes.json',
    '--anchors',
    'sources.json',
  ]
  const preview = cli(args)
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.ready, true)
  assert.equal(preview.resources.length, 3)
  assert.equal(preview.providers.length, 2)
  assert.equal(cli([...args, '--review', preview.review]).output, path(intakePolicy))
  assert.deepEqual((await read(intakePolicy)).providers, {})
  assert.deepEqual(await read(releases), adapters)
  if (projectTrial) {
    assert.equal(reader.sha256, work.sha256)
    const root = await read(draft)
    root.workflows = {
      review: {
        on: 'imported.head.changed',
        invoke: 'imported.queue.open',
        approval: true,
        attempts: 1,
      },
      notify: {
        on: 'imported.queue.created',
        invoke: 'imported.channel.post',
        approval: true,
        attempts: 1,
      },
    }
    await save(recipientRoot, root)
  }
  const expected = {
    [source]: { code: reader, components: [git] },
    [shared]: { code: work, components: [tickets, log] },
  }
  return { expected, desk }
}

const hash = (manifest) => sha(JSON.stringify(manifest, null, 2) + '\n')
const plan = (mapping = releases) => [
  'plan-checks',
  recipientRoot,
  '--policy',
  policy,
  '--releases',
  mapping,
]

// Inspect the intended installation, including workflows. Only the test host
// exercises the separate harness. A partial set is valid but cannot pass CI.
function planChecks(expected, file, claims = []) {
  const args = plan()
  if (file) args.push('--checks', file, '--require-complete')
  const report = cli(args, file && claims.length < 3 ? 2 : 0)
  assert.equal(report.scope, 'evidence-checklist')
  assert.equal(report.executed, false)
  assert.equal(report.resources, 3)
  assert.equal(report.expected, 3)
  assert.equal(report.matched, claims.length)
  assert.equal(report.complete, claims.length === 3)
  assert.deepEqual(report.untestable, [])
  assert.deepEqual(report.outputs.map((r) => r.port).sort(), [revision, 'queue', 'channel'].sort())
  for (const [port, id, provider, write] of [
    [revision, 'git', source],
    ['queue', 'issues', shared, 'open'],
    ['channel', 'log', shared, 'post'],
  ]) {
    const row = report.outputs.find((r) => r.port === port)
    const component = expected[provider].components.find((c) => c.provides[port])
    const claim = claims.find((c) => c.port === port)
    assert.equal(row.component, ref(component))
    assert.equal(row.contract, component.provides[port])
    assert.equal(row.provider, provider)
    assert.equal(row.adapter, adapters[provider])
    assert.deepEqual(row.instances, ['imported/' + id])
    assert.deepEqual(row.exports, [port])
    assert.match(row.suite, /^[a-f0-9]{64}$/)
    assert.equal(row.caseCount, 2)
    assert.deepEqual(row.fixtures, port === revision ? ['commit'] : [])
    assert.deepEqual(row.readActions, write ? ['recent'] : [])
    assert.deepEqual(row.writeActions, write ? [write] : [])
    assert.equal(row.status, claim ? 'verified' : 'pending')
    assert.equal(row.reviewer, claim?.reviewer)
    assert.equal(row.review, claim?.review)
  }
  assert(!existsSync(path('recipient')))
  return report
}

// Discovery identifies a signed child. Only the subsequent exercises and
// independent reviews can turn this locally pinned wrapper into evidence.
async function findHarness(required) {
  const args = ['find-harnesses', recipientRoot]
  const options = ['--policy', policy, '--releases', releases]
  const found = cli([...args, ...options])
  assert.equal(found.scope, 'test-harnesses')
  assert.equal(found.blueprint, required.blueprint)
  assert.equal(found.expected, required.expected)
  assert.equal(found.executed, false)
  assert.equal(found.verified, false)
  assert.equal(found.offset, 0)
  assert.equal(found.nextOffset, null)
  assert.equal(found.candidates.length, 1)
  const [candidate] = found.candidates
  assert.equal(candidate.ref, 'forge/desk@1.0.0')
  const pins = (await read(recipientRoot)).metadata['orgkit.dependencies'].selections
  const child = pins[candidate.ref]
  assert.equal(candidate.sha256, child.sha256)
  assert.equal(candidate.signer, child.signer)
  assert.equal(candidate.resources, 3)
  assert.deepEqual([...candidate.providers].sort(), [shared, source])
  assert.equal(candidate.tests.length, required.outputs.length)
  for (const { component, port, contract, fixtures, caseCount, readActions } of required.outputs) {
    const test = candidate.tests.find((t) => t.port === port)
    assert.deepEqual(test, { component, port, contract, export: port, fixtures, caseCount, readActions })
  }

  const select = [...args, candidate.ref, ...options]
  const preview = cli(select)
  assert.equal(preview.scope, 'test-harness')
  assert.equal(preview.blueprint, required.blueprint)
  assert.equal(preview.expected, required.expected)
  assert.equal(preview.executed, false)
  assert.equal(preview.verified, false)
  assert.equal(preview.output, undefined)
  assert.deepEqual(preview.candidate, candidate)
  assert.deepEqual(preview.bindings, adapters)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  const approve = [...select, '--save', 'tests', '--review']
  cli([...approve, sha('wrong harness review')], /review/i)
  assert(!existsSync(path('tests')))
  const saved = cli([...approve, preview.review])
  assert.deepEqual(saved, { ...preview, output: path('tests') })
  const wrapper = await read(harness)
  assert.equal(hash(wrapper), preview.harness)
  assert.deepEqual(
    Object.values(wrapper.nodes).map((node) => node.use),
    [candidate.ref],
  )
  assert.deepEqual(wrapper.metadata['orgkit.dependencies'].selections[candidate.ref], child)
  assert.deepEqual(await read(testReleases), adapters)

  const template = await read('tests/checks-template.json')
  const blank = cli([...plan(), '--template'])
  assert.equal(blank.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(blank.checks.length, 3)
  assert.equal(template.apiVersion, blank.apiVersion)
  assert.equal(template.checks.length, blank.checks.length)
  for (const entry of blank.checks)
    assert.deepEqual(
      template.checks.find((t) => t.port === entry.port),
      {
        ...entry,
        harness: 'harness.json',
        releases: 'bindings.json',
      },
    )
  return { candidates: [candidate], template }
}

const install = (directory, mapping = releases, root = recipientRoot) => [
  'install-blueprint',
  root,
  directory,
  '--policy',
  policy,
  '--releases',
  mapping,
]
async function stage(expected, checks, test) {
  const directory = test ? test.directory : 'recipient'
  const mode = checks ? ['--checks', 'proofs/checks.json'] : ['--without-evidence']
  const args = [...install(directory, test?.releases, test?.harness), ...mode]
  const preview = cli(args)
  assert.equal(preview.scope, 'install-blueprint')
  assert.equal(preview.withoutEvidence, !checks)
  assert.equal(preview.executionPinsChecked, false)
  assert.equal(preview.executed, false)
  assert.equal(preview.output, undefined)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(preview.providers.map((p) => p.provider).sort(), Object.keys(expected).sort())
  for (const item of preview.providers) {
    const { code, components } = expected[item.provider]
    assert.equal(item.adapter, ref(code))
    assert.deepEqual(item.files, [['adapter.mjs', code.sha256]])
    assert.equal(item.entry, 'adapter.mjs')
    assert(item.directory.startsWith(path(directory) + sep))
    assert.deepEqual(
      await readFile(join(item.directory, item.entry)),
      Buffer.from(code.content, 'base64'),
    )
    assert.equal(item.components.length, components.length)
    for (const component of components) {
      const selected = item.components.find((c) => c.ref === ref(component))
      const key = createPublicKey(await readFile(path(component.name.split('/')[0] + '.pub')))
      assert.equal(selected.sha256, hash(component))
      assert.equal(selected.signer, sha(key.export({ type: 'spki', format: 'der' })))
    }
  }
  if (checks) {
    if (projectTrial) assert.deepEqual(preview.workflows.map((w) => w.name).sort(), ['notify', 'review'])
    assert.equal(preview.checks.length, checks.length)
    for (const check of checks) {
      const claim = preview.checks.find((c) => c.review === check.review)
      const component = Object.values(expected)
        .flatMap((p) => p.components)
        .find((c) => c.provides[check.port])
      assert.equal(claim.reviewer, check.reviewer)
      assert.equal(claim.component, ref(component))
      assert.equal(claim.port, check.port)
      assert.equal(claim.contract, component.provides[check.port])
    }
    cli([...args, '--review', sha('wrong installation review')], /installation review changed/i)
  }
  const approved = cli([...args, '--review', preview.review])
  assert.equal(approved.review, preview.review)
  assert.equal(approved.executed, false)
  assert(isAbsolute(approved.output) && approved.output.startsWith(home + sep))
  assert.equal(sha(await readFile(approved.output)), preview.installedDigest)
  const { providers, sources } = await read(approved.output)
  assert.deepEqual(Object.keys(providers).sort(), Object.keys(expected).sort())
  const selected = Object.values(sources).flatMap((source) => Object.keys(source.snapshot))
  assert.deepEqual(selected.sort(), preview.releases.map((r) => r.name).sort())
  if (split) {
    const probes = preview.releases.filter((r) => r.kind === 'Blueprint').map((r) => r.name)
    assert.deepEqual(probes, [test?.candidate.ref ?? 'forge/desk@1.0.0'])
  }
  for (const item of preview.providers) {
    const { code, components } = expected[item.provider]
    const grant = providers[item.provider]
    assert.equal(resolve(dirname(approved.output), grant.file), join(item.directory, item.entry))
    assert.equal(grant.origin.release, hash(code))
    assert.equal(grant.sha256, code.sha256)
    assert.deepEqual(grant.packages.sort(), components.map((m) => m.name).sort())
    assert.deepEqual(grant.releases.sort(), components.map(hash).sort())
    assert.deepEqual(
      grant.flows.sort(),
      components.flatMap((m) => Object.values(m.requires || {})).sort(),
    )
    assert.deepEqual(grant.actions, [])
    for (const key of ['secrets', 'secretFiles', 'connections', 'destination'])
      assert.equal(grant[key], undefined)
  }
  assert.deepEqual((await read(policy)).providers, {})
  return approved
}

// Grant only the reads in the two suites. The local checkout is supplied to
// the test host alone. Keep generated installation policies untouched.
async function withReads(output, testHost, suffix = '') {
  const config = await read(output)
  const work = config.providers[shared]
  if (work) {
    const reads = ['forge/queue#recent']
    if (work.packages.includes('forge/channel-log')) reads.push('forge/channel#recent')
    work.actions = work.readOnly = reads
  }
  if (testHost)
    config.providers[source].secretFiles = {
      [projectTrial ? 'REPOSITORY' : 'CHECKOUT']: path('checkout.path'),
    }
  const file = join(dirname(output), (testHost ? 'exercise' : 'verification') + suffix + '.json')
  await save(file, config)
  return file
}

async function stageTests(expected, { candidates, template }) {
  const hosts = {}
  for (const candidate of candidates) {
    const ports = split ? [candidate.port] : [revision, 'queue', 'channel']
    const item = template.checks.find((c) => c.port === ports[0])
    const suffix = split ? '-' + candidate.port : ''
    const test = {
      candidate,
      directory: 'test-host' + suffix,
      harness: 'tests/' + item.harness,
      releases: 'tests/' + item.releases,
    }
    const selected = {}
    for (const [provider, grant] of Object.entries(expected)) {
      const components = grant.components.filter((c) => !split || candidate.components.includes(ref(c)))
      if (components.length) selected[provider] = { code: grant.code, components }
    }
    const installed = await stage(selected, undefined, test)
    const active = await withReads(installed.output, true, suffix)
    const key = 'reviewer' + suffix
    const { fingerprint } = await identity('proofs/' + key)
    for (const port of ports) hosts[port] = { ...test, installed, active, key, fingerprint }
  }
  return hosts
}

async function attest(hosts, { template }) {
  const checks = []
  for (const port of [revision, 'queue', 'channel']) {
    const host = hosts[port]
    const { candidate, key, fingerprint: reviewer } = host
    const item = template.checks.find((c) => c.port === port)
    assert.equal(item.review, '')
    assert.equal(item.reviewer, '')
    assert.equal(item.fixtures, port === revision ? '' : undefined)
    const statement = 'proofs/' + port + '-statement.json'
    const request = [host.harness, port, '--input', 'proofs/fixtures.json', '--releases', host.releases]
    const report = cli(['exercise', ...request, '--policy', host.active, '--state', 'case-' + port])
    assert.deepEqual(
      report.subject.map((s) => s.name),
      host.installed.releases.map((r) => r.name),
    )
    if (!split) assert.equal(report.subject.length, 9)
    const child = report.subject.find((s) => s.name === candidate.ref)
    const publisher = report.predicate.publishers.find((p) => p.name === candidate.ref)
    assert.equal(child.digest.sha256, candidate.sha256)
    assert.equal(publisher.signer, candidate.signer)
    assert.equal(report.predicate.adapters.length, host.installed.providers.length)
    assert.equal(report.predicate.cases.length, 2)
    assert(report.predicate.cases.every((c) => c.reads === (port === revision ? 0 : 1)))
    await save(statement, report)
    const result = cli(['review-statement', statement, ...request, '--policy', policy])
    assert.equal(result.executionPinsChecked, false)
    assert.equal(result.review, sha(JSON.stringify(report)))
    const evidence = port + '-proof.json'
    await save(
      'proofs/' + evidence,
      cli(['endorse', statement, '--key', 'proofs/' + key + '.key', '--review', result.review]),
    )
    checks.push({
      ...item,
      harness: '../tests/' + item.harness,
      releases: '../tests/' + item.releases,
      // All reports bind the entire --input file, even for an unused fixture.
      fixtures: 'fixtures.json',
      evidence,
      publicKey: key + '.pub',
      reviewer,
      review: result.review,
    })
  }
  const document = { ...template, checks }
  const combinedChecks = split ? await combineTests(trial, document) : undefined
  if (!split) await save('proofs/checks.json', document)
  await save('proofs/incomplete.json', { ...document, checks: checks.slice(0, 2) })
  const wrong = structuredClone(document)
  wrong.checks[0].review = sha('wrong statement review')
  await save('proofs/wrong.json', wrong)
  const { commit } = await read('proofs/fixtures.json')
  const changed = (commit.startsWith('0') ? '1' : '0') + commit.slice(1)
  await save('proofs/changed-commit.json', { commit: changed })
  await save('proofs/changed-input.json', {
    ...document,
    checks: [{ ...checks[0], fixtures: 'changed-commit.json' }, ...checks.slice(1)],
  })
  const envelope = await read('proofs/' + checks[0].evidence)
  const signature = Buffer.from(envelope.signature, 'base64url')
  signature[0] ^= 1
  await save('proofs/altered.json', { ...envelope, signature: signature.toString('base64url') })
  await save('proofs/invalid.json', {
    ...document,
    checks: [{ ...checks[0], evidence: 'altered.json' }, ...checks.slice(1)],
  })
  return { checks, combinedChecks }
}

async function refusals() {
  await save('swapped.json', { [source]: adapters[shared], [shared]: adapters[source] })
  cli([...plan(), '--checks', 'proofs/invalid.json'], /signature verification failed/i)
  for (const [directory, file, mapping, reason] of [
    ['swapped', 'checks', 'swapped.json', /Evidence differs|Evidence adapter differs/],
    ['changed-fixture', 'changed-input', releases, /Evidence differs/],
    ['missing', 'incomplete', releases, /Missing behavior checks/],
    ['unreviewed', 'wrong', releases, /Behavior evidence review changed/],
  ]) {
    const args = ['--checks', 'proofs/' + file + '.json']
    if (file !== 'incomplete') cli([...plan(mapping), ...args], reason)
    cli([...install(directory, mapping), ...args], reason)
    assert(!existsSync(path(directory)), 'Refusal must precede staging')
  }
}

async function verifyInstallation(output, checks, hosts) {
  // The recipient deliberately excludes test-only blueprints. Check their
  // execution pins against the corresponding narrow installations.
  const recipient = split ? undefined : await withReads(output, false)
  const local = (file) => resolve(path('proofs'), file)
  for (const { evidence, reviewer, port, review, harness, releases, fixtures, publicKey } of checks) {
    const verification = recipient ?? (await withReads(hosts[port].installed.output, false, '-' + port))
    const result = cli([
      'evidence',
      local(evidence),
      local(harness),
      port,
      '--input',
      local(fixtures),
      '--releases',
      local(releases),
      '--policy',
      verification,
      '--public-key',
      local(publicKey),
      '--reviewer',
      reviewer,
    ])
    assert.equal(result.scope, 'installation')
    assert.equal(result.executed, false)
    assert.equal(result.executionPinsChecked, true)
    assert.equal(result.review, review)
  }
}

// Separate native protocol trial on the disposable test host. Exercise each
// write twice using its original delivery ID. These writes are outside the
// signed read-only suites and never use the recipient's installation.
async function replay(testHost, commit) {
  const adapter = (await read(testHost)).providers[shared]
  const file = resolve(dirname(testHost), adapter.file)
  assert.equal(sha(await readFile(file)), adapter.sha256)
  await mkdir(path('tickets'))
  await mkdir(path('channel-log'))
  function call(name, message) {
    const input = JSON.stringify({
      apiVersion: 'orgkit/provider-v1',
      package: 'forge/' + name,
      ...message,
    })
    const result = command(process.execPath, [file], { input, cwd: path(name) })
    assert.equal(result.status, 0)
    const reply = JSON.parse(result.stdout)
    assert.equal(reply.ok, true)
    return reply
  }
  function deliver(name, port, action, input) {
    const request = { op: 'invoke', port, action, input, delivery: sha(action + commit) }
    const first = call(name, request).output
    assert.deepEqual(call(name, request).output, first)
    const rows = call(name, { op: 'invoke', port, action: 'recent', input: {} }).output
    assert.equal(rows.length, 1)
    return rows[0]
  }
  const head = { project: 'analytics', commit }
  const observe = { op: 'apply', dependencies: { head } }
  assert.equal(call('tickets', observe).outputs.queue.opened, 0)
  const ticket = deliver('tickets', 'queue', 'open', head)
  assert.deepEqual(ticket, { ...head, number: 1 })
  const { outputs, events } = call('tickets', observe)
  assert.equal(outputs.queue.opened, 1)
  const text = 'analytics · Review ticket #1 opened for commit ' + commit + '.'
  assert.deepEqual(events, [{ port: 'queue', event: 'created', data: { ...ticket, text } }])
  const sync = { op: 'apply', dependencies: outputs }
  call('channel-log', sync)
  const notice = deliver('channel-log', 'channel', 'post', events[0].data)
  assert.deepEqual(notice, { text, reference: 'local-' + sha('post' + commit) })
  assert.deepEqual(call('channel-log', sync).outputs.channel, { tickets: 1, messages: 1 })
}

let commit
try {
  await mkdir(path('proofs'))
  commit = await checkout()
  const { expected, desk } = await receive()
  const tests = split ? await publishTests(trial, desk) : undefined
  const required = planChecks(expected)
  const selected = split ? await prepareTests(trial, tests, required) : await findHarness(required)
  const hosts = await stageTests(expected, selected)
  const { checks, combinedChecks } = await attest(hosts, selected)
  const partial = planChecks(expected, 'proofs/incomplete.json', checks.slice(0, 2))
  const complete = planChecks(expected, 'proofs/checks.json', checks)
  await replay(hosts.channel.active, commit)
  await refusals()
  assert(!existsSync(path('recipient')))
  assert.deepEqual((await read(policy)).providers, {})
  const { output, review, destination } = await stage(expected, checks)
  await verifyInstallation(output, checks, hosts)
  const deployment = operate
    ? await operateProject({
        installation: {
          review,
          output,
          destination,
          policy,
          releases,
          checks: 'proofs/checks.json',
          root: recipientRoot,
        },
        runtime,
        home,
        env,
        read,
        save,
        commit,
        cli,
        signal: studio?.signal,
      })
    : undefined
  assert.deepEqual((await read(policy)).providers, {})
  if (!studio)
    console.log(
      JSON.stringify(
        {
          passed: true,
          source: 'local Git',
          components: 3,
          providers: 2,
          ...(split
            ? {
                testBlueprints: tests.map((t) => t.ref),
                preparedChecks: selected.preparedChecks,
                combinedChecks,
                duplicateRefused: true,
                executionPinScope: 'test-hosts',
              }
            : { harness: selected.candidates[0].ref }),
          checkedPorts: checks.map((c) => c.port),
          matchedChecks: [required.matched, partial.matched, complete.matched],
          cases: 6,
          tickets: 1,
          notices: 1,
          duplicateDeliveriesSuppressed: 2,
          swappedAdaptersRejected: true,
          changedFixtureRejected: true,
          missingCheckRejected: true,
          wrongReviewRejected: true,
          executionPinsChecked: true,
          recipientExecuted: operate,
          deployment,
        },
        null,
        2,
      ),
    )
} catch (error) {
  if (!studio?.signal.aborted || error !== studio.signal.reason) {
    // This independent observation cannot prove why a previous call failed.
    // Never retry a deployment or a delivery to collect diagnostics.
    if (commit && !studio?.signal.aborted) {
      let diagnostic
      try {
        diagnostic = readHead() === commit ? 'same commit' : 'different commit'
      } catch (probe) {
        diagnostic = probe.message
      }
      console.error('Separate Git HEAD check after trial failure: ' + diagnostic)
    }
    throw error
  }
} finally {
  if (studio) process.stdin.pause()
  assert.equal(dirname(home), resolve(tmpdir()))
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
