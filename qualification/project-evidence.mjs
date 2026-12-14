// SPDX-License-Identifier: MIT
// Controlled Git, ticket and chat trial. Only the test host runs adapters.
// The reviewer signs statements against a separate catalog. The recipient
// accepts public evidence before the operator considers any provider grants.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { lstat, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const root = 'catalog/draft.json'
const catalog = 'catalog/policy.json'
const deployment = ['--policy', catalog, '--releases', 'catalog/bindings.json']
const ports = {
  head: {
    provider: 'forge/git',
    adapter: 'localgit/reader@1.0.0',
    capability: 'revision',
    read: 'current',
  },
  queue: {
    provider: 'issues/tickets',
    adapter: 'localqueue/issues@1.0.0',
    capability: 'queue',
    read: 'recent',
  },
  channel: {
    provider: 'chat/channel-log',
    adapter: 'localchat/messages@1.0.0',
    capability: 'channel',
    read: 'recent',
  },
}
const bindings = Object.fromEntries(
  Object.values(ports).map(({ provider, adapter }) => [provider, adapter]),
)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = (data) => sha(JSON.stringify(data))
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const save = (path, data) =>
  writeFile(path, typeof data === 'string' ? data : JSON.stringify(data), { flag: 'wx', mode: 0o600 })

function actor(runtime, cwd) {
  const file = (name) => join(cwd, name)
  function cli(args, refusal) {
    const result = spawnSync(process.execPath, [join(runtime, 'bin/orgkit.js'), ...args], {
      cwd,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 180000,
      maxBuffer: 8 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: cwd,
        TEMP: cwd,
        TMP: cwd,
        TMPDIR: cwd,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
    })
    if (result.error) throw result.error
    const operation = args[0] === 'exercise' ? 'exercise ' + args[2] : args[0]
    assert.equal(result.status, refusal ? 1 : 0, operation + ' ' + result.stderr)
    if (refusal) {
      assert.equal(result.stdout, '')
      return assert.match(result.stderr, refusal)
    }
    return JSON.parse(result.stdout)
  }
  return { file, cli }
}

// Each role reviews its own policy and exact candidate. Compare the saved
// bytes, not review digests which can depend on local policy paths.
async function prepare({ file, cli }, harness, commit) {
  const policy = await read(file(catalog))
  assert.deepEqual(policy.providers, {})
  assert.deepEqual(await read(file('catalog/bindings.json')), bindings)
  const select = ['find-harnesses', root, harness, ...deployment]
  const preview = cli(select)
  const { candidate } = preview
  assert.equal(candidate.ref, harness)
  assert(candidate.pinned && !preview.executed && !preview.verified)
  assert.equal(candidate.tests.length, 3)
  assert.deepEqual(preview.bindings, bindings)
  for (const [port, { provider, capability, read }] of Object.entries(ports)) {
    const contract = 'forge/' + capability + '@1.0.0'
    assert.deepEqual(policy.behaviorSuites[contract], {
      harness,
      port,
      sha256: candidate.sha256,
      signer: candidate.signer,
    })
    const test = candidate.tests.find((t) => t.port === port)
    assert.equal(test.component, provider + '@1.0.0')
    assert.equal(test.export, port)
    assert.equal(test.contract, contract)
    assert.deepEqual(test.fixtures, port === 'head' ? ['commit'] : [])
    assert.deepEqual(test.readActions, [read])
    assert.equal(test.caseCount, 2)
  }
  const saved = cli([...select, '--save', 'tests', '--review', preview.review])
  assert.deepEqual(saved, { ...preview, output: file('tests') })
  const wrapper = await readFile(file('tests/harness.json'))
  assert.equal(sha(wrapper), preview.harness)
  const pins = JSON.parse(wrapper).metadata['orgkit.dependencies'].selections
  assert.deepEqual(pins[harness], {
    version: '1.0.0',
    signer: candidate.signer,
    sha256: candidate.sha256,
  })
  assert.deepEqual(await read(file('tests/bindings.json')), bindings)
  await save(file('tests/fixtures.json'), { commit })
  return { wrapper, bindings: await readFile(file('tests/bindings.json')), blueprint: preview.blueprint }
}

