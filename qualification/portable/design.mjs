// SPDX-License-Identifier: MIT
// Two design teams exchange signed architectures without installing any adapter.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    operate: { type: 'boolean' },
    separate: { type: 'boolean' },
    'compare-python': { type: 'boolean' },
    studio: { type: 'boolean' },
    'stdio-lifetime': { type: 'boolean' },
  },
})
assert(
  positionals.length <= 1 && !(values.operate && (values.separate || values.studio)),
  'Usage: node qualification/portable/design.mjs [runtime] [--operate | --separate [--studio] [--compare-python] | --studio]',
)
assert(!values['compare-python'] || values.separate, 'Use --compare-python with --separate')
assert(!values['stdio-lifetime'] || values.studio, 'Use --stdio-lifetime with --studio')
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('../..', import.meta.url)))
const sample = (file) => join(runtime, 'examples/project-transfer/sample', file)
const cli = join(runtime, 'bin/orgkit.js')
const base = await mkdtemp(join(tmpdir(), 'orgkit design-'))
const author = join(base, 'author')
const recipient = join(base, 'recipient')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  GIT_CONFIG_NOSYSTEM: '1',
  TMPDIR: base,
  TMP: base,
  TEMP: base,
}
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const save = (file, value) => writeFile(file, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
const clean = (path) => rm(path, { recursive: true, force: true, maxRetries: 5 })
const project = 'lab/review@1.0.0'
const portfolio = 'studio/portfolio'
const adapters = ['forge/project-adapter@1.0.0', 'lab/check-adapter@1.0.0']
let step = 'setup'

function run(cwd, ...args) {
  step = args[0]
  return JSON.parse(
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      env,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 60000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )
}
const send = (...args) => run(author, ...args)
const receive = (...args) => run(recipient, ...args)
const denied = (reason) => (e) => e.status === 1 && reason.test(e.stderr)

async function unpack(cwd, { archive, sha256, ref }, directory, trust = 'trust.json') {
  const args = ['unpack-blueprint', archive, directory, '--policy', trust, '--sha256', sha256]
  const preview = run(cwd, ...args)
  assert.equal(preview.root, ref)
  assert.deepEqual(preview.adapters, adapters)
  assert.equal(preview.providerGrantsAdded, 0)
  const { output } = run(cwd, ...args, '--review', preview.review)
  assert.deepEqual((await read(output)).providers, {})
  return output
}

async function design(cwd, input, policy, output, projects) {
  const result = run(cwd, 'design', input, '--policy', policy, '--save', output)
  assert.equal(result.scope, 'design')
  assert.equal(result.published, false)
  assert.deepEqual(result.parameters, [])
  const pins = result.manifest.metadata['orgkit.dependencies'].selections
  assert.equal(pins[project].version, '1.0.0')
  assert.equal(result.dependencies, Object.keys(pins).length)
  const bytes = await readFile(join(cwd, output))
  assert.deepEqual(JSON.parse(bytes), result.manifest)
  assert.equal(sha(bytes), result.review)
  assert.equal(result.resources.length, 4 * projects)
  assert.equal(result.workflows.length, 2 * projects)
  assert(result.workflows.every((w) => w.approval === true))
  // Every check must receive the revision from its own project's Git reader.
  const checks = result.resources.filter((r) => r.package === 'lab/local-check')
  assert.equal(checks.length, projects)
  for (const check of checks) {
    const repo = check.id.replace(/\/check$/, '/repo')
    assert.deepEqual(check.bindings.head, { id: repo, port: 'head', contract: 'forge/revision@1.0.0' })
    assert(result.resources.some((r) => r.id === repo && r.package === 'forge/git'))
  }
  assert.deepEqual((await read(policy)).providers, {})
  return result
}

async function publish(policy, exporter, version, projects) {
  const file = version + '.json'
  const signed = 'release-' + file
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: portfolio,
    version,
    title: 'Project portfolio',
    nodes: {},
    provides: {},
    exports: {},
  }
  for (const name of projects) {
    root.nodes[name] = { use: project }
    root.provides[name] = 'forge/commit-status@1.0.0'
    root.exports[name] = name + '.result'
  }
  await save(join(author, file), root)
  const result = await design(author, file, policy, signed, projects.length)
  for (const command of ['plan', 'prepare'])
    assert.throws(() => send(command, file, '--policy', policy), denied(/Provider denied/))
  const registry = join(dirname(policy), 'studio')
  const published = send('publish', signed, registry, '--key', 'studio.key', '--review', result.review)
  assert.equal(published.sha256, result.review)
  const ref = portfolio + '@' + version
  const archive = join(recipient, file)
  const args = [
    'pack-blueprint',
    ref,
    archive,
    '--policy',
    exporter,
    ...adapters.flatMap((id) => ['--adapter', id]),
  ]
  const preview = send(...args)
  assert.equal(preview.releases.length, 13)
  assert.deepEqual(preview.adapters, adapters)
  const { sha256 } = send(...args, '--review', preview.review)
  return { ref, archive, sha256, digest: published.sha256 }
}

