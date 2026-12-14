// Controlled interoperability exercise. Only public commands and file formats.
// Each actor has a distinct source repository, key, credential set and storage.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const runFile = promisify(execFile)
const cli = fileURLToPath(new URL('../bin/orgkit.js', import.meta.url))
const templates = fileURLToPath(new URL('../examples/exchange/', import.meta.url))
const python = process.env.ORGKIT_EVIDENCE_PYTHON
if (python !== undefined) assert(isAbsolute(python), 'ORGKIT_EVIDENCE_PYTHON must be an absolute path')
const evidenceTool = fileURLToPath(new URL('../examples/interop/evidence.py', import.meta.url))
const base = await mkdtemp(resolve(tmpdir(), 'orgkit-exchange-'))
const text = (path) => readFile(path, 'utf8')
const read = async (path) => JSON.parse(await text(path))
const write = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const env = Object.fromEntries(
  ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'OPENSSL_BIN']
    .filter((k) => process.env[k])
    .map((k) => [k, process.env[k]]),
)
const openssl = 'C:/Program Files/Git/usr/bin/openssl.exe'
if (process.platform === 'win32' && !env.OPENSSL_BIN && existsSync(openssl)) env.OPENSSL_BIN = openssl
const options = (cwd, vars = {}) => ({ cwd, env: { ...env, ...vars }, windowsHide: true })
const run = async (cwd, file, args, vars) =>
  (
    await runFile(file, args, { ...options(cwd, vars), timeout: 90000, maxBuffer: 8 * 1024 * 1024 })
  ).stdout.trim()
const orgkit = async (a, ...args) =>
  JSON.parse(await run(a.home, process.execPath, [cli, ...args], a.env))
