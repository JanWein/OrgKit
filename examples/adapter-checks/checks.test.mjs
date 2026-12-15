// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cli } from './checks.mjs'
import { demo, suite } from './demo.mjs'
import { digest, read } from './json.mjs'
import { exercise } from './workflow.mjs'

const checker = fileURLToPath(new URL('./checks.mjs', import.meta.url))

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'orgkit test '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const work = join(root, 'external starters')
  const result = await demo(work, ['node', 'python'])
  assert.equal(result.executed, false)
  assert.equal(result.providerGrantsAdded, 0)
  const policy = join(work, 'catalog/policy.json')
  const project = join(work, 'node')
  function call(command, args, { source = project, cases = suite, catalog = policy, failure } = {}) {
    const proc = spawnSync(
      process.execPath,
      [checker, command, source, cases, '--policy', catalog, ...args],
      {
        cwd: root,
        timeout: 120000,
        windowsHide: true,
        encoding: 'utf8',
      },
    )
    assert.ifError(proc.error)
    assert.equal(proc.status, failure ? 1 : 0, proc.stderr)
    if (failure) {
      assert.equal(proc.stdout, '')
      assert.match(proc.stderr, failure)
    } else if (proc.stdout) return JSON.parse(proc.stdout)
  }
  return { root, work, policy, project, result, call }
}

