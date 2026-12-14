// SPDX-License-Identifier: MIT
// Controlled synthetic roles. Only the public CLI, Git and example manifests
// cross the boundary between the publishers, desk author and final operator.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const mode = ['--verify', '--operate', '--compare'].includes(args.at(-1)) ? args.pop() : undefined
assert(
  args.length <= 1 && (!args.length || (args[0] && !args[0].startsWith('-'))),
  'Usage: node qualification/authoring.mjs [runtime] [--verify|--operate|--compare]',
)
const runtime = resolve(args[0] ?? fileURLToPath(new URL('..', import.meta.url)))
const cli = join(runtime, 'bin/orgkit.js')
const temporary = resolve(tmpdir())
const home = await mkdtemp(join(temporary, 'orgkit-authoring-'))
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const sample = (name) => read(join(runtime, 'examples/projects', name + '.json'))
const save = (path, data) =>
  writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const absent = (path) => assert.rejects(lstat(path), { code: 'ENOENT' })
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const hex = /^[a-f0-9]{64}$/
const revision = 'forge/revision@1.0.0'
const gitComponent = 'forge/git@1.0.0'
const tickets = 'issues/tickets@1.0.0'
const channel = 'chat/channel-log@1.0.0'
const desk = 'desk/triage@1.0.0'
const indexes = {}
const publishers = {}
const signed = {}