// Bootstrap only the three individually reviewed adapter packages. Inspect
// each staged file against the trusted runtime before allowing it to run.
async function installTestHost({ file, cli }, runtime, checkoutFile) {
  const code = await readFile(join(runtime, 'examples/projects/provider.mjs'), 'utf8')
  assert.equal(sha(code), '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead')
  const programs = {
    head: code,
    queue: code.replace("'forge/tickets'", "'issues/tickets'"),
    channel: code.replace("'forge/channel-log'", "'chat/channel-log'"),
  }
  let policy = catalog
  for (const [port, { provider, adapter }] of Object.entries(ports)) {
    const stage = 'stage-' + port
    const args = ['install', provider + '@1.0.0', adapter, stage, '--policy', policy]
    const preview = cli(args)
    assert.equal(preview.provider, provider)
    assert.equal(preview.runner, 'node')
    assert.deepEqual(preview.actions, [])
    assert.deepEqual(preview.secrets, [])
    assert.deepEqual(preview.files, [['adapter.mjs', sha(programs[port])]])
    assert.equal(await readFile(file(stage + '/code/adapter.mjs'), 'utf8'), programs[port])
    policy = cli([...args, '--review', preview.review]).output
  }
  const active = await read(policy)
  assert.deepEqual(Object.keys(active.providers).sort(), Object.keys(bindings).sort())
  for (const { provider, capability, read } of Object.values(ports)) {
    const grant = active.providers[provider]
    assert.deepEqual(grant.actions, [])
    grant.actions = grant.readOnly = ['forge/' + capability + '#' + read]
  }
  active.providers['forge/git'].secretFiles = { REPOSITORY: checkoutFile }
  const output = file('catalog/host.json')
  await save(output, active)
  return output
}

function request(port, policy) {
  return [
    'tests/harness.json',
    port,
    ...(port === 'head' ? ['--input', 'tests/fixtures.json'] : []),
    '--releases',
    'tests/bindings.json',
    '--policy',
    policy,
  ]
}

async function exercise(host, examiner, policy, commit) {
  const reports = []
  const { behaviorSuites } = await read(examiner.file(catalog))
  const records = examiner.cli(['catalog', 'checks/project', '--policy', catalog])
  for (const port of Object.keys(ports)) {
    const { capability, read: action } = ports[port]
    const contract = 'forge/' + capability + '@1.0.0'
    const source = behaviorSuites[contract]
    const record = records.find((r) => r.sha256 === source.sha256)
    assert.equal(record.signer, source.signer)
    const suite = record.manifest.metadata['orgkit.suites'].ports[port]
    for (const item of suite.cases) {
      if (port === 'head') {
        assert.deepEqual(item.expected.commit, { $fixture: 'commit' })
        assert.deepEqual(item.events, [{ event: 'changed', data: item.expected }])
      } else {
        assert.deepEqual(item.expected, port === 'queue' ? { opened: 0 } : { tickets: 0, messages: 0 })
      }
      assert.deepEqual(item.reads, [
        { action, input: {}, expected: port === 'head' ? item.expected : [] },
      ])
    }
    const report = host.cli(['exercise', ...request(port, policy), '--state', 'case-' + port])
    const { predicate } = report
    assert.equal(predicate.contract, contract)
    assert.equal(predicate.suite, digest(suite))
    assert.equal(report.subject.find((s) => s.name === source.harness).digest.sha256, source.sha256)
    assert.equal(predicate.publishers.find((p) => p.name === source.harness).signer, source.signer)
    assert.equal(predicate.port, port)
    assert.equal(predicate.fixtures, digest(port === 'head' ? { commit } : {}))
    assert.equal(predicate.cases.length, 2)
    assert(predicate.cases.every((c) => c.reads === 1 && c.events === (port === 'head' ? 1 : 0)))
    assert.deepEqual(
      Object.fromEntries(predicate.adapters.map((a) => [a.provider, a.release])),
      bindings,
    )
    const statement = 'tests/' + port + '-statement.json'
    await save(examiner.file(statement), report)
    const result = examiner.cli(['review-statement', statement, ...request(port, catalog)])
    assert.equal(result.scope, 'catalog')
    assert.deepEqual(result.suiteSource, source)
    assert.equal(result.executionPinsChecked, false)
    assert.equal(result.review, digest(report))
    reports.push({ port, statement, review: result.review })
  }
  return reports
}

async function signReports(examiner, reports) {
  // The host never receives a signing key. Generate it only after the
  // reviewer has accepted all three complete public statements.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const key = examiner.file('tests/reviewer.key')
  await save(key, privateKey.export({ type: 'pkcs8', format: 'pem' }))
  try {
    for (const report of reports)
      report.envelope = examiner.cli([
        'endorse',
        report.statement,
        '--key',
        key,
        '--review',
        report.review,
      ])
  } finally {
    await unlink(key)
  }
  return {
    reviewer: sha(publicKey.export({ type: 'spki', format: 'der' })),
    pem: publicKey.export({ type: 'spki', format: 'pem' }),
  }
}