async function contribute() {
  const sha256 = (await readFile(sample('SHA256.txt'), 'utf8')).trim()
  const fixture = { archive: sample('review.json'), sha256, ref: project }
  const policy = await unpack(author, fixture, 'vendor', sample('trust.json'))
  const exporter = join(dirname(policy), 'exporter.json')
  send('keygen', 'studio')
  const { fingerprint } = send('fingerprint', 'studio.pub')
  const source = { publicKey: 'studio.pub', fingerprint }
  const config = await read(policy)
  config.sources.studio = { ...source, location: 'studio' }
  await copyFile(join(author, source.publicKey), join(dirname(policy), source.publicKey))
  await save(exporter, config)

  // Provision the recipient's trust separately from either archive.
  const trust = await read(sample('trust.json'))
  for (const { publicKey } of Object.values(trust.sources))
    await copyFile(sample(publicKey), join(recipient, publicKey))
  await copyFile(join(author, source.publicKey), join(recipient, source.publicKey))
  trust.sources.studio = { ...source, location: 'unavailable/studio' }
  await save(join(recipient, 'trust.json'), trust)
  const first = await publish(policy, exporter, '1.0.0', ['web', 'mobile'])
  const update = await publish(policy, exporter, '1.1.0', ['web', 'mobile', 'support'])
  await clean(author)
  return { first, update, fingerprint }
}

function checkUpdate(report, { first, update, fingerprint }) {
  assert.equal(report.scope, 'update')
  assert.equal(report.executed, false)
  assert.equal(report.published, false)
  assert.match(report.review, /^[a-f0-9]{64}$/)
  assert.deepEqual(report.changes, [
    { node: 'source', from: first.ref, to: update.ref, kind: 'Blueprint' },
  ])
  assert.deepEqual(report.before, { resources: 8, workflows: 4 })
  assert.deepEqual(report.after, { resources: 12, workflows: 6 })
  assert.deepEqual(report.warnings, [])
  assert.deepEqual(report.exports, [])
  assert.equal(report.releases.length, 2)
  for (const [expected, operation] of [
    [first, 'remove'],
    [update, 'add'],
  ]) {
    const release = report.releases.find((r) => r.ref === expected.ref)
    assert.equal(release.operation, operation)
    assert.equal(release.signer, fingerprint)
    assert.equal(release.sha256, expected.digest)
  }
  assert.equal(report.resources.length, 4)
  assert(report.resources.every((r) => r.operation === 'add' && r.id.startsWith('source/support/')))
  assert.deepEqual(report.workflows.map((w) => w.name).sort(), [
    'source/support/notify',
    'source/support/review',
  ])
  assert(report.workflows.every((w) => w.operation === 'add' && w.after.approval === true))
}

// Request a separate approval for the versioned wrapper. Only the CLI writes
// the operator copy. A design of the same version provides an independent check.
async function handoff(args, releases, after) {
  const command = ['review-update', 'edited.json', ...args, '--pin']
  const report = receive(...command)
  checkUpdate(report, releases)
  const { sha256, dependencies } = report.pinned
  assert.equal(sha256, after.review)
  assert.deepEqual(dependencies, after.manifest.metadata['orgkit.dependencies'])
  const selected = [...report.retained, ...report.releases.filter((r) => r.operation === 'add')]
  const identities = new Map(selected.map((r) => [r.ref, r]))
  const used = new Set()
  for (const [request, { version, signer, sha256 }] of Object.entries(dependencies.selections)) {
    const ref = request.split('@')[0] + '@' + version
    const release = identities.get(ref)
    assert.equal(release.signer, signer)
    assert.equal(release.sha256, sha256)
    used.add(ref)
  }
  assert.equal(used.size, selected.length)
  const saved = receive(...command, '--save', 'handoff.json', '--review', report.review)
  assert.equal(saved.review, report.review)
  assert.deepEqual(saved.pinned, report.pinned)
  assert.equal(saved.output, join(recipient, 'handoff.json'))
  const bytes = await readFile(saved.output)
  assert.equal(sha(bytes), sha256)
  assert.deepEqual(JSON.parse(bytes), after.manifest)
  return report.pinned
}