function command(cwd, executable, args, expected = [0]) {
  const result = spawnSync(executable, args, {
    cwd,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: cwd,
      TEMP: cwd,
      TMP: cwd,
      TMPDIR: cwd,
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 90000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error) throw result.error
  assert(expected.includes(result.status), result.stderr)
  return result
}
const run = (cwd, ...args) => JSON.parse(command(cwd, process.execPath, [cli, ...args]).stdout)
const deny = (cwd, ...args) => command(cwd, process.execPath, [cli, ...args], [1]).stderr
const git = (cwd, ...args) => command(cwd, 'git', ['-c', 'core.autocrlf=false', ...args])

async function workspace(name) {
  const path = join(home, name)
  await mkdir(path, { mode: 0o700 })
  return path
}

// Each disposable repository exports only public JSON through its own index.
// The team's signing key never enters Git or the consumer's catalog.
async function publish(cwd, namespace, manifests) {
  const repo = join(cwd, 'public')
  await mkdir(repo, { mode: 0o700 })
  run(cwd, 'keygen', 'identity')
  const key = createPublicKey(await readFile(join(cwd, 'identity.pub')))
  const fingerprint = hash(key.export({ type: 'spki', format: 'der' }))
  const registry = join(repo, 'registry')
  for (const { path, review } of manifests) {
    const manifest = await read(path)
    if (review) {
      const stale = deny(
        cwd,
        'publish',
        path,
        registry,
        '--key',
        'identity.key',
        '--review',
        '0'.repeat(64),
      )
      assert.match(stale, /review/i)
      await absent(join(registry, 'index.json'))
    }
    const result = run(
      cwd,
      'publish',
      path,
      registry,
      '--key',
      'identity.key',
      ...(review ? ['--review', review] : []),
    )
    assert.equal(result.name, manifest.name)
    assert.equal(result.version, '1.0.0')
    if (review) assert.equal(result.sha256, review)
    signed[result.name + '@' + result.version] = {
      kind: manifest.kind,
      signer: fingerprint,
      sha256: result.sha256,
    }
  }
  await save(join(cwd, 'publisher.json'), {
    sources: { [namespace]: { location: registry, publicKey: 'identity.pub' } },
    providers: {},
  })
  // Signed profile URLs are descriptive. All approved mirrors are local.
  await save(join(cwd, 'details.json'), {
    namespace,
    owner: 'Synthetic ' + namespace,
    license: 'MIT',
    source: 'https://example.invalid/' + namespace,
    location: 'https://example.invalid/registry/' + namespace,
    expires: new Date(Date.now() + 86400000).toISOString(),
  })
  const listing = run(
    cwd,
    'profile',
    'details.json',
    '--policy',
    'publisher.json',
    '--key',
    'identity.key',
    '--detailed',
  )
  assert.equal(listing.data.packages.length, manifests.length)
  await save(join(repo, 'listing.json'), listing)
  await unlink(join(cwd, 'identity.key'))
  const mirror = await workspace('mirror-' + namespace)
  git(repo, 'init', '--quiet')
  git(repo, 'add', '--', 'listing.json', 'registry')
  git(repo, 'checkout-index', '--all', '--prefix=' + mirror + sep)
  const files = await readdir(mirror, { recursive: true, withFileTypes: true })
  assert(files.every((f) => f.isDirectory() || (f.isFile() && f.name.endsWith('.json'))))
  publishers[namespace] = { fingerprint, location: join(mirror, 'registry') }
  indexes[namespace] = { file: join(mirror, 'listing.json') }
}

async function component(namespace, slug) {
  const cwd = await workspace(namespace)
  const manifest = await sample('catalog/' + slug)
  manifest.name = manifest.provider = namespace + '/' + slug
  const path = join(cwd, 'component.json')
  await save(path, manifest)
  await publish(cwd, namespace, [{ path }])
}

async function receive(cwd, roots, expected) {
  const destination = join(cwd, 'catalog')
  const anchors = { apiVersion: 'orgkit/intake-v1', publishers }
  await save(join(cwd, 'anchors.json'), anchors)
  await save(join(cwd, 'indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes })
  const args = [
    'intake',
    ...roots,
    destination,
    '--catalog-only',
    '--indexes',
    'indexes.json',
    '--anchors',
  ]
  const preview = run(cwd, ...args, 'anchors.json')
  assert.equal(preview.scope, 'authoring')
  assert.deepEqual([...preview.roots].sort(), [...roots].sort())
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.ready, true)
  assert.equal(preview.executed, false)
  assert.equal(preview.providerGrantsAdded, 0)
  assert.match(preview.review, hex)
  const head = port(revision)
  const queue = port('forge/queue@1.0.0')
  const notice = port('forge/channel@1.0.0')
  const interfaces = {
    [tickets]: { requires: { head }, provides: { queue } },
    [channel]: { requires: { queue }, provides: { channel: notice } },
    [desk]: { requires: { head }, provides: { queue, channel: notice } },
    [gitComponent]: { requires: {}, provides: { head } },
  }
  assert.deepEqual(
    preview.interfaces,
    preview.roots.map((ref) => ({ ref, kind: signed[ref].kind, ...interfaces[ref] })),
  )
  assert.deepEqual(
    Object.fromEntries(
      preview.releases.map(({ name, kind, signer, sha256 }) => [name, { kind, signer, sha256 }]),
    ),
    expected,
  )
  await absent(destination)
  if (roots.includes(desk)) {
    const withdrawn = structuredClone(anchors)
    withdrawn.publishers.forge.revoked = [signed[revision].sha256]
    await save(join(cwd, 'withdrawn.json'), withdrawn)
    const result = command(cwd, process.execPath, [cli, ...args, 'withdrawn.json'], [0, 2])
    const refusal = JSON.parse(result.stdout)
    assert.equal(refusal.ready, false)
    assert.equal(refusal.review, undefined)
    assert(refusal.issues.some((issue) => issue.code === 'release-revoked' && issue.ref === revision))
    deny(cwd, ...args, 'withdrawn.json', '--review', preview.review)
    await absent(destination)
  }
  const approved = run(cwd, ...args, 'anchors.json', '--review', preview.review)
  assert.equal(approved.review, preview.review)
  assert.deepEqual(approved.interfaces, preview.interfaces)
  const policy = join(destination, 'policy.json')
  assert.equal(approved.output, policy)
  const { providers, sources } = await read(policy)
  assert.deepEqual(providers, {})
  const snapshots = {}
  for (const source of Object.values(sources)) {
    for (const path of [source.location, source.publicKey])
      assert(resolve(destination, path).startsWith(destination + sep))
    Object.assign(snapshots, source.snapshot)
  }
  assert.deepEqual(
    snapshots,
    Object.fromEntries(Object.entries(expected).map(([ref, p]) => [ref, p.sha256])),
  )
  return policy
}

function port(ref) {
  const { signer, sha256 } = signed[ref]
  return { request: ref, ref, signer, sha256 }
}

function starter(cwd, policy, ref, input, output, action) {
  const folder = join(cwd, output)
  run(cwd, 'starter', 'adapter', 'draft/' + output, folder, '--from', ref, '--policy', policy)
  const review = run(cwd, 'review-adapter', folder, '--policy', policy)
  const { signer, sha256 } = signed[ref]
  assert.deepEqual(review.source, { ref, signer, sha256 })
  assert.deepEqual(review.requires, { [input]: port(input === 'head' ? revision : 'forge/queue@1.0.0') })
  assert.deepEqual(review.provides, { [output]: port('forge/' + output + '@1.0.0') })
  assert.deepEqual(Object.fromEntries(review.actions.map((a) => [a.action, a.effect])), {
    recent: 'read',
    [action]: 'write',
  })
  assert.equal(review.handlerChanged, false)
  assert.equal(review.executed, false)
  assert.equal(review.providerGrantsAdded, 0)
}

async function design(cwd, policy, draft, expected, part) {
  const input = join(cwd, 'draft.json')
  const path = join(cwd, 'pinned.json')
  await save(input, draft)
  const args = ['design', input, '--policy', policy, '--save', path]
  if (part) {
    deny(cwd, ...args)
    await absent(path)
  }
  const report = run(cwd, ...args, ...(part ? ['--part'] : []))
  const bytes = await readFile(path)
  assert.equal(hash(bytes), report.review)
  assert.equal(report.published, false)
  assert.deepEqual(JSON.parse(bytes), report.manifest)
  const pins = report.manifest.metadata['orgkit.dependencies'].selections
  assert.deepEqual(
    pins,
    Object.fromEntries(
      Object.entries(expected).map(([ref, { signer, sha256 }]) => [
        ref,
        { version: '1.0.0', signer, sha256 },
      ]),
    ),
  )
  if (part) {
    assert.deepEqual(report.parentPorts, { head: port(revision) })
    assert.deepEqual(report.resources.map((r) => r.id).sort(), ['team', 'tracker'])
  } else {
    assert.deepEqual(report.resources.map((r) => r.id).sort(), ['desk/team', 'desk/tracker', 'repo'])
    assert.deepEqual(report.workflows.map((w) => w.name).sort(), ['notify', 'review'])
    assert(report.workflows.every((w) => w.approval))
    assert.match(deny(cwd, 'plan', path, '--policy', policy), /Provider denied/)
  }
  assert.deepEqual((await read(policy)).providers, {})
  return { path, review: report.review }
}

async function trial() {
  const forge = await workspace('forge')
  await publish(
    forge,
    'forge',
    ['revision', 'queue', 'channel', 'git'].map((name) => ({
      path: join(runtime, 'examples/projects/catalog', name + '.json'),
    })),
  )
  await component('issues', 'tickets')
  await component('chat', 'channel-log')
  const author = await workspace('desk')
  const parts = { ...signed }
  delete parts[gitComponent]
  const catalog = await receive(author, [tickets, channel], parts)
  starter(author, catalog, tickets, 'head', 'queue', 'open')
  starter(author, catalog, channel, 'queue', 'channel', 'post')
  const child = await sample('blueprints/triage')
  child.name = 'desk/triage'
  child.nodes.tracker.use = tickets
  child.nodes.team.use = channel
  // The desk inspects the required revision but only the enclosing project
  // chooses its provider and pins that interface as a release dependency.
  delete parts[revision]
  const prepared = await design(author, catalog, child, parts, true)
  await publish(author, 'desk', [prepared])
  assert.equal(new Set(Object.values(publishers).map((p) => p.fingerprint)).size, 4)
  assert(!(await readdir(home, { recursive: true })).some((path) => path.endsWith('.key')))

  const operator = await workspace('operator')
  const policy = await receive(operator, [desk, gitComponent], signed)
  const parent = await sample('blueprints/engineering')
  parent.name = 'operator/engineering'
  parent.nodes.desk.use = desk
  const broken = structuredClone(parent)
  broken.nodes.desk.bindings.head = 'repo.queue'
  await save(join(operator, 'invalid.json'), broken)
  deny(operator, 'design', 'invalid.json', '--policy', policy, '--save', 'invalid-release.json')
  await absent(join(operator, 'invalid-release.json'))
  const project = await design(operator, policy, parent, signed, false)
  if (mode) {
    if (mode !== '--compare') await publish(operator, 'operator', [project])
    const { verifiedProject } = await import('./project-checks.mjs')
    const report = await verifiedProject({
      runtime,
      home,
      run,
      git,
      workspace,
      publish,
      read,
      save,
      hash,
      indexes,
      publishers,
      signed,
      policy,
      mode,
    })
    console.log(JSON.stringify(report))
    return
  }
  console.log(
    JSON.stringify({
      scope: 'authoring',
      roles: 'controlled synthetic contributors',
      independentAdoption: false,
      publishers: 4,
      adapterStartersReviewed: 2,
      parentPort: 'head',
      pinnedReleases: 7,
      resources: 3,
      approvalWorkflows: 2,
      wrongBindingBlocked: true,
      revokedDependencyBlocked: true,
      stalePublicationBlocked: true,
      providerGrantsAdded: 0,
      executed: false,
    }),
  )
}

try {
  await trial()
} finally {
  assert.equal(dirname(home), temporary)
  assert(basename(home).startsWith('orgkit-authoring-'))
  await rm(home, { recursive: true, force: true, maxRetries: 3 })
}
