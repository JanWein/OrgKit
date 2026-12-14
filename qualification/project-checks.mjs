// SPDX-License-Identifier: MIT
// A test publisher contributes new checks without reissuing any dependency.
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { projectEvidence } from './project-evidence.mjs'
import { operateProject } from './project-receiver.mjs'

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
}) {
  assert(['--verify', '--operate'].includes(mode))
  const issuers = new Set(Object.values(publishers).map((p) => p.fingerprint))
  assert.equal(issuers.size, 9)
  assert.equal(Object.keys(signed).length, 12)
  assert(!(await readdir(home, { recursive: true })).some((path) => path.endsWith('.key')))
  // One independent index relays three intact signed publisher profiles.
  const tools = join(home, 'tools.json')
  const names = ['localgit', 'localqueue', 'localchat']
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
      root,
      'catalog',
      '--as',
      'recipient/project@1.0.0',
      '--indexes',
      directory,
      '--anchors',
      anchors,
      '--suites',
      harness,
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
  })
  assert(!issuers.has(fingerprint))
  const deployment =
    mode === '--operate'
      ? await operateProject({ runtime, recipient, checks, checkoutFile, commit })
      : undefined
  return {
    scope: 'verified-project',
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
  await publishChecks(options)
  const adapters = await publishAdapters(options)
  return receiveProject({ ...options, adapters })
}
