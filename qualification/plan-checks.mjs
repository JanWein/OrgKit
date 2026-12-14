// SPDX-License-Identifier: MIT
// Controlled CLI trial. Only the test host executes the two known example
// readers, against synthetic answers on loopback. Both reviewer keys are disposable.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

assert(process.argv.length <= 3, 'Usage: node qualification/plan-checks.mjs [runtime]')
const runtime = resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url)))
const temp = resolve(tmpdir())
const home = await mkdtemp(join(temp, 'orgkit-checks-'))
const file = (name) => resolve(home, name)
const read = async (name) => JSON.parse(await readFile(file(name), 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const save = (name, data) => writeFile(file(name), JSON.stringify(data), { flag: 'wx', mode: 0o600 })
const exec = promisify(execFile)
async function cli(args, expected = 0) {
  const result = await exec(process.execPath, [join(runtime, 'bin/orgkit.js'), ...args], {
    cwd: home,
    windowsHide: true,
    timeout: 90000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: home,
      TEMP: home,
      TMP: home,
      TMPDIR: home,
      ORGKIT_REVOCATIONS: process.env.ORGKIT_REVOCATIONS && resolve(process.env.ORGKIT_REVOCATIONS),
    },
  }).catch((error) => {
    if (error.killed || error.signal || typeof error.code !== 'number') throw error
    return error
  })
  const refused = expected instanceof RegExp
  assert.equal(result.code ?? 0, refused ? 1 : expected, args[0] + ' ' + result.stderr)
  if (refused) {
    assert.equal(result.stdout, '')
    return assert.match(result.stderr, expected)
  }
  return JSON.parse(result.stdout)
}

const names = ['gitea', 'nextcloud']
const paths = { gitea: '/api/v1/version', nextcloud: '/status.php' }
const versions = { gitea: 'gitea-test-1', nextcloud: 'nextcloud-test-2' }
const provider = (key) => 'readers/' + key
const adapter = (key) => provider(key) + '-code@1.0.0'
const contract = 'inventory/version@1.0.0'
const harnessRef = 'operations/tools@1.0.0'
const testDirectory = 'prepared'
const harness = testDirectory + '/harness.json'
const testReleases = testDirectory + '/bindings.json'
const root = 'catalog/draft.json'
const policy = 'catalog/policy.json'
const releases = 'catalog/bindings.json'
const catalog = ['--policy', policy, '--releases', releases]
const plan = ['plan-checks', root, ...catalog]
const combinedFile = 'combined.json'
const inbox = (key) => 'received-' + key + '/checks.json'
const install = (directory) =>
  directory === 'test-host'
    ? ['install-blueprint', harness, directory, '--policy', policy, '--releases', testReleases]
    : ['install-blueprint', root, directory, ...catalog]

// Wait for both subprocesses before cleaning up, even on a failed assertion.
async function both(task) {
  const results = await Promise.allSettled(names.map(task))
  for (const result of results) if (result.status === 'rejected') throw result.reason
  return results.map((r) => r.value)
}

async function intake() {
  const sample = join(runtime, 'examples/public-catalog')
  const { fingerprints, expires } = await read(join(sample, 'fingerprints.json'))
  const indexes = {}
  const publishers = {}
  for (const ns of ['inventory', 'operations', 'readers']) {
    const location = join(sample, 'sample', ns)
    indexes[ns] = { file: join(location, 'listing.json') }
    publishers[ns] = { location, fingerprint: fingerprints[ns], expires }
  }
  const adapters = Object.fromEntries(names.map((key) => [provider(key), adapter(key)]))
  await save('indexes.json', { apiVersion: 'orgkit/indexes-v1', indexes })
  await save('pins.json', { apiVersion: 'orgkit/intake-v1', publishers, adapters })
  const args = [
    'intake',
    harnessRef,
    'catalog',
    '--indexes',
    'indexes.json',
    '--anchors',
    'pins.json',
    '--as',
    'consumer/tools@1.0.0',
  ]
  const preview = await cli(args)
  assert.equal(preview.ready, true)
  assert.equal(preview.releases.length, 6)
  assert.equal(preview.resources.length, 2)
  assert.equal(preview.providerGrantsAdded, 0)
  await cli([...args, '--review', preview.review])
  assert.deepEqual((await read(policy)).providers, {})
}

// Choose a signed child from the recipient's pinned catalog. Exercise the
// generated wrapper separately, retaining the original deployment draft.
async function prepareHarness() {
  const command = ['find-harnesses', root]
  const list = await cli([...command, ...catalog])
  assert.equal(list.scope, 'test-harnesses')
  assert.equal(list.expected, 2)
  assert.equal(list.executed, false)
  assert.equal(list.verified, false)
  assert.equal(list.offset, 0)
  assert.equal(list.nextOffset, null)
  assert.deepEqual(
    list.candidates.map((c) => c.ref),
    [harnessRef],
  )
  const [candidate] = list.candidates
  const pin = (await read(root)).metadata['orgkit.dependencies'].selections[harnessRef]
  assert.equal(candidate.sha256, pin.sha256)
  assert.equal(candidate.signer, pin.signer)
  assert.equal(typeof candidate.pinned, 'boolean')
  assert.equal(candidate.resources, 2)
  assert.deepEqual(candidate.providers, names.map(provider))
  assert.equal(candidate.tests.length, 2)
  for (const key of names) {
    const test = candidate.tests.find((t) => t.export === key)
    assert.equal(test.component, provider(key) + '@1.0.0')
    assert.equal(test.port, 'data')
    assert.equal(test.contract, contract)
    assert.equal(test.caseCount, 1)
    assert.deepEqual(test.fixtures, ['reported'])
    assert.deepEqual(test.readActions, [])
  }
  const args = [...command, candidate.ref, ...catalog]
  const preview = await cli(args)
  assert.equal(preview.scope, 'test-harness')
  assert.equal(preview.blueprint, list.blueprint)
  assert.equal(preview.expected, 2)
  assert.equal(preview.executed, false)
  assert.equal(preview.verified, false)
  assert.deepEqual(preview.candidate, candidate)
  assert.deepEqual(preview.bindings, await read(releases))
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  assert.match(preview.harness, /^[a-f0-9]{64}$/)
  assert(!existsSync(file(testDirectory)))
  const { output, ...approved } = await cli([
    ...args,
    '--save',
    testDirectory,
    '--review',
    preview.review,
  ])
  assert.deepEqual(approved, preview)
  assert.equal(output, file(testDirectory))
  assert.deepEqual(await read(testReleases), preview.bindings)
  assert.equal(sha(await readFile(file(harness))), preview.harness)
  const wrapper = await read(harness)
  assert.deepEqual(wrapper.metadata['orgkit.dependencies'].selections[harnessRef], pin)
  assert.deepEqual(
    Object.values(wrapper.nodes).map((n) => n.use),
    [harnessRef],
  )
  const template = await read(testDirectory + '/checks-template.json')
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.deepEqual(template.checks.map((c) => c.port).sort(), names)
  for (const item of template.checks) {
    assert.equal(item.harness, 'harness.json')
    assert.equal(item.releases, 'bindings.json')
  }
  return { candidate, template, blueprint: sha(JSON.stringify(wrapper)) }
}

async function coverage(checks, source) {
  const args = [...plan]
  if (source) args.push('--checks', source, '--require-complete')
  const report = await cli(args, checks.length === 1 ? 2 : 0)
  assert.equal(report.scope, 'evidence-checklist')
  assert.equal(report.executed, false)
  assert.equal(report.resources, 2)
  assert.equal(report.expected, 2)
  assert.equal(report.matched, checks.length)
  assert.equal(report.complete, checks.length === 2)
  assert.deepEqual(report.untestable, [])
  assert.equal(report.outputs.length, 2)
  for (const key of names) {
    const row = report.outputs.find((r) => r.provider === provider(key))
    const claim = checks.find((c) => c.port === key)
    assert.equal(row.component, provider(key) + '@1.0.0')
    assert.equal(row.adapter, adapter(key))
    assert.equal(row.contract, contract)
    assert.equal(row.port, 'data')
    assert.deepEqual(row.exports, [key])
    assert.equal(row.caseCount, 1)
    assert.deepEqual(row.fixtures, ['reported'])
    assert.equal(row.status, claim ? 'verified' : 'pending')
    assert.equal(row.review, claim?.review)
    assert.equal(row.reviewer, claim?.reviewer)
  }
  assert(!existsSync(file('recipient')))
  return report.matched
}

async function generate(key) {
  const src = join(runtime, 'examples/openapi', key)
  const result = await cli([
    'openapi',
    src + '.json',
    src + '-mapping.json',
    'fresh-' + key,
    '--policy',
    policy,
  ])
  assert.equal(result.path, paths[key])
  assert.deepEqual(result.credentials, [])
}

async function stage(directory, checks) {
  const mode = checks ? ['--checks', combinedFile] : ['--without-evidence']
  const args = [...install(directory), ...mode]
  const preview = await cli(args)
  assert.equal(preview.executed, false)
  assert.equal(preview.withoutEvidence, !checks)
  assert.equal(preview.providers.length, 2)
  if (checks) assert.equal(preview.checks.length, 2)
  for (const key of names) {
    const item = preview.providers.find((p) => p.provider === provider(key))
    assert.equal(item.adapter, adapter(key))
    assert(item.directory.startsWith(file(directory) + sep))
    assert.equal(item.entry, 'entry.mjs')
    // Both readers use the same entry point. Their operation files distinguish them.
    assert.deepEqual(
      item.files.map(([name]) => name),
      ['entry.mjs', 'operation.json'],
    )
    for (const [name] of item.files) {
      const fresh = await readFile(join(home, 'fresh-' + key, 'build', name))
      assert.deepEqual(await readFile(join(item.directory, name)), fresh)
    }
    if (checks) {
      const proof = checks.find((c) => c.port === key)
      const claim = preview.checks.find((c) => c.review === proof.review)
      assert.equal(claim.reviewer, proof.reviewer)
      assert.equal(claim.component, provider(key) + '@1.0.0')
      assert.equal(claim.port, 'data')
      assert.equal(claim.contract, contract)
    }
  }
  const confirmed = await cli([...args, '--review', preview.review])
  assert.equal(confirmed.executed, false)
  assert.equal(confirmed.review, preview.review)
  const installed = await read(confirmed.output)
  assert.deepEqual(Object.keys(installed.providers).sort(), names.map(provider))
  for (const item of preview.providers) {
    const grant = installed.providers[item.provider]
    assert.equal(resolve(dirname(confirmed.output), grant.file), join(item.directory, item.entry))
    assert.deepEqual(grant.actions, [])
    for (const field of ['destination', 'connections', 'secrets', 'secretFiles'])
      assert.equal(grant[field], undefined)
  }
  return installed
}

async function observe(operator, { candidate, template, blueprint }) {
  const counts = { gitea: 0, nextcloud: 0 }
  const server = createServer((req, res) => {
    const key = names.find((n) => req.url === paths[n])
    if (!key || req.method !== 'GET') return res.writeHead(404).end()
    counts[key]++
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ [key === 'gitea' ? 'version' : 'versionstring']: versions[key] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const key of names)
      operator.providers[provider(key)].destination =
        'http://127.0.0.1:' + server.address().port + paths[key]
    await save('catalog/test.json', operator)
    const checks = await both(async (key) => {
      const item = template.checks.find((c) => c.port === key)
      for (const field of ['fixtures', 'evidence', 'publicKey', 'reviewer', 'review'])
        assert.equal(item[field], '')
      const fixtures = key + '-fixtures.json'
      await save(fixtures, { reported: versions[key] })
      const request = [harness, key, '--input', fixtures, '--releases', testReleases]
      const report = await cli([
        'exercise',
        ...request,
        '--policy',
        'catalog/test.json',
        '--state',
        'state-' + key,
      ])
      const child = report.subject.find((s) => s.name === candidate.ref)
      assert.equal(child.digest.sha256, candidate.sha256)
      const publisher = report.predicate.publishers.find((p) => p.name === candidate.ref)
      assert.equal(publisher.signer, candidate.signer)
      assert.equal(report.predicate.blueprint, blueprint)
      assert.equal(report.predicate.fixtures, sha(JSON.stringify({ reported: versions[key] })))
      assert.equal(report.predicate.contract, contract)
      assert.equal(report.predicate.port, key)
      assert.deepEqual(
        report.predicate.cases.map((c) => c.id),
        ['reported-version'],
      )
      const statement = key + '-statement.json'
      await save(statement, report)
      const { review } = await cli(['review-statement', statement, ...request, '--policy', policy])
      const { publicKey, privateKey } = await cli(['keygen', key + '-reviewer'])
      const { fingerprint: reviewer } = await cli(['fingerprint', publicKey])
      const evidence = key + '-proof.json'
      await save(evidence, await cli(['endorse', statement, '--key', privateKey, '--review', review]))
      const verified = await cli([
        'evidence',
        evidence,
        ...request,
        '--policy',
        policy,
        '--public-key',
        publicKey,
        '--reviewer',
        reviewer,
        '--catalog-only',
      ])
      assert.equal(verified.scope, 'catalog')
      assert.equal(verified.verified, true)
      assert.equal(verified.executed, false)
      assert.equal(verified.review, review)
      // Completed checks live one directory above the generated template.
      return {
        ...item,
        harness,
        releases: testReleases,
        fixtures,
        evidence,
        publicKey,
        reviewer,
        review,
      }
    })
    assert(names.every((key) => counts[key] > 0))
    assert.notEqual(checks[0].reviewer, checks[1].reviewer)
    return checks
  } finally {
    server.close()
    await once(server, 'close')
  }
}

// Each handoff uses the same local filenames and carries only public test
// material. Keep the independently established reviewer pin and report digest.
async function receive(checks) {
  const expected = []
  for (const claim of checks) {
    const source = inbox(claim.port)
    const directory = dirname(file(source))
    await mkdir(directory, { mode: 0o700 })
    const local = {
      ...claim,
      harness: 'harness.json',
      releases: 'bindings.json',
      fixtures: 'fixtures.json',
      evidence: 'proof.json',
      publicKey: 'reviewer.pub',
    }
    const absolute = { ...local }
    for (const field of ['harness', 'releases', 'fixtures', 'evidence', 'publicKey']) {
      absolute[field] = join(directory, local[field])
      await copyFile(file(claim[field]), absolute[field])
    }
    await save(source, { apiVersion: 'orgkit/install-checks-v1', checks: [local] })
    expected.push(absolute)
  }
  return expected
}

async function combine(checks) {
  const args = (...sources) => ['combine-checks', root, ...sources, ...catalog, '--require-complete']
  const approve = (review) => ['--save', combinedFile, '--review', review]
  // Reverse catalog order so that sorting by component cannot pass unnoticed.
  const [first, second] = names.toReversed().map(inbox)
  const partial = await cli(args(first), 2)
  assert.equal(partial.matched, 1)
  assert.equal(partial.sources, 1)
  assert.equal(partial.complete, false)
  assert.equal(partial.executed, false)
  await cli([...args(first), ...approve(partial.review)], 2)
  assert(!existsSync(file(combinedFile)))

  const preview = await cli(args(first, second))
  assert.equal(preview.scope, 'combine-checks')
  assert.equal(preview.sources, 2)
  assert.equal(preview.matched, 2)
  assert.equal(preview.complete, true)
  assert.equal(preview.executed, false)
  assert.equal(preview.output, undefined)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  for (const claim of checks) {
    const row = preview.outputs.find((output) => output.provider === provider(claim.port))
    assert.equal(row.status, 'verified')
    assert.equal(row.reviewer, claim.reviewer)
    assert.equal(row.review, claim.review)
  }

  // A byte-identical proof at another path must not inherit the approval.
  const alternate = join(dirname(first), 'alternate.json')
  const replacement = await read(first)
  const item = replacement.checks[0]
  await copyFile(file(join(dirname(first), item.evidence)), file(join(dirname(first), 'copy.json')))
  item.evidence = 'copy.json'
  await save(alternate, replacement)
  await cli(args(first, alternate), /duplicate/i)
  await cli([...args(alternate, second), ...approve(preview.review)], /review/i)
  assert(!existsSync(file(combinedFile)))

  const { output, ...approved } = await cli([...args(first, second), ...approve(preview.review)])
  assert.equal(output, file(combinedFile))
  assert.deepEqual(approved, preview)
  const merged = await read(output)
  assert.deepEqual(merged, { apiVersion: 'orgkit/install-checks-v1', checks: checks.toReversed() })
  return merged.checks
}

async function refusals(checks) {
  await save('swapped.json', {
    apiVersion: 'orgkit/install-checks-v1',
    checks: checks.map((item, index) => ({ ...item, fixtures: checks[1 - index].fixtures })),
  })
  await cli([...plan, '--checks', 'swapped.json', '--require-complete'], /Evidence differs/i)
  const proof = await read(checks[0].evidence)
  const bytes = Buffer.from(proof.signature, 'base64url')
  bytes[0] ^= 1
  await save('altered.json', { ...proof, signature: bytes.toString('base64url') })
  await save('invalid.json', {
    apiVersion: 'orgkit/install-checks-v1',
    checks: [{ ...checks[0], evidence: 'altered.json' }, checks[1]],
  })
  await cli(
    [...plan, '--checks', 'invalid.json', '--require-complete'],
    /signature verification failed/i,
  )
  await cli([...install('recipient'), '--checks', inbox(names[0])], /missing behavior checks/i)
  assert(!existsSync(file('recipient')))
}

try {
  await intake()
  const original = await readFile(file(policy))
  const matched = [await coverage([])]
  const template = await cli([...plan, '--template'])
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.deepEqual(template.checks.map((c) => c.port).sort(), names)
  for (const item of template.checks)
    for (const field of ['harness', 'fixtures', 'evidence', 'publicKey', 'reviewer', 'review'])
      assert.equal(item[field], '')
  const prepared = await prepareHarness()
  await both(generate)
  const received = await receive(await observe(await stage('test-host'), prepared))
  matched.push(await coverage(received.slice(0, 1), inbox(names[0])))
  const combined = await combine(received)
  matched.push(await coverage(combined, combinedFile))
  await refusals(combined)
  await stage('recipient', combined)
  assert.deepEqual(await readFile(file(policy)), original)
  console.log(
    JSON.stringify({
      passed: true,
      controlled: true,
      responses: 'loopback',
      harness: prepared.candidate.ref,
      exports: names,
      expected: 2,
      matched,
      combined: true,
      swappedFixturesRefused: true,
      changedProofRefused: true,
      incompleteInstallRefused: true,
      recipientExecuted: false,
    }),
  )
} finally {
  assert.equal(dirname(home), temp)
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
