// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { designBlueprint } from '../core/closure.js'
import { compose } from '../core/compose.js'
import { pretty, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { configure, validateManifest } from '../core/schema.js'
import { projects } from '../examples/projects/setup.mjs'
import { projectTemplates, reusableTemplates, variants } from '../examples/projects/templates.mjs'
import { scratch } from './support.js'

test('all 16 original project releases and their four desks retain their published bytes', async () => {
  const signed = new Map()
  for (const variant of variants) {
    const { root, desk } = await projectTemplates(variant)
    for (const manifest of desk ? [root, desk] : [root]) {
      const ref = manifest.name + '@' + manifest.version
      const digest = sha(pretty(manifest))
      if (signed.has(ref)) assert.equal(signed.get(ref), digest)
      signed.set(ref, digest)
    }
  }
  assert.equal(variants.length, 16)
  assert.equal(signed.size, 20)
  // Sorted [reference, manifest SHA-256] pairs from the signed v1.30.0 setup catalogs.
  assert.equal(
    sha(pretty([...signed].sort())),
    'e9bedb2f26f397ce41755c54e4f166dc527c378e56796d02cd02a248d2bcdde9',
  )
})

test('reusable project templates require the recipient code and retain both approvals', async () => {
  for (const variant of variants) {
    const { root, desk } = await reusableTemplates(variant)
    validateManifest(root)
    assert.equal(root.version, '1.1.0')
    assert.deepEqual(root.nodes.repo.inputs, { project: { $input: 'project' } })
    for (const project of [undefined, '', 'x'.repeat(49), 123])
      assert.throws(() => configure(root, project === undefined ? {} : { project }, 'project'), /inputs/)
    const values = { project: 'x'.repeat(48) }
    assert.deepEqual(configure(root, values, 'project'), values)
    assert.equal(root.workflows.review.approval, true)
    assert.equal(root.workflows.notify.approval, true)
    assert.equal(!!desk, variant.layout === 'engineering')
    if (desk) {
      validateManifest(desk)
      assert.equal(desk.version, root.version)
      assert.equal(root.nodes.desk.use, desk.name + '@' + desk.version)
    }
  }
  for (const field of ['layout', 'source', 'channel'])
    await assert.rejects(reusableTemplates({ ...variants[0], [field]: 'unknown' }), /Unknown project/)
})

test('one signed engineering release forwards separate project codes to two Git readers', async (t) => {
  const base = await scratch(t)
  const stack = resolve(base, 'stack')
  const connections = resolve(base, 'settings.json')
  await mkdir(resolve(base, 'checkout'))
  await write(connections, { layout: 'engineering', checkout: 'checkout' })
  await projects(stack, connections)
  const catalog = () => openCatalog(resolve(stack, 'publisher/policy.json'))
  const { root, desk } = await reusableTemplates({
    layout: 'engineering',
    source: 'git',
    channel: 'channel-log',
  })
  for (const draft of [desk, root]) {
    const { manifest } = designBlueprint(await catalog(), { root: draft, part: draft === desk })
    await publish(
      manifest,
      resolve(stack, 'publisher/registries/forge'),
      resolve(stack, 'publisher/keys/forge.key'),
    )
  }
  const use = root.name + '@' + root.version
  const company = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'team/company',
    version: '1.0.0',
    title: 'Two teams',
    nodes: {
      mobile: { use, inputs: { project: 'Mobile.1' } },
      web: { use, inputs: { project: 'Web_2' } },
    },
  }
  const received = await catalog()
  const { steps, workflows } = await compose(received, company)
  assert.deepEqual(
    steps.filter((s) => s.package === 'forge/git').map((s) => [s.id, s.inputs.project]),
    [
      ['mobile/repo', 'Mobile.1'],
      ['web/repo', 'Web_2'],
    ],
  )
  assert.equal(workflows.length, 4)
  assert.ok(workflows.every((item) => item.approval))
  delete company.nodes.web.inputs
  await assert.rejects(compose(received, company), /web inputs/)
})
