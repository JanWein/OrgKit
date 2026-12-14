// SPDX-License-Identifier: MIT
// A test publisher contributes new checks without reissuing any dependency.
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const harness = 'checks/project@1.0.0'
const root = 'operator/engineering@1.0.0'

export async function publishChecks({ runtime, workspace, run, publish, read, hash, policy }) {
  const author = await workspace('checks')
  const path = join(author, 'pinned.json')
  const draft = join(runtime, 'examples/projects/blueprints/behavior.json')
  const report = run(author, 'design', draft, '--policy', policy, '--save', path)
  assert.equal(hash(await readFile(path)), report.review)
  const { sources, providers } = await read(policy)
  assert.deepEqual(providers, {})
  const pins = report.manifest.metadata['orgkit.dependencies'].selections
  assert.equal(Object.keys(pins).length, 7)
  assert.deepEqual(
    Object.fromEntries(Object.entries(pins).map(([ref, p]) => [ref, p.sha256])),
    Object.assign({}, ...Object.values(sources).map((s) => s.snapshot)),
  )
  await publish(author, 'checks', [{ path, review: report.review }])
}

async function publishAdapters({ runtime, workspace, publish, hash, save }) {
  const original = await readFile(join(runtime, 'examples/projects/provider.mjs'), 'utf8')
  assert.equal(hash(original), '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead')
  const names = {
    'forge/git': 'localgit/reader',
    'issues/tickets': 'localqueue/issues',
    'chat/channel-log': 'localchat/messages',
  }
  const adapters = {}
  for (const [provider, name] of Object.entries(names)) {
    const ns = name.split('/')[0]
    const program =
      provider === 'forge/git'
        ? original
        : provider === 'issues/tickets'
          ? original.replace("'forge/tickets'", "'issues/tickets'")
          : original.replace("'forge/channel-log'", "'chat/channel-log'")
    const code = Buffer.from(program)
    const adapter = {
      apiVersion: 'orgkit/v1',
      kind: 'Adapter',
      name,
      version: '1.0.0',
      runner: 'node',
      title: provider,
      sha256: hash(code),
      content: code.toString('base64'),
    }
    const host = await workspace(ns)
    const path = join(host, 'release.json')
    await save(path, adapter)
    await publish(host, ns, [{ path }])
    adapters[provider] = name + '@1.0.0'
  }
  return adapters
}

