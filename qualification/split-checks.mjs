// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'

// Each publisher designs one test graph against the same grant-free catalog.
// The recipient extends a separate policy with just these three signed releases.
export async function publishTests({ read, save, cli, identity, intakePolicy, policy }, desk) {
  const catalog = await read(intakePolicy)
  const tests = []
  for (const [owner, port, nodes] of [
    ['checkgit', 'head', ['git']],
    ['checkdesk', 'queue', ['git', 'issues']],
    ['checkteam', 'channel', ['git', 'issues', 'log']],
  ]) {
    const name = owner + '/probe'
    const ref = name + '@' + desk.version
    const draft = owner + '-draft.json'
    const release = owner + '-release.json'
    await save(draft, {
      ...desk,
      name,
      title: 'Observe ' + port,
      nodes: Object.fromEntries(nodes.map((n) => [n, desk.nodes[n]])),
      provides: { [port]: desk.provides[port] },
      exports: { [port]: desk.exports[port] },
    })
    const design = cli(['design', draft, '--policy', intakePolicy, '--save', release])
    assert.equal(design.resources.length, nodes.length)
    assert.deepEqual(design.workflows, [])
    const { fingerprint } = await identity(owner)
    const result = cli(['publish', release, owner, '--key', owner + '.key', '--review', design.review])
    assert.equal(result.sha256, design.review)
    catalog.sources[owner] = {
      location: '../' + owner,
      publicKey: '../' + owner + '.pub',
      fingerprint,
      snapshot: { [ref]: result.sha256 },
    }
    tests.push({
      ref,
      port,
      signer: fingerprint,
      sha256: result.sha256,
      components: nodes.map((n) => desk.nodes[n].use),
    })
  }
  assert.equal(new Set(tests.map((test) => test.signer)).size, 3)
  await save(policy, catalog)
  return tests
}

export async function prepareTests({ cli, read, path, root, policy, releases }, tests, required) {
  const args = ['prepare-checks', root]
  const options = ['--policy', policy, '--releases', releases, '--require-complete']
  const refs = tests.map((test) => test.ref)
  const first = cli([...args, refs[0], ...options], 2)
  assert.equal(first.covered, 1)
  assert.equal(first.complete, false)
  assert.deepEqual(first.gaps.map((gap) => gap.port).sort(), ['channel', 'queue'])
  const all = [...args, ...refs, ...options, '--test-releases', releases]
  const preview = cli(all)
  assert.equal(preview.scope, 'prepare-checks')
  assert.equal(preview.blueprint, required.blueprint)
  assert.equal(preview.executed, false)
  assert.equal(preview.verified, false)
  assert.equal(preview.expected, 3)
  assert.equal(preview.covered, 3)
  assert.equal(preview.complete, true)
  assert.deepEqual(preview.gaps, [])
  assert.deepEqual(preview.unused, [])
  assert.deepEqual(preview.overlaps, [])
  assert.deepEqual(
    preview.plans.map((p) => p.ref),
    refs,
  )
  assert.equal(preview.assignments.length, 3)
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  const saved = cli([...all, '--save', 'tests', '--review', preview.review])
  assert.equal(saved.output, path('tests'))
  assert.equal(saved.review, preview.review)
  const template = await read('tests/checks-template.json')
  assert.equal(template.apiVersion, 'orgkit/install-checks-v1')
  assert.equal(template.checks.length, 3)
  for (const [i, test] of tests.entries()) {
    const { ref, port, signer, sha256 } = test
    const component = required.outputs.find((row) => row.port === port).component
    const chosen = preview.assignments.find((entry) => entry.port === port)
    assert.deepEqual(chosen, { ref, component, port, export: port })
    const plan = preview.plans[i]
    assert.equal(plan.folder, 'test-0' + (i + 1))
    const dir = 'tests/' + plan.folder + '/'
    const wrapper = await read(dir + 'harness.json')
    assert.deepEqual(wrapper.metadata['orgkit.dependencies'].selections[ref], {
      version: '1.0.0',
      sha256,
      signer,
    })
    assert.equal(Object.keys(plan.bindings).length, i === 0 ? 1 : 2)
    assert.deepEqual(await read(dir + 'bindings.json'), plan.bindings)
    const local = await read(dir + 'checks-template.json')
    assert.equal(local.checks.length, 1)
    const [item] = local.checks
    assert.equal(item.port, port)
    assert.equal(item.harness, 'harness.json')
    assert.equal(item.releases, 'bindings.json')
    assert.deepEqual(
      template.checks.find((row) => row.port === port),
      {
        ...item,
        harness: plan.folder + '/' + item.harness,
        releases: plan.folder + '/' + item.releases,
      },
    )
  }
  return { template, candidates: tests, preparedChecks: [first.covered, preview.covered] }
}

// Keep each proof list beside its own test files. The combined document
// must preserve input order and resolve paths relative to each source.
export async function combineTests({ cli, read, save, path, root, policy, releases }, document) {
  const inputs = []
  for (const claim of document.checks) {
    const folder = dirname(path('proofs/' + claim.harness))
    const file = resolve(folder, 'checks.json')
    await save(file, {
      apiVersion: document.apiVersion,
      checks: [
        {
          ...claim,
          harness: 'harness.json',
          releases: 'bindings.json',
          fixtures: '../../proofs/' + claim.fixtures,
          evidence: '../../proofs/' + claim.evidence,
          publicKey: '../../proofs/' + claim.publicKey,
        },
      ],
    })
    inputs.push(file)
  }
  const args = ['combine-checks', root]
  const options = ['--policy', policy, '--releases', releases, '--require-complete']
  const first = cli([...args, inputs[0], ...options], 2)
  assert.equal(first.matched, 1)
  assert.equal(first.complete, false)
  cli([...args, inputs[0], inputs[0], ...options], /duplicate/i)
  const all = [...args, ...inputs, ...options]
  const preview = cli(all)
  assert.equal(preview.scope, 'combine-checks')
  assert.equal(preview.sources, 3)
  assert.equal(preview.matched, 3)
  assert.equal(preview.complete, true)
  assert.equal(preview.executed, false)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  const destination = 'proofs/checks.json'
  const saved = cli([...all, '--save', destination, '--review', preview.review])
  assert.equal(saved.output, path(destination))
  assert.equal(saved.review, preview.review)
  const absolute = structuredClone(document)
  for (const check of absolute.checks)
    for (const key of ['harness', 'releases', 'publicKey', 'fixtures', 'evidence'])
      check[key] = path('proofs/' + check[key])
  assert.deepEqual(await read(destination), absolute)
  return [first.matched, preview.matched]
}
