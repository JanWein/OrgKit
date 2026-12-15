// SPDX-License-Identifier: MIT
// Fixed synthetic trial only. All keys and test approvals belong to one operator.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cli, prepare, run, runtime } from './checks.mjs'
import { demo } from './demo.mjs'
import { handoff } from './handoff.mjs'
import { historySuite } from './history-suite.mjs'
import { file, read, sha } from './json.mjs'
import { endorse } from './proof.mjs'

const bundled = (name) => fileURLToPath(new URL(name, import.meta.url))
const exclusive = { flag: 'wx', mode: 0o600 }
export async function save(path, data) {
  await writeFile(path, JSON.stringify(data, null, 2) + '\n', exclusive)
  return path
}

async function identity(root, name) {
  const pair = generateKeyPairSync('ed25519')
  const publicKey = join(root, name + '.pub')
  await writeFile(publicKey, pair.publicKey.export({ type: 'spki', format: 'pem' }), exclusive)
  const fingerprint = sha(pair.publicKey.export({ type: 'spki', format: 'der' }))
  const secret = pair.privateKey.export({ type: 'pkcs8', format: 'pem' })
  return { publicKey, fingerprint, secret }
}

async function publish(root, name, commands) {
  const { publicKey, fingerprint, secret } = await identity(root, name)
  const location = join(root, name)
  const key = location + '.key'
  const snapshot = {}
  await writeFile(key, secret, exclusive)
  try {
    for (const [args, extra = []] of commands) {
      const entry = cli(...args, location, '--key', key, ...extra)
      assert.equal(entry.name.split('/')[0], name)
      snapshot[entry.name + '@' + entry.version] = entry.sha256
    }
    return { location, fingerprint, publicKey, snapshot }
  } finally {
    await unlink(key)
  }
}

// Operate on fresh generated starters only, with no inherited Git identity,
// hooks, transport or credential configuration.
function commitStarter(project) {
  const env = {
    PATH: process.env.PATH,
    HOME: project,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: project,
      env,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main')
  git('add', '--', 'component.json', 'contracts.json', 'adapter')
  git(
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.invalid',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Review the portable channel',
  )
  return git('rev-parse', 'HEAD')
}

export async function selectReviewers(path, allowed, revoked = []) {
  const expires = new Date(Date.now() + 3600_000).toISOString()
  await save(path, { version: 1, allowed, revoked, expires })
  process.env.ORGKIT_REVIEWER_POLICY = path
  process.env.ORGKIT_REVIEWER_POLICY_SHA256 = sha(await file(path))
}

export async function approvedHandoff(options) {
  const plan = await handoff(options)
  assert.equal(plan.written, false)
  assert.equal(plan.reviewerPolicy.sha256, process.env.ORGKIT_REVIEWER_POLICY_SHA256)
  const result = await handoff({ ...options, approve: plan.approval })
  assert.equal(result.approval, plan.approval)
  assert.equal(result.written, true)
  assert.equal(result.executed, false)
  assert.equal(result.providerGrantsAdded, 0)
  return result
}

async function contribution(root, policy, suite, spec, expected) {
  const { name, language, suffix } = spec
  const project = join(root, language + '-project')
  const component = name + '/channel'
  cli(
    'starter',
    'adapter',
    component,
    project,
    '--policy',
    policy,
    '--from',
    'records/channel-reference@1.0.0',
    '--language',
    language,
  )
  const manifest = join(project, 'component.json')
  const definition = await read(manifest)
  definition.version = '1.1.0'
  await writeFile(manifest, JSON.stringify(definition, null, 2) + '\n')
  const handler = 'history-channel.' + suffix
  const code = await file(bundled(handler))
  assert.equal(sha(code), expected[handler])
  await writeFile(join(project, 'adapter', 'handlers.' + suffix), code)
  const commit = commitStarter(project)
  const prepared = await prepare(project, suite, { policy, commit })
  assert.equal(prepared.review.component, component + '@1.1.0')
  assert.equal(sha(prepared.bytes.get('handlers.' + suffix)), expected[handler])
  assert.equal(prepared.review.provides.history.ref, 'records/channel-history@1.0.0')
  const report = await run(prepared, {
    state: join(root, language + '-test'),
    approve: prepared.plan.approval,
  })
  const checks = report.predicate.cases.flatMap((c) => c.steps)
  assert.equal(checks.length, 32)
  assert.equal(checks.filter((s) => s.outcome === 'reject').length, 5)
  const { publicKey, fingerprint, secret } = await identity(root, language + '-reviewer')
  const evidence = await save(
    join(root, language + '-proof.json'),
    await endorse(runtime, prepared.plan, report, secret),
  )
  return { project, suite, commit, evidence, 'public-key': publicKey, fingerprint }
}

export async function publishChannels(root, expected) {
  const sample = join(root, 'sample')
  await demo(sample, [])
  const base = join(sample, 'catalog/policy.json')
  const { forge } = (await read(base)).sources
  forge.location = resolve(dirname(base), forge.location)
  forge.publicKey = resolve(dirname(base), forge.publicKey)
  const records = await publish(root, 'records', [
    [['publish', bundled('history.json')]],
    [['publish', bundled('history-reference.json')]],
  ])
  const sources = { forge, records }
  const policy = await save(join(root, 'standard.json'), { sources, providers: {} })
  const suite = await save(join(root, 'suite.json'), await historySuite(policy, records.fingerprint))
  const variants = [
    { name: 'acme', language: 'node', suffix: 'mjs', version: '1.0.0' },
    { name: 'partner', language: 'python', suffix: 'py', version: '1.1.0' },
  ]
  const proofs = []
  for (const spec of variants) proofs.push(await contribution(root, policy, suite, spec, expected))
  const reviewers = proofs.map((p) => p.fingerprint)
  assert.equal(new Set(reviewers).size, 2)
  await selectReviewers(join(root, 'active.json'), reviewers)
  for (const [i, { name }] of variants.entries()) {
    const out = join(root, name + '-release')
    const result = await approvedHandoff({
      ...proofs[i],
      phase: 'source',
      policy,
      out,
      source: 'https://example.invalid/' + name + '/channel',
      license: 'MIT',
    })
    sources[name] = await publish(root, name, [
      [['publish', join(out, 'component.json')]],
      [
        ['bundle', name + '/driver', '1.1.0', join(out, 'adapter')],
        ['--provenance', join(out, 'provenance.json')],
      ],
    ])
    assert.equal(sources[name].snapshot[result.component], result.componentDigest)
  }
  assert.equal(new Set([...reviewers, ...Object.values(sources).map((s) => s.fingerprint)]).size, 6)
  const catalog = await save(join(root, 'channels.json'), { sources, providers: {} })
  const editions = []
  for (const [i, { name, version }] of variants.entries()) {
    const file = join(root, name + '-team.json')
    const options = {
      ...proofs[i],
      policy: catalog,
      team: 'group/team@' + version,
      adapter: name + '/driver@1.1.0',
    }
    const team = await approvedHandoff({ ...options, phase: 'team', out: file })
    editions.push({ file, review: team.design.review, options })
  }
  return { catalog, editions, reviewers }
}