// Studio uses one catalog for both versions. Reference the unchanged vendor
// snapshots and copy only the two verified portfolio releases into a new index.
async function comparison(initial, updated, releases) {
  const { first, update, fingerprint } = releases
  const left = await read(initial)
  const right = await read(updated)
  assert.deepEqual(left.providers, {})
  assert.deepEqual(right.providers, {})
  const studio = { location: 'registry-studio', publicKey: 'studio.pub', fingerprint, snapshot: {} }
  const sources = { studio }
  for (const ns of ['forge', 'lab']) {
    const source = left.sources[ns]
    assert.deepEqual(source, right.sources[ns])
    sources[ns] = {
      ...source,
      location: join('initial', source.location),
      publicKey: join('initial', source.publicKey),
    }
  }
  const registry = join(recipient, studio.location)
  await mkdir(registry, { mode: 0o700 })
  const packages = []
  for (const [file, policy, release] of [
    [initial, left, first],
    [updated, right, update],
  ]) {
    const source = policy.sources.studio
    assert.equal(source.fingerprint, fingerprint)
    assert.deepEqual(source.snapshot, { [release.ref]: release.digest })
    const folder = join(dirname(file), source.location)
    const index = await read(join(folder, 'index.json'))
    assert.equal(index.packages.length, 1)
    const [entry] = index.packages
    assert.equal(entry.name + '@' + entry.version, release.ref)
    assert.equal(entry.sha256, release.digest)
    const name = release.digest + '.json'
    await copyFile(join(folder, name), join(registry, name), 1)
    packages.push(entry)
    studio.snapshot[release.ref] = release.digest
  }
  await save(join(registry, 'index.json'), { apiVersion: 'orgkit/v1', packages })
  await save(join(recipient, 'comparison.json'), { sources, providers: {} })
}

async function adopt(releases) {
  const { first, update } = releases
  await assert.rejects(
    unpack(recipient, first, 'initial', sample('trust.json')),
    denied(/Unknown publisher studio/),
  )
  const initial = await unpack(recipient, first, 'initial')
  const { manifest } = receive(
    'starter',
    'blueprint',
    'team/company',
    'team',
    '--policy',
    initial,
    '--from',
    first.ref,
  )
  const before = await design(recipient, manifest, initial, 'before.json', 2)

  // A new release needs its own expected digest. Retain the old snapshot and company contract.
  await assert.rejects(
    unpack(recipient, { ...update, sha256: first.sha256 }, 'update'),
    denied(/Transfer digest mismatch/),
  )
  const updated = await unpack(recipient, update, 'update')
  const original = await read(manifest)
  assert.equal(original.nodes.source.use, first.ref)
  await save(join(recipient, 'updates.json'), { source: update.ref })
  const args = ['updates.json', '--policy', updated, '--before-policy', initial]
  const review = receive('review-update', manifest, ...args)
  checkUpdate(review, releases)
  const draft = join(recipient, 'reviewed.json')
  const approval = ['--save', draft, '--review', review.review]
  // An approval for the original draft must not authorize a later edit.
  const version = '1.1.0'
  await save(join(recipient, 'edited.json'), { ...original, version })
  assert.throws(
    () => receive('review-update', 'edited.json', ...args, ...approval),
    denied(/Update review changed/),
  )
  await assert.rejects(readFile(draft), { code: 'ENOENT' })
  const saved = receive('review-update', manifest, ...args, ...approval)
  assert.equal(saved.output, draft)
  assert.equal(saved.review, review.review)
  const company = await read(draft)
  assert.deepEqual(company, {
    ...original,
    nodes: { source: { ...original.nodes.source, use: update.ref } },
  })
  assert.deepEqual(await read(manifest), original)
  const pinned = await design(recipient, manifest, initial, 'pinned.json', 2)
  assert.equal(pinned.review, before.review)

  // Version the recipient's wrapper separately from selecting a new dependency.
  await save(join(recipient, 'adopt.json'), { ...company, version })
  const after = await design(recipient, 'adopt.json', updated, 'after.json', 3)
  assert.deepEqual(after.manifest.provides, before.manifest.provides)
  assert.notEqual(after.review, before.review)
  const approved = await handoff(args, releases, after)
  assert.throws(() => receive('plan', 'handoff.json', '--policy', updated), denied(/Provider denied/))
  if (values.studio && !values.separate) {
    await comparison(initial, updated, releases)
    const result = receive('review-update', manifest, 'updates.json', '--policy', 'comparison.json')
    checkUpdate(result, releases)
  }
  return {
    approved,
    resources: [before.resources.length, after.resources.length],
    approvalRules: after.workflows.length,
    update: {
      from: first.ref,
      to: update.ref,
      addedResources: review.resources.length,
      addedApprovals: review.workflows.length,
      pinnedRequests: Object.keys(approved.dependencies.selections).length,
      warnings: review.warnings,
      staleReviewBlocked: true,
    },
  }
}