test('two ticket adapters pass one suite and the verified release runs in a Git review desk', async (t) => {
  const { root, work, policy, project, result, call } = await fixture(t)
  const checks = {}
  for (const language of ['node', 'python']) {
    const source = join(work, language)
    const plan = call('plan', [], { source })
    assert.equal(plan.approval, result[language].approval)
    const steps = plan.statement.predicate.cases.flatMap((item) => item.steps)
    assert.equal(steps.length, 32)
    assert.equal(steps.filter((s) => s.outcome === 'reject').length, 5)
    assert(steps.some((s) => s.effect === 'write'))
    const report = join(root, language + '-report.json')
    const state = join(root, language + '-state')
    const approve = ['--approve', plan.approval]
    call('run', [...approve, '--state', state, '--out', report], { source })
    const data = await read(report)
    assert.equal(data.predicate.language, language)
    assert(!JSON.stringify(data).includes('team-01'))
    assert(!JSON.stringify(data).includes('external starters'))
    call('run', [...approve, '--state', state], { source, failure: /failed/ })
    checks[language] = { source, report, approve }
  }
  const key = cli('keygen', join(root, 'reviewer'))
  const { fingerprint: verifier } = cli('fingerprint', key.publicKey)
  for (const [language, { source, report, approve }] of Object.entries(checks)) {
    const proof = join(root, language + '-proof.json')
    call('endorse', [...approve, '--report', report, '--key', key.privateKey, '--out', proof], {
      source,
    })
    const verify = ['--evidence', proof, '--public-key', key.publicKey]
    assert.deepEqual(call('verify', verify, { source }), {
      verified: true,
      verifier,
      approval: result[language].approval,
    })
    const other = language === 'node' ? 'python' : 'node'
    call('verify', verify, { source: checks[other].source, failure: /Report differs/ })
    checks[language].verify = verify
  }
  const publisher = cli('keygen', join(root, 'publisher'))
  const registry = join(root, 'registry')
  const { fingerprint } = cli('fingerprint', publisher.publicKey)
  const signing = [registry, '--key', publisher.privateKey]
  const component = cli('publish', join(project, 'component.json'), ...signing)
  const desk = cli('publish', fileURLToPath(new URL('./desk.json', import.meta.url)), ...signing)
  async function bundle(version, entry) {
    const path = join(root, 'build-' + version + '.json')
    await writeFile(
      path,
      JSON.stringify({
        entry,
        source: 'https://example.org/tickets',
        revision: 'test-only',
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
  const release = await bundle('1.0.0', 'adapter.mjs')
  const wrong = await bundle('1.0.1', 'handlers.mjs')
  const trusted = await read(policy)
  trusted.sources.acme = {
    location: registry,
    publicKey: publisher.publicKey,
    fingerprint,
    snapshot: Object.fromEntries(
      [component, desk, release, wrong].map((r) => [r.name + '@' + r.version, r.sha256]),
    ),
  }
  const catalog = join(work, 'catalog/review.json')
  await writeFile(catalog, JSON.stringify(trusted))
  const verify = [...checks.node.verify, '--adapter']
  const ref = 'acme/driver@1.0.0'
  const { publication } = call('verify', [...verify, ref], { catalog })
  const stage = join(root, 'staged')
  assert.equal(existsSync(stage), false)
  const preview = cli('install', 'acme/tickets@1.0.0', ref, stage, '--policy', catalog)
  assert.equal(preview.release, release.sha256)
  assert.deepEqual(publication, {
    component: preview.component,
    componentDigest: component.sha256,
    componentSigner: fingerprint,
    adapter: preview.adapter,
    release: preview.release,
    adapterSigner: fingerprint,
    entry: 'adapter.mjs',
    inventory: digest(preview.files),
  })
  // Both versions contain identical files. Their entry points differ.
  const second = cli(
    'install',
    'acme/tickets@1.0.0',
    'acme/driver@1.0.1',
    join(root, 'second'),
    '--policy',
    catalog,
  )
  assert.deepEqual(second.files, preview.files)
  call('verify', [...verify, 'acme/driver@1.0.1'], { catalog, failure: /entry point/ })
  const revoked = join(work, 'catalog/withdrawn.json')
  trusted.sources.acme.revoked = [release.sha256]
  await writeFile(revoked, JSON.stringify(trusted))
  call('verify', [...verify, ref], {
    catalog: revoked,
    failure: /entry point|OrgKit review-adapter failed|Adapter check failed/,
  })
  assert.deepEqual((await read(catalog)).providers, {})
  await exercise({ root, catalog, stage, preview, publication })
})

test('approval binds the test, handler and environment before any code runs', async (t) => {
  const { root, project, result, call } = await fixture(t)
  const marker = join(root, 'called')
  const state = join(root, 'unused')
  const args = ['--approve', result.node.approval, '--state', state]
  const mismatch = /Review the current plan/
  call('run', ['--state', state], { failure: /--approve/ })
  call('run', [...args, '--approve', result.node.approval], { failure: /--approve/ })
  call('run', [...args, '--container', 'node@sha256:' + '1'.repeat(64)], { failure: mismatch })
  call('run', [...args, '--out', join(project, 'result.json')], { failure: /outside/ })
  const handler = join(project, 'adapter/handlers.mjs')
  const original = await readFile(handler, 'utf8')
  await writeFile(
    handler,
    original +
      '\nimport { writeFileSync } from "node:fs"\nwriteFileSync(' +
      JSON.stringify(marker) +
      ',"executed")\n',
  )
  assert.notEqual(call('plan', []).approval, result.node.approval)
  call('run', args, { failure: mismatch })
  assert(!existsSync(marker))
  await writeFile(handler, original)
  const cases = join(root, 'changed.json')
  const wrong = await read(suite)
  wrong.cases[0].steps[0].expect.outputs.queue.opened = 1
  await writeFile(cases, JSON.stringify(wrong))
  call('run', args, { cases, failure: mismatch })
  assert(!existsSync(state))
  const report = join(root, 'failure.json')
  const { approval } = call('plan', [], { cases })
  call('run', ['--approve', approval, '--state', state, '--out', report], {
    cases,
    failure: /observe-first-commit differed/,
  })
  assert(!existsSync(report))
  await writeFile(handler, original.replace('ORDER BY number DESC', 'ORDER BY number ASC'))
  const broken = call('plan', [])
  assert.notEqual(broken.approval, result.node.approval)
  call('run', ['--approve', broken.approval, '--state', join(root, 'incorrect'), '--out', report], {
    failure: /tickets-newest-first differed/,
  })
  assert(!existsSync(report))
})