export async function comparisons({
  runtime,
  workspace,
  run,
  publish,
  read,
  save,
  hash,
  indexes,
  publishers,
  signed,
}) {
  const office = await workspace('office')
  const peer = await workspace('peer')
  const inputs = ['forge', 'issues', 'chat', 'desk', 'partner']
  const subset = (data) => Object.fromEntries(inputs.map((ns) => [ns, data[ns]]))
  await save(join(office, 'publishers.json'), {
    apiVersion: 'orgkit/intake-v1',
    publishers: subset(publishers),
  })
  await save(join(office, 'indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes: subset(indexes) })
  const args = [
    'intake',
    'desk/triage@1.0.0',
    'forge/git@1.0.0',
    'partner/tickets@1.0.0',
    'catalog',
    '--catalog-only',
    '--indexes',
    'indexes.json',
    '--anchors',
    'publishers.json',
  ]
  const preview = run(office, ...args)
  assert.deepEqual(preview.issues, [])
  assert(preview.ready && !preview.executed)
  assert.equal(preview.providerGrantsAdded, 0)
  assert.equal(preview.releases.length, 8)
  for (const { name, kind, signer, sha256 } of preview.releases)
    assert.deepEqual({ kind, signer, sha256 }, signed[name])
  const { output: policy } = run(office, ...args, '--review', preview.review)
  assert.deepEqual((await read(policy)).providers, {})
  for (const [author, namespace, draft, n] of [
    [office, 'office', 'comparison', 8],
    [peer, 'peer', 'peer-behavior', 4],
  ]) {
    const path = join(author, 'pinned.json')
    const report = run(
      author,
      'design',
      join(runtime, 'examples/projects/blueprints', draft + '.json'),
      '--policy',
      policy,
      '--save',
      path,
    )
    assert.equal(hash(await readFile(path)), report.review)
    const pins = report.manifest.metadata['orgkit.dependencies'].selections
    assert.equal(Object.keys(pins).length, n)
    for (const [ref, { sha256, signer }] of Object.entries(pins)) {
      assert.equal(sha256, signed[ref].sha256)
      assert.equal(signer, signed[ref].signer)
    }
    await publish(author, namespace, [{ path, review: report.review }])
  }
}

export async function receiveProject({
  runtime,
  home,
  run,
  git,
  workspace,
  read,
  save,
  indexes,
  publishers,
  signed,
  mode,
  adapters,
  python,
}) {
  const paired = mode === '--compare'
  assert.equal(Boolean(python), paired)
  assert(['--verify', '--operate', '--compare'].includes(mode))
  const issuers = new Set(Object.values(publishers).map((p) => p.fingerprint))
  assert.equal(issuers.size, paired ? 11 : 9)
  assert.equal(Object.keys(signed).length, paired ? 15 : 12)
  assert(!(await readdir(home, { recursive: true })).some((path) => path.endsWith('.key')))
  // One independent index relays intact signed publisher profiles.
  const tools = join(home, 'tools.json')
  const names = ['localgit', 'localqueue', 'localchat', ...(paired ? ['partner'] : [])]
  await save(tools, await Promise.all(names.map((ns) => read(indexes[ns].file))))
  const sources = Object.fromEntries(Object.entries(indexes).filter(([ns]) => !names.includes(ns)))
  const directory = join(home, 'indexes.json')
  await save(directory, {
    apiVersion: 'orgkit/indexes-v1',
    indexes: { ...sources, tools: { file: tools } },
  })
  const anchors = join(home, 'anchors.json')
  await save(anchors, { apiVersion: 'orgkit/intake-v1', publishers, adapters })
  async function importProject(role) {
    const cwd = await workspace(role)
    const args = [
      'intake',
      paired ? 'office/comparison@1.0.0' : root,
      'catalog',
      '--as',
      'recipient/project@1.0.0',
      '--indexes',
      directory,
      '--anchors',
      anchors,
      '--suites',
      ...(paired ? [harness + ',peer/queue@1.0.0', '--by-output'] : [harness]),
    ]
    const preview = run(cwd, ...args)
    assert.deepEqual(preview.issues, [])
    assert.deepEqual(preview.indexErrors, [])
    assert(preview.ready && !preview.executed)
    assert.equal(preview.providerGrantsAdded, 0)
    assert.equal(Object.keys(preview.behaviorSuites).length, 3)
    assert.deepEqual(
      Object.fromEntries(
        preview.releases.map(({ name, kind, signer, sha256 }) => [name, { kind, signer, sha256 }]),
      ),
      signed,
    )
    const result = run(cwd, ...args, '--review', preview.review)
    assert.equal(result.review, preview.review)
    return cwd
  }
  const recipient = await importProject('recipient')
  const tester = await importProject('tester')
  const reviewer = await importProject('reviewer')
  const checkout = await workspace('checkout')
  git(checkout, 'init', '--quiet', '--template=', '--initial-branch=main')
  git(
    checkout,
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-qm',
    'Reviewed test',
  )
  const commit = git(checkout, 'rev-parse', '--verify', 'HEAD^{commit}').stdout.trim()
  const checkoutFile = join(home, 'checkout.path')
  await writeFile(checkoutFile, checkout, { flag: 'wx', mode: 0o600 })
  const { projectEvidence } = await import('./project-evidence.mjs')
  const {
    checks,
    reviewer: fingerprint,
    ...evidence
  } = await projectEvidence({
    runtime,
    home,
    recipient,
    tester,
    reviewer,
    commit,
    checkoutFile,
    harness,
    python,
  })
  assert(!issuers.has(fingerprint))
  let deployment
  const operation = { runtime, recipient, checks, checkoutFile, commit }
  if (paired) {
    const { operatePair } = await import('./compare-receiver.mjs')
    deployment = await operatePair({ ...operation, python })
  } else if (mode === '--operate') {
    const { operateProject } = await import('./project-receiver.mjs')
    deployment = await operateProject(operation)
  }
  return {
    scope: paired ? 'compared-projects' : 'verified-project',
    roles: 'controlled synthetic contributors',
    independentAdoption: false,
    publishers: issuers.size,
    signedPackages: Object.keys(signed).length,
    pinnedReleasesPreserved: 7,
    evidence,
    deployment,
  }
}

export async function verifiedProject(options) {
  let python
  if (options.mode === '--compare') {
    const { publishQueue } = await import('./partner-queue.mjs')
    python = await publishQueue(options)
    await comparisons(options)
  }
  await publishChecks(options)
  const adapters = await publishAdapters(options)
  if (python) adapters['partner/tickets'] = 'partner/reader@1.0.0'
  return receiveProject({ ...options, adapters, python })
}