const stopped = new AbortController()
if (values.studio) {
  const stop = () => stopped.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  if (values['stdio-lifetime']) {
    process.stdin.once('end', stop)
    process.stdin.resume()
  }
}
async function interactive(url, credentials, instructions, exit) {
  const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert(page.ok && (await page.text()).includes('OrgKit'), 'A built Studio is required')
  const file = join(recipient, 'demo-access.txt')
  await writeFile(file, [url, ...credentials, '', ...instructions, ''].join('\n'), {
    flag: 'wx',
    mode: 0o600,
  })
  if (stopped.signal.aborted) return
  console.log('OrgKit Studio ' + url)
  console.log('Private login file ' + file)
  console.log(instructions.at(-1) + '. Press Ctrl+C to discard the temporary projects.')
  await Promise.race([once(stopped.signal, 'abort'), exit])
}

async function openStudio({ url, operator, planner, exited }, commits) {
  step = 'open project operations'
  assert.equal(new Set(Object.values(commits)).size, 3)
  await interactive(
    url,
    ['Operator', operator, '', 'Planner', planner],
    [
      'company · 12 resources, 3 repositories',
      ...Object.entries(commits).map(([group, commit]) => group + ' · ' + commit),
      '',
      'Sign in as Operator and open company → Operations → Deliveries',
    ],
    exited,
  )
  return { interactive: true, repositories: 3 }
}

// With --studio alone none of the designs has a deployment identity or provider.
async function show() {
  step = 'open design workspace'
  const grant = { permissions: ['catalog', 'plan'] }
  await save(join(recipient, 'hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      initial: { policy: 'initial/policy.json', root: 'team/blueprint.json' },
      update: { policy: 'update/policy.json', root: 'adopt.json' },
      comparison: { policy: 'comparison.json', root: 'team/blueprint.json' },
    },
    identities: {
      designer: { tokenEnv: 'DESIGNER', projects: { initial: grant, update: grant, comparison: grant } },
    },
  })
  if (stopped.signal.aborted) return
  const token = randomBytes(32).toString('hex')
  const hub = spawn(process.execPath, [cli, 'hub', 'hub.json'], {
    cwd: recipient,
    env: { ...env, DESIGNER: token },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const exit = once(hub, 'exit')
  try {
    const [line] = await Promise.race([
      exit,
      once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    ])
    const match = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert(match)
    const url = 'http://127.0.0.1:' + match[1]
    await interactive(
      url,
      ['Designer', token],
      [
        'initial · 8 resources',
        'update · 12 resources',
        'Use Prepare design → Review design in either project.',
        '',
        'In comparison, open the project menu → Review updates. Under Update source, select studio/portfolio@1.1.0 → Preview changes',
      ],
      exit,
    )
  } finally {
    if (hub.pid && hub.exitCode === null && hub.signalCode === null) {
      hub.kill()
      await exit
    }
  }
}

try {
  await mkdir(author)
  await mkdir(recipient)
  const { approved, ...evidence } = await adopt(await contribute())
  const report = { passed: true, scope: 'design', ...evidence, providers: 0 }
  if (values.operate || values.separate) {
    step = 'recipient deployment'
    const { operate } = await import('./operate.mjs')
    report.deployment = await operate(
      { runtime, recipient, env, receive, adapters, approved },
      {
        separate: !!values.separate,
        openStudio: values.studio ? openStudio : undefined,
        comparePython: !!values['compare-python'],
      },
    )
  }
  console.log(JSON.stringify(report))
  if (values.studio && !values.separate) await show()
} catch (error) {
  const line = error.stack?.match(/design\.mjs:(\d+):/)?.[1]
  console.error('Design exercise failed during ' + step + (line ? ' at line ' + line : ''))
  process.exitCode = 1
} finally {
  if (values['stdio-lifetime']) process.stdin.pause()
  await clean(base)
}