const git = (a, ...args) =>
  run(
    a.repo,
    'git',
    ['-c', 'user.name=Trial ' + a.name, '-c', 'user.email=' + a.name + '@example.org', ...args],
    { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' },
  )
const services = new Set()
const trace = []
const step = (id, description, data = {}) => {
  trace.push({ id, description, ...data })
  console.log(id, description)
}
async function stop(child) {
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit')
    child.kill()
    await done
  }
  services.delete(child)
}
async function listen(a, command, config, vars = {}) {
  const child = spawn(process.execPath, [cli, command, config], {
    ...options(a.home, vars),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  services.add(child)
  let buffer = ''
  const url = await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error('No listening port for ' + command)), 15000)
    const reject = () => {
      clearTimeout(timeout)
      fail(Error(command + ' failed for ' + a.name))
    }
    child.once('error', reject)
    child.once('exit', reject)
    child.stderr.resume()
    child.stdout.on('data', (bytes) => {
      buffer += bytes
      const port = /listening on port (\d+)(?:\s|$)/.exec(buffer)
      if (port) {
        clearTimeout(timeout)
        ok('http://127.0.0.1:' + port[1])
      }
    })
  })
  return { child, url }
}
async function commit(a, description) {
  await git(a, 'add', '--', '.')
  await git(a, 'commit', '-qm', description)
  a.commit = await git(a, 'rev-parse', 'HEAD')
  return a.commit
}
async function actor(name) {
  const home = resolve(base, name),
    repo = resolve(home, 'source')
  await mkdir(home, { mode: 0o700 })
  await cp(resolve(templates, name), repo, { recursive: true })
  const a = { name, home, repo, env: {}, file: (f) => resolve(home, f), source: (f) => resolve(repo, f) }
  await git(a, 'init', '--quiet', '--initial-branch=main')
  await commit(a, 'Start ' + name)
  await orgkit(a, 'keygen', 'identity')
  const key = createPublicKey(await readFile(a.file('identity.pub')))
  a.fingerprint = hash(key.export({ format: 'der', type: 'spki' }))
  return a
}
async function registry(a, restricted = false) {
  const source = { publicKey: 'identity.pub' }
  const vars = {}
  if (restricted) {
    a.readEnv = 'READ_' + a.name.toUpperCase()
    source.readTokenEnv = a.readEnv
    vars[a.readEnv] = a.env[a.readEnv] = randomBytes(32).toString('hex')
  } else source.public = true
  if (a.name !== 'vocab') {
    source.writeTokenEnv = 'PUBLISH'
    vars.PUBLISH = a.env.PUBLISH = randomBytes(32).toString('hex')
  }
  await write(a.file('registry.json'), {
    apiVersion: 'orgkit/registry-v1',
    storage: 'store',
    namespaces: { [a.name]: source },
  })
  await mkdir(a.file('store'))
  const service = await listen(a, 'registry', 'registry.json', vars)
  a.url = service.url + '/' + a.name
  a.service = service
  await write(a.file('publisher.json'), {
    sources: { [a.name]: { location: 'store/' + a.name, publicKey: 'identity.pub' } },
    providers: {},
  })
  await write(a.file('description.json'), {
    namespace: a.name,
    owner: 'Trial ' + a.name,
    license: 'MIT',
    source: 'https://example.org/' + a.name,
    location: a.url,
    expires: new Date(Date.now() + 7 * 86400000).toISOString(),
  })
}
async function publish(a, slug, extension) {
  const manifest = await read(a.source(slug + '.json'))
  const args = [a.url, '--key', 'identity.key', '--token-env', 'PUBLISH']
  await orgkit(a, 'publish', a.source(slug + '.json'), ...args)
  if (extension)
    await orgkit(
      a,
      'adapter',
      manifest.name + '-code',
      manifest.version,
      a.source(slug + '.' + extension),
      ...args,
    )
}
async function listing(a) {
  return orgkit(
    a,
    'profile',
    'description.json',
    '--policy',
    'publisher.json',
    '--key',
    'identity.key',
    '--detailed',
  )
}
async function market(a, documents) {
  if (a.index) await stop(a.index.child)
  await write(a.file('listings.json'), documents)
  await write(a.file('market.json'), {
    apiVersion: 'orgkit/market-v1',
    storage: 'listings.json',
    access: { public: true },
  })
  a.index = await listen(a, 'market', 'market.json')
}
async function discover(a, sources) {
  const indexes = Object.fromEntries(sources.map((s) => [s.name, { url: s.index.url + '/v1/profiles' }]))
  await write(a.file('indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes })
  const results = await orgkit(a, 'search', 'indexes.json')
  assert.deepEqual(results.errors, [])
  assert.equal(results.sources.length, sources.length)
  for (const entry of results.matches) assert.ok(!entry.conflictingKeys && !entry.conflictingDigests)
  a.matches = results.matches
  return results.matches
}
async function accept(a, p, selector, upgrade = false) {
  const offer = a.matches.find((m) => m.name === p.name + '/' + selector)
  assert.ok(offer)
  // Simulate a separate fingerprint and registry handoff. Neither comes from the index.
  assert.equal(offer.publisher.fingerprint, p.fingerprint)
  assert.equal(offer.publisher.location, p.url)
  const file = 'selected-' + offer.listing + '.json'
  await orgkit(a, 'search', 'indexes.json', '--listing', offer.listing, '--save', file)
  const next = 'policy-' + offer.listing + '.json'
  if (upgrade) {
    const args = ['update-snapshot', file, next, '--policy', a.policy]
    const proposed = await orgkit(a, ...args)
    assert.ok(proposed.additions.some((e) => e.version === '1.1.0'))
    await orgkit(a, ...args, '--review', proposed.review)
  } else {
    const auth = []
    if (p.readEnv) {
      a.env[p.readEnv] = p.env[p.readEnv]
      auth.push('--token-env', p.readEnv)
    }
    const result = await orgkit(
      a,
      'trust',
      file,
      p.fingerprint,
      next,
      '--snapshot',
      ...(a.policy ? ['--policy', a.policy] : []),
      ...auth,
    )
    assert.equal(result.providerGrantsAdded, 0)
  }
  a.policy = a.file(next)
}
async function approve(a, name, version = '1.0.0') {
  const dir = name.replace('/', '-') + '-' + version
  const args = [
    'install',
    name + '@' + version,
    name + '-code@' + version,
    dir,
    '--policy',
    a.policy,
    ...(version === '1.0.0' ? [] : ['--replace']),
  ]
  const staged = await orgkit(a, ...args)
  const expected = a.matches.find((m) => m.name === name + '-code' && m.version === version)
  assert.equal(staged.release, expected.sha256)
  assert.equal(staged.adapterSigner, expected.publisher.fingerprint)
  assert.deepEqual(staged.actions, [])
  assert.deepEqual(staged.secrets, [])
  assert.equal(staged.files.length, 1)
  // Grant only fixture bytes already reviewed in the source kit.
  const source = reviewed.get(name + '@' + version)
  assert.ok(source)
  assert.equal(staged.files[0][1], source)
  const { output } = await orgkit(a, ...args, '--review', staged.review)
  const policy = await read(output)
  const grant = policy.providers[name]
  if (name === 'chronicle/journal') {
    grant.readOnly = grant.actions = ['vocab/history#read']
    grant.retainOnPrune = [name]
  } else
    grant.secretFiles = { CHECKOUT: name === 'chronicle/head' ? 'comparison.path' : 'checkout.path' }
  a.policy = a.file(dir + '.json')
  await write(a.policy, policy)
}

const reviewed = new Map()
async function releaseCode(a, slug, extension) {
  const { name, version } = await read(a.source(slug + '.json'))
  reviewed.set(name + '@' + version, hash(await readFile(a.source(slug + '.' + extension))))
  await publish(a, slug, extension)
}
const root = (a) => a.source(a.name === 'workshop' ? 'tracking.json' : 'operations.json')
const lifecycle = (a, cmd, ...args) =>
  orgkit(a, cmd, root(a), ...args, '--state', 'deployment', '--policy', a.policy)
async function deploy(a, lock = 'pins.json', prune = false) {
  await lifecycle(a, 'lock', lock)
  const plan = await lifecycle(a, 'plan', '--locked', lock)
  const result = await lifecycle(
    a,
    'apply',
    '--locked',
    lock,
    '--review',
    plan.review,
    ...(prune ? ['--prune'] : []),
  )
  return result.outputs
}

async function update(a, slug, filename, patch) {
  const file = a.source(slug + '.json')
  const m = await read(file)
  m.version = '1.1.0'
  m.description = 'Compatible update. See migration.md for operational notes.'
  await write(file, m)
  const before = await text(a.source(filename))
  const after = patch(before)
  assert.notEqual(before, after)
  await writeFile(a.source(filename), after)
  await writeFile(
    a.source('migration.md'),
    slug === 'journal'
      ? 'Add a project index on first apply. The schema and existing observations remain readable by 1.0.\n'
      : 'The adapter now checks for an absolute checkout path. Verify the operator binding before upgrading.\n',
  )
  await commit(a, 'Publish compatible ' + slug + ' update')
  await releaseCode(a, slug, filename.split('.').at(-1))
  await market(a, [await listing(a)])
}
// Each organization independently accepted the signed catalogs before installation.
// Only those snapshots, public keys and read access go to its review directory.
async function catalogDesk(name, from) {
  const home = resolve(base, name)
  await mkdir(home, { mode: 0o700 })
  const desk = { home, file: (f) => resolve(home, f), policy: 'catalog.json', env: {} }
  const catalog = await read(from.catalog)
  assert.deepEqual(catalog.providers, {})
  assert.deepEqual(Object.keys(catalog.sources).sort(), ['chronicle', 'gitops', 'vocab'])
  for (const { publicKey, snapshot, tokenEnv } of Object.values(catalog.sources)) {
    assert.ok(snapshot)
    await cp(from.file(publicKey), desk.file(publicKey))
    if (tokenEnv) desk.env[tokenEnv] = from.env[tokenEnv]
  }
  await write(desk.file(desk.policy), catalog)
  return desk
}

async function readerEvidence(workshop, partner, publishers) {
  const reviewer = await catalogDesk('reviewer', workshop)
  const recipient = await catalogDesk('recipient', partner)
  await orgkit(reviewer, 'keygen', 'reviewer')
  const publicKey = 'reviewer.pub'
  const { fingerprint } = await orgkit(reviewer, 'fingerprint', publicKey)
  assert.ok(publishers.every((a) => a.fingerprint !== fingerprint))
  for (const a of [partner, recipient]) await cp(reviewer.file(publicKey), a.file(publicKey))
  for (const a of [partner, reviewer, recipient])
    await write(a.file('fixture.json'), { commit: partner.commit })

  async function attest(provider, runner) {
    const id = provider.replace('/', '-')
    const component = provider + '@1.0.0'
    const adapter = provider + '-code@1.0.0'
    const harness = id + '-harness.json'
    const bindings = id + '-releases.json'
    const report = id + '-statement.json'
    const proof = id + '-proof.json'
    const test = await read(root(workshop))
    test.name = 'partner/compatibility'
    test.nodes = { source: { use: component, inputs: { project: { $input: 'project' } } } }
    test.provides = { revision: 'vocab/revision@1.0.0' }
    test.exports = { revision: 'source.revision' }
    for (const a of [partner, reviewer, recipient]) {
      await write(a.file(harness), test)
      await write(a.file(bindings), { [provider]: adapter })
    }
    const args = [harness, 'revision', '--input', 'fixture.json', '--releases', bindings]
    const statement = await orgkit(
      partner,
      'exercise',
      ...args,
      '--policy',
      partner.policy,
      '--state',
      'behavior-' + provider.split('/')[0],
    )
    const { contract, suite, cases, adapters } = statement.predicate
    assert.equal(contract, test.provides.revision)
    assert.equal(cases.length, 2)
    assert.deepEqual(adapters, [{ provider, release: adapter, runner }])
    assert.deepEqual(
      statement.subject.map((s) => s.name),
      [component, adapter, contract].sort(),
    )
    assert.ok(!JSON.stringify(statement).includes(partner.commit))
    await write(reviewer.file(report), statement)
    const checked = await orgkit(
      reviewer,
      'review-statement',
      report,
      ...args,
      '--policy',
      reviewer.policy,
    )
    assert.equal(checked.scope, 'catalog')
    assert.equal(checked.executed, false)
    assert.equal(checked.executionPinsChecked, false)
    assert.equal(checked.signed, false)
    const { review } = checked
    assert.equal(review, hash(JSON.stringify(statement)))
    const envelope = await orgkit(
      reviewer,
      'endorse',
      report,
      '--key',
      'reviewer.key',
      '--review',
      review,
    )
    for (const a of [partner, recipient]) await write(a.file(proof), envelope)
    const verify = (a, expected = fingerprint) =>
      orgkit(
        a,
        'evidence',
        proof,
        ...args,
        '--policy',
        a.policy,
        '--public-key',
        publicKey,
        '--reviewer',
        expected,
        ...(a === recipient ? ['--catalog-only'] : []),
      )
    await assert.rejects(verify(recipient, publishers[0].fingerprint), /Reviewer fingerprint mismatch/)
    for (const a of [recipient, partner]) {
      const verified = await verify(a)
      assert.equal(verified.scope, a === recipient ? 'catalog' : 'installation')
      assert.equal(verified.verified, true)
      assert.equal(verified.executed, false)
      assert.equal(verified.executionPinsChecked, a === partner)
      assert.equal(verified.verifier, fingerprint)
      assert.equal(verified.review, review)
      assert.deepEqual(verified.subject, statement.subject)
      assert.deepEqual(verified.predicate, statement.predicate)
    }
    if (python) {
      await cp(reviewer.file(report), recipient.file(report))
      const output = await run(recipient.home, python, [
        '-B',
        '-E',
        '-s',
        evidenceTool,
        proof,
        report,
        review,
        publicKey,
        fingerprint,
      ])
      assert.deepEqual(JSON.parse(output), {
        scope: 'releases-v1',
        fingerprint,
        review,
        subjects: statement.subject.length,
        publishers: statement.predicate.publishers.length,
        adapters: 1,
        cases: cases.length,
      })
    }
    return { suite, verify, evidence: { component, adapter, review, cases: cases.length } }
  }
  try {
    const readers = [await attest('gitops/source', 'node'), await attest('chronicle/head', 'python')]
    assert.equal(readers[0].suite, readers[1].suite)
    return { fingerprint, readers }
  } finally {
    await unlink(reviewer.file('reviewer.key'))
  }
}

async function trial() {
  const [vocab, gitops, chronicle, workshop, partner] = await Promise.all(
    ['vocab', 'gitops', 'chronicle', 'workshop', 'partner'].map(actor),
  )
  const all = [vocab, gitops, chronicle, workshop, partner]
  assert.equal(new Set(all.map((a) => a.fingerprint)).size, 5)
  await Promise.all(all.map((a) => registry(a, a === chronicle)))
  assert.equal(new Set(all.map((a) => a.service.child.pid)).size, 5)
  await run(vocab.home, 'python', [
    'source/publish.py',
    'identity.key',
    'identity.pub',
    'store/vocab',
    vocab.url,
  ])
  await market(vocab, [await read(vocab.file('store/vocab/listing.json'))])
  step(1, 'Python and OpenSSL published a new standard from a separate repository')
  await Promise.all(
    [gitops, chronicle].map(async (a) => {
      await discover(a, [vocab])
      await accept(a, vocab, 'revision')
      const contracts = await orgkit(a, 'catalog', '--policy', a.policy)
      assert.equal(contracts.length, 2)
      assert.ok(contracts.every((r) => r.signer === vocab.fingerprint))
    }),
  )
  await releaseCode(gitops, 'source', 'mjs')
  await market(gitops, [await listing(gitops)])
  step(2, 'First implementation published after reading the standard from its registry')
  await releaseCode(chronicle, 'head', 'py')
  await releaseCode(chronicle, 'journal', 'py')
  await market(chronicle, [await listing(chronicle)])
  assert.equal((await fetch(chronicle.url + '/index.json')).status, 401)
  step(3, 'Second implementation and SQLite consumer published to a private registry')
  async function onboard(a, extra = []) {
    const hits = await discover(a, [vocab, gitops, chronicle, ...extra])
    assert.equal(hits.filter((m) => m.offers.includes('vocab/revision@1.0.0')).length, 2)
    await accept(a, vocab, 'revision')
    await accept(a, gitops, 'source')
    await accept(a, chronicle, 'journal')
    a.catalog = a.policy
    if (extra.length) await accept(a, workshop, 'tracking')
    await writeFile(a.file('checkout.path'), a.repo)
    if (extra.length) await writeFile(a.file('comparison.path'), a.repo)
    await assert.rejects(lifecycle(a, 'plan'), /Provider denied/)
    await approve(a, 'gitops/source')
    await approve(a, 'chronicle/journal')
    if (extra.length) await approve(a, 'chronicle/head')
  }
  await onboard(workshop)
  step(
    4,
    'Organization one discovered separate indexes, verified fingerprints and reviewed the adapters',
  )
  const first = await deploy(workshop)
  assert.deepEqual(first.history, { project: 'platform', commit: workshop.commit, count: 1 })
  step(5, 'First operator recorded the actual Git HEAD in SQLite')
  await publish(workshop, 'tracking')
  await market(workshop, [await listing(workshop)])
  step(6, 'The operator signed and published the working blueprint without deployment data')
  await onboard(partner, [workshop])
  // Both readers run the same vectors from the independently published contract.
  const { fingerprint, readers } = await readerEvidence(workshop, partner, all)
  await write(workshop.file('fixture.json'), { commit: workshop.commit })
  const suite = await orgkit(
    workshop,
    'exercise',
    root(workshop),
    'history',
    '--input',
    'fixture.json',
    '--policy',
    workshop.policy,
    '--state',
    'behavior-journal',
  )
  assert.equal(suite.predicate.cases[0].reads, 1)
  const result = await deploy(partner)
  assert.deepEqual(result.head, { project: 'advisory', commit: partner.commit })
  assert.deepEqual(result.log, { ...result.head, count: 1 })
  assert.notEqual(result.log.commit, first.history.commit)
  await write(partner.file('input.json'), {})
  const latest = () =>
    orgkit(
      partner,
      'invoke',
      'tracking/audit',
      'history',
      'read',
      'input.json',
      '--policy',
      partner.policy,
      '--state',
      'deployment',
    )
  assert.deepEqual(await latest(), result.log)
  step(
    7,
    'Second operator nested the published blueprint and compared both readers on its own Git repository',
  )
  const old = partner.policy
  await Promise.all([
    update(
      gitops,
      'source',
      'source.mjs',
      (s) =>
        "import {isAbsolute} from 'node:path'\n" +
        s.replace(/if\s*\(!repo\)/, 'if (!repo || !isAbsolute(repo))'),
    ),
    update(chronicle, 'journal', 'journal.py', (s) =>
      s.replace(
        '            db.execute("INSERT OR IGNORE',
        '            db.execute("CREATE INDEX IF NOT EXISTS by_project ON seen(project)")\n            db.execute("INSERT OR IGNORE',
      ),
    ),
  ])
  const available = await discover(partner, [vocab, gitops, chronicle, workshop])
  assert.equal(available.filter((r) => r.version === '1.1.0' && r.kind === 'Component').length, 2)
  assert.ok((await lifecycle(partner, 'plan')).steps.every((s) => s.version === '1.0.0'))
  step(
    8,
    'Two publishers independently released compatible minor versions. Existing pins remained unchanged',
  )
  await accept(partner, gitops, 'source', true)
  await accept(partner, chronicle, 'journal', true)
  await assert.rejects(lifecycle(partner, 'plan'), /Component release denied/)
  const pinned = await lifecycle(partner, 'apply', '--locked', 'pins.json')
  assert.deepEqual(pinned.outputs, result)
  await approve(partner, 'gitops/source', '1.1.0')
  await approve(partner, 'chronicle/journal', '1.1.0')
  await assert.rejects(
    readers[0].verify(partner),
    /Installed adapter does not match the reviewed release/,
  )
  assert.equal((await readers[1].verify(partner)).verified, true)
  await writeFile(partner.source('decision.md'), 'Review accepted\n')
  await commit(partner, 'Make a second observation')
  const upgraded = await deploy(partner, 'updated.json')
  assert.deepEqual(upgraded.log, { project: 'advisory', commit: partner.commit, count: 2 })
  assert.deepEqual(upgraded.log, { ...upgraded.head, count: 2 })
  assert.equal(
    (await read(partner.file('updated.json'))).selections['chronicle/journal@^1.0.0'].version,
    '1.1.0',
  )
  assert.equal(
    (await read(partner.file('pins.json'))).selections['chronicle/journal@^1.0.0'].version,
    '1.0.0',
  )
  assert.ok(existsSync(old))
  assert.deepEqual((await lifecycle(workshop, 'apply', '--locked', 'pins.json')).outputs, first)
  step(
    9,
    'The second organization upgraded both providers, kept prior observations and left the first deployment pinned',
  )
  const bad = { ...(await read(root(partner))) }
  const incompatible = await read(root(workshop))
  incompatible.nodes.audit.bindings.source = 'bad.history'
  incompatible.nodes.bad = { use: 'workshop/tracking@1.0.0' }
  await write(partner.file('recursive.json'), incompatible)
  await assert.rejects(
    orgkit(partner, 'plan', 'recursive.json', '--policy', partner.policy),
    /Recursive package cycle/,
  )
  incompatible.name = 'partner/incompatible'
  await write(partner.file('incompatible.json'), incompatible)
  await assert.rejects(
    orgkit(partner, 'plan', 'incompatible.json', '--policy', partner.policy),
    /requires vocab\/revision/,
  )
  bad.nodes.untrusted = { use: 'unknown/fake@1.0.0' }
  await write(partner.file('untrusted.json'), bad)
  await assert.rejects(
    orgkit(partner, 'plan', 'untrusted.json', '--policy', partner.policy),
    /No compatible release/,
  )
  await assert.rejects(
    orgkit(
      partner,
      'publish',
      root(workshop),
      gitops.url,
      '--key',
      'identity.key',
      '--token-env',
      'PUBLISH',
    ),
    /Publish denied/,
  )
  await assert.rejects(
    orgkit(
      workshop,
      'publish',
      root(workshop),
      workshop.url,
      '--key',
      'identity.key',
      '--token-env',
      'PUBLISH',
    ),
    /immutable/,
  )
  const invalid = await read(root(partner))
  delete invalid.exports.head
  await write(partner.file('invalid.json'), invalid)
  await assert.rejects(orgkit(partner, 'check', 'invalid.json'), /exports must match/)
  step(
    10,
    'Incompatible bindings, unknown packages, unauthorized and duplicate writes and malformed exports rejected',
  )
  // Failure, replay and replacement on retained, externally observable data.
  await writeFile(partner.file('comparison.path'), partner.file('missing'))
  await assert.rejects(
    lifecycle(partner, 'apply', '--locked', 'updated.json'),
    /comparison apply: Repository unavailable/,
  )
  await writeFile(partner.file('comparison.path'), partner.repo)
  await writeFile(partner.file('checkout.path'), partner.file('missing'))
  await assert.rejects(
    lifecycle(partner, 'apply', '--locked', 'updated.json'),
    /tracking\/source apply: Cannot read repository HEAD/,
  )
  await writeFile(partner.file('checkout.path'), partner.repo)
  assert.deepEqual((await lifecycle(partner, 'apply', '--locked', 'updated.json')).outputs, upgraded)
  const replacement = await read(root(workshop))
  await write(workshop.file('original.json'), replacement)
  replacement.version = '1.1.0'
  replacement.nodes.source.use = 'chronicle/head@^1.0.0'
  await write(root(workshop), replacement)
  await commit(workshop, 'Offer an alternative reader')
  await publish(workshop, 'tracking')
  await market(workshop, [await listing(workshop)])
  await discover(partner, [workshop])
  await accept(partner, workshop, 'tracking', true)
  await assert.rejects(lifecycle(partner, 'apply'), /Removals require/)
  const replay = await deploy(partner, 'replacement.json', true)
  assert.deepEqual(replay, upgraded)
  assert.deepEqual(await latest(), upgraded.log)
  // Stop every registry and prove locked execution using the local signed cache.
  await Promise.all(all.map((a) => stop(a.service.child)))
  await assert.rejects(lifecycle(partner, 'plan'), /fetch failed|ECONNREFUSED/)
  assert.deepEqual((await lifecycle(partner, 'apply', '--locked', 'replacement.json')).outputs, replay)
  await assert.rejects(lifecycle(workshop, 'apply', '--locked', 'pins.json'), /Root or inputs differ/)
  const legacy = await orgkit(
    workshop,
    'apply',
    'original.json',
    '--locked',
    'pins.json',
    '--policy',
    workshop.policy,
    '--state',
    'deployment',
  )
  assert.equal(legacy.outputs.history.commit, workshop.commit)
  assert.equal(legacy.outputs.history.count, 2)
  for (const a of all) {
    assert.equal(await git(a, 'status', '--porcelain'), '')
    assert.ok(!(await git(a, 'ls-files')).includes('identity.key'))
  }
  step(
    11,
    'After failure recovery, a compatible reader swap and a registry outage the journal still reported exactly two observations',
  )
  return {
    scope: 'controlled, single operator, loopback',
    externalAdoption: false,
    testedSuites: { reader: readers[0].suite, journal: suite.predicate.suite },
    behaviorEvidence: {
      reviewer: fingerprint,
      readers: readers.map((r) => r.evidence),
      catalogVerified: true,
      installationVerified: true,
      wrongReviewerBlocked: true,
      oldAdapterBlocked: true,
      pythonVerified: Boolean(python),
    },
    trace,
    actors: all.map((a) => ({ name: a.name, revision: a.commit, fingerprint: a.fingerprint })),
    partner: {
      head: partner.commit,
      observations: replay.log.count,
      locks: await Promise.all(
        ['pins', 'updated', 'replacement'].map(async (name) =>
          hash(await readFile(partner.file(name + '.json'))),
        ),
      ),
    },
  }
}
try {
  const result = await trial()
  await write(resolve(base, 'report.json'), result)
  if (process.argv[2])
    await writeFile(resolve(process.argv[2]), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  console.log('Controlled exchange passed. Local evidence and disposable credentials in', base)
} finally {
  await Promise.all([...services].map(stop))
}
