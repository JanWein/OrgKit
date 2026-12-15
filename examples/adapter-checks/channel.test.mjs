// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cli } from './checks.mjs'
import { channelSuite, demo } from './demo.mjs'
import { read, sha } from './json.mjs'

const checker = fileURLToPath(new URL('./checks.mjs', import.meta.url))

function revisions(project) {
  const env = { PATH: process.env.PATH, HOME: project, GIT_CONFIG_NOSYSTEM: '1' }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'user.name=OrgKit',
        '-c',
        'user.email=test@example.invalid',
        ...args,
      ],
      { cwd: project, env, windowsHide: true, timeout: 15000, encoding: 'utf8' },
    ).trim()
  git('init', '--quiet', '--template=')
  git('add', '--', 'component.json', 'contracts.json', 'adapter')
  git('commit', '--quiet', '-m', 'channel')
  const commit = git('rev-parse', 'HEAD')
  git('commit', '--quiet', '--allow-empty', '-m', 'same files')
  return { commit, other: git('rev-parse', 'HEAD') }
}

test('channel evidence binds the executed Git commit and the signed bundle revision', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'orgkit channel '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const work = join(root, 'starters')
  const unpinned = (await demo(work, ['node-channel']))['node-channel'].approval
  const project = join(work, 'node-channel')
  const policy = join(work, 'catalog/policy.json')
  const manifest = join(project, 'component.json')
  // Distinguish the raw Git blob from the normalized component publication.
  const raw = JSON.stringify(await read(manifest))
  await writeFile(manifest, raw)
  const { commit, other } = revisions(project)
  function call(command, args, { revision = commit, catalog = policy, failure } = {}) {
    const pin = revision ? ['--commit', revision] : []
    const proc = spawnSync(
      process.execPath,
      [checker, command, project, channelSuite, '--policy', catalog, ...pin, ...args],
      { cwd: root, timeout: 240000, windowsHide: true, encoding: 'utf8' },
    )
    assert.ifError(proc.error)
    assert.equal(proc.status, failure ? 1 : 0, proc.stderr)
    if (failure) {
      assert.equal(proc.stdout, '')
      assert.match(proc.stderr, failure)
    } else if (proc.stdout) return JSON.parse(proc.stdout)
  }

  const handler = join(project, 'adapter/handlers.mjs')
  const original = await readFile(handler)
  const broken = 'throw Error("uncommitted handler")\n'
  await writeFile(handler, broken)
  const { approval, statement } = call('plan', [])
  assert.deepEqual(statement.predicate.revision, { commit, componentFile: sha(raw) })
  assert.notEqual(approval, unpinned)
  const second = call('plan', [], { revision: other })
  assert.notEqual(approval, second.approval)
  assert.deepEqual(second.statement.subject, statement.subject)
  const report = join(root, 'report.json')
  const state = join(root, 'state')
  const approve = ['--approve', approval]
  call('run', [...approve, '--state', state, '--out', report])
  const { predicate } = await read(report)
  const steps = predicate.cases.flatMap((item) => item.steps)
  assert.equal(steps.length, 32)
  assert.equal(steps.filter((s) => s.outcome === 'reject').length, 5)
  assert.deepEqual(predicate.revision, statement.predicate.revision)
  assert.deepEqual(await readFile(join(state, 'bundle/handlers.mjs')), original)
  assert.equal(await readFile(handler, 'utf8'), broken)

  const reviewer = cli('keygen', join(root, 'reviewer'))
  const evidence = join(root, 'proof.json')
  call('endorse', [...approve, '--report', report, '--key', reviewer.privateKey, '--out', evidence])
  const verify = ['--evidence', evidence, '--public-key', reviewer.publicKey]
  const result = call('verify', verify)
  assert.equal(result.verified, true)
  assert.equal(result.approval, approval)
  // Restore identical bytes before comparing the unpinned check with the two commits.
  await writeFile(handler, original)
  for (const revision of [other, null]) call('verify', verify, { revision, failure: /Report differs/ })

  const publisher = cli('keygen', join(root, 'publisher'))
  const registry = join(root, 'registry')
  const signing = [registry, '--key', publisher.privateKey]
  const component = cli('publish', manifest, ...signing)
  assert.notEqual(component.sha256, sha(raw))
  const bundle = async (version, revision) => {
    const path = join(root, version + '.json')
    await writeFile(
      path,
      JSON.stringify({
        entry: 'adapter.mjs',
        source: 'https://example.org/channel',
        revision,
        builder: 'local-test',
        license: 'MIT',
      }),
    )
    return cli(
      'bundle',
      'acme/driver',
      version,
      join(project, 'adapter'),
      ...signing,
      '--provenance',
      path,
    )
  }
  const release = await bundle('1.0.0', commit)
  const mismatch = await bundle('1.0.1', other)
  const trusted = await read(policy)
  trusted.sources.acme = {
    location: registry,
    publicKey: publisher.publicKey,
    fingerprint: cli('fingerprint', publisher.publicKey).fingerprint,
    snapshot: Object.fromEntries(
      [component, release, mismatch].map((r) => [r.name + '@' + r.version, r.sha256]),
    ),
  }
  const catalog = join(work, 'catalog/review.json')
  await writeFile(catalog, JSON.stringify(trusted))
  const adapter = [...verify, '--adapter']
  const { publication } = call('verify', [...adapter, 'acme/driver@1.0.0'], { catalog })
  assert.equal(publication.component, 'acme/channel@1.0.0')
  assert.equal(publication.componentDigest, component.sha256)
  assert.equal(publication.release, release.sha256)
  call('verify', [...adapter, 'acme/driver@1.0.1'], {
    catalog,
    failure: /Expected matching signed component, entry point and bundle inventory/,
  })
})
