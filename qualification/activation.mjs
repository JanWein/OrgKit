// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'

// Use the same CLI and evidence as the recipient. This disposable trial
// confirms the known fixture only after comparing it with these expectations.
export function approveActivation(cli, installation, candidate) {
  const { root, destination, policy, releases, checks, review } = installation
  const args = [
    'review-activation',
    root,
    destination,
    candidate,
    '--policy',
    policy,
    '--releases',
    releases,
    '--checks',
    checks,
    '--review',
    review,
  ]
  const preview = cli(args)
  assert.equal(preview.scope, 'activation-review')
  assert.equal(preview.installation, review)
  assert.equal(preview.activation, undefined)
  assert.equal(preview.ready, true)
  assert.equal(preview.withoutEvidence, false)
  assert.equal(preview.executed, false)
  assert.equal(preview.credentialsChecked, false)
  assert.equal(preview.providers.length, 2)
  const git = preview.providers.find((p) => p.provider === 'gitops/source')
  const work = preview.providers.find((p) => p.provider === 'forge/work')
  assert.deepEqual(
    git.resources.map((r) => r.credentials),
    [[{ alias: 'REPOSITORY', kind: 'file' }]],
  )
  assert.deepEqual(git.enabled, [])
  assert.deepEqual(
    work.resources.map((r) => r.credentials),
    [[], []],
  )
  assert.deepEqual(work.missing, [])
  assert.equal(work.enabled.length, 4)
  const actions = {}
  for (const [component, port, write, workflow] of [
    ['issues', 'queue', 'open', 'review'],
    ['log', 'channel', 'post', 'notify'],
  ]) {
    for (const action of [write, 'recent']) {
      const endpoint = 'imported/' + component + '.' + port + '.' + action
      const alias = 'imported.' + port + '.' + action
      const entry = work.enabled.find((item) => item.endpoint === endpoint)
      const effect = action === write ? 'write' : 'read'
      assert.equal(entry.rule, 'forge/' + port + '#' + action)
      assert.deepEqual(entry.workflows, action === write ? [workflow] : [])
      assert.deepEqual(entry.aliases, [alias])
      assert.equal(entry.effect, effect)
      actions[alias] = effect
    }
  }

  const { activation, ...confirmed } = cli([...args, '--approve', preview.review])
  assert.deepEqual(confirmed, preview)
  assert.deepEqual(activation, {
    installation: review,
    blueprint: preview.blueprint,
    selections: preview.selections,
    review: preview.review,
  })
  return { activation, actions }
}