async function verify({ file, cli }, reports, { reviewer, pem }, installed) {
  await save(file('tests/reviewer.pub'), pem)
  for (const { port, review, envelope } of reports) {
    const proof = 'tests/' + port + '-proof.json'
    await save(file(proof), envelope)
    const verified = cli([
      'evidence',
      proof,
      ...request(port, installed ?? catalog),
      '--public-key',
      'tests/reviewer.pub',
      '--reviewer',
      reviewer,
      ...(installed ? [] : ['--catalog-only']),
    ])
    assert.equal(verified.scope, installed ? 'installation' : 'catalog')
    assert.equal(verified.executionPinsChecked, !!installed)
    assert(verified.verified && !verified.executed)
    assert.equal(verified.verifier, reviewer)
    assert.equal(verified.review, review)
  }
}

async function refuseBeforeStaging({ file, cli }, document, commit) {
  async function refuse(name, checks, reason) {
    const path = file(name + '.json')
    const stage = 'refused-' + name
    await save(path, { ...document, checks })
    try {
      cli(['install-blueprint', root, stage, ...deployment, '--checks', path], reason)
      await assert.rejects(lstat(file(stage)), { code: 'ENOENT' })
    } finally {
      await unlink(path)
    }
  }
  const [head, ...others] = document.checks
  await refuse('missing', others, /missing behavior checks/i)
  const damaged = await read(file(head.evidence))
  const bytes = Buffer.from(damaged.signature, 'base64url')
  bytes[0] ^= 1
  const bad = 'tests/damaged.json'
  await save(file(bad), { ...damaged, signature: bytes.toString('base64url') })
  await refuse('damaged', [{ ...head, evidence: bad }, ...others], /signature verification failed/i)
  await unlink(file(bad))
  const changed = 'tests/changed.json'
  await save(file(changed), { commit: (commit[0] === '0' ? '1' : '0') + commit.slice(1) })
  await refuse('changed', [{ ...head, fixtures: changed }, ...others], /evidence differs/i)
  await unlink(file(changed))
}

export async function projectEvidence({
  runtime,
  home,
  recipient,
  tester,
  reviewer,
  commit,
  checkoutFile,
  harness,
}) {
  assert([runtime, home, recipient, tester, reviewer, checkoutFile].every(isAbsolute))
  assert.equal(new Set(await Promise.all([tester, reviewer, recipient].map((p) => realpath(p)))).size, 3)
  assert.match(commit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  assert.equal(harness, 'checks/project@1.0.0')
  const host = actor(runtime, tester)
  const examiner = actor(runtime, reviewer)
  const receiver = actor(runtime, recipient)
  const approved = await prepare(receiver, harness, commit)
  for (const role of [host, examiner]) assert.deepEqual(await prepare(role, harness, commit), approved)
  const policy = await installTestHost(host, runtime, checkoutFile)
  const reports = await exercise(host, examiner, policy, commit)
  const signing = await signReports(examiner, reports)
  await verify(host, reports, signing, policy)
  await verify(receiver, reports, signing)
  const checks = receiver.file('checks.json')
  const document = {
    apiVersion: 'orgkit/install-checks-v1',
    checks: reports.map(({ port, review }) => ({
      port,
      review,
      reviewer: signing.reviewer,
      harness: 'tests/harness.json',
      releases: 'tests/bindings.json',
      ...(port === 'head' && { fixtures: 'tests/fixtures.json' }),
      evidence: 'tests/' + port + '-proof.json',
      publicKey: 'tests/reviewer.pub',
    })),
  }
  await refuseBeforeStaging(receiver, document, commit)
  await save(checks, document)
  const result = receiver.cli([
    'plan-checks',
    root,
    ...deployment,
    '--checks',
    checks,
    '--require-complete',
  ])
  assert(result.complete && !result.executed)
  assert.equal(result.blueprint, approved.blueprint)
  assert.equal(result.expected, 3)
  assert.equal(result.matched, 3)
  const original = await read(receiver.file(catalog))
  assert.deepEqual(original.providers, {})
  assert.deepEqual((await read(examiner.file(catalog))).providers, {})
  assert(!(await readdir(recipient, { recursive: true })).some((name) => name.endsWith('.key')))
  for (const row of result.outputs) {
    assert.equal(row.status, 'verified')
    assert.deepEqual(row.suiteSource, original.behaviorSuites[row.contract])
    assert.equal(row.caseCount, 2)
    assert.equal(row.reviewer, signing.reviewer)
  }
  return {
    checks,
    cases: 6,
    reviewer: signing.reviewer,
    executionPinsChecked: true,
    matched: result.matched,
    recipientExecuted: false,
    invalidProofsRejected: 3,
  }
}
