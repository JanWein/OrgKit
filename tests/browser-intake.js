import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { intake } from '../core/intake.js'
import { read, sha, write } from '../core/io.js'
import { serve } from '../core/studio.js'

// Use the three signed sample directories offline. Receiving adapter releases
// must not grant execution rights or cause Studio to plan a deployment.
export async function browserIntake(base, page, click, shots) {
  const sample = resolve('examples/public-catalog')
  const { fingerprints } = await read(resolve(sample, 'fingerprints.json'))
  const publishers = {}
  const indexes = {}
  for (const namespace of ['inventory', 'operations', 'readers']) {
    const location = resolve(sample, 'sample', namespace)
    publishers[namespace] = { fingerprint: fingerprints[namespace], location }
    indexes[namespace] = { file: resolve(location, 'listing.json') }
  }
  const request = {
    root: 'operations/tools@1.0.0',
    as: 'local/engineering@1.0.0',
    indexes: resolve(base, 'indexes.json'),
    anchors: resolve(base, 'anchors.json'),
    destination: resolve(base, 'catalog'),
  }
  await write(request.indexes, { apiVersion: 'orgkit/indexes-v1', indexes })
  await write(request.anchors, {
    apiVersion: 'orgkit/intake-v1',
    publishers,
    adapters: {
      'readers/gitea': 'readers/gitea-code@1.0.0',
      'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
    },
  })
  const preview = await intake(request)
  assert.equal(preview.ready, true)
  assert.equal(existsSync(request.destination), false)
  const { output: policy } = await intake({ ...request, review: preview.review })
  const root = resolve(request.destination, 'draft.json')
  const state = resolve(base, 'state')
  const before = await read(policy)
  assert.deepEqual(before.providers, {})
  const draft = await read(root)
  assert.deepEqual(draft.nodes, { imported: { use: request.root } })
  const server = await serve({ policy, root, state })
  const url = 'http://127.0.0.1:' + server.address().port
  const posts = []
  function observe(req) {
    if (req.method() === 'POST' && req.url().startsWith(url + '/api/'))
      posts.push(new URL(req.url()).pathname)
  }
  try {
    page.on('request', observe)
    await page.setViewportSize({ width: 1440, height: 900 })
    const [workspace] = await Promise.all([
      page.waitForResponse((r) => r.url() === url + '/api/workspace'),
      page.goto(url),
    ])
    assert.equal((await workspace.json()).authoring, true)
    await page.getByText('Design only', { exact: true }).waitFor()
    const node = page.locator('[data-id="imported"] .node-card')
    await node.getByText('Project software inventory', { exact: true }).waitFor()
    await shots('intake-draft')
    await click('Prepare design')
    const dialog = page.getByRole('dialog')
    assert.equal(await dialog.getByLabel('Publisher and name').inputValue(), 'local/engineering')
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === url + '/api/design'),
      click('Review design'),
    ])
    assert.equal(response.status(), 200)
    const design = await response.json()
    assert.equal(design.published, false)
    assert.equal(design.review, preview.draft.sha256)
    assert.deepEqual(design.manifest, draft)
    assert.equal(design.dependencies, 4)
    await dialog.getByText('Design review', { exact: true }).waitFor()
    const rows = dialog.locator('.design-row')
    assert.equal(await rows.count(), 2)
    for (const [id, provider] of [
      ['imported/cloud', 'readers/nextcloud'],
      ['imported/gitservice', 'readers/gitea'],
    ]) {
      const row = rows.filter({ has: page.getByText(id, { exact: true }) })
      await row.getByText('Provider · ' + provider, { exact: true }).waitFor()
    }
    await shots('intake-design')
    await dialog.getByLabel('I checked the release for confidential data.').check()
    const [download] = await Promise.all([page.waitForEvent('download'), click('Download release')])
    try {
      const bytes = await readFile(await download.path())
      assert.equal(sha(bytes), preview.draft.sha256)
      assert.deepEqual(bytes, await readFile(root))
      const pins = JSON.parse(bytes).metadata['orgkit.dependencies'].selections
      assert.equal(Object.keys(pins).length, 4)
      for (const { name, kind, sha256, signer } of preview.releases)
        if (kind !== 'Adapter') assert.deepEqual(pins[name], { version: '1.0.0', sha256, signer })
    } finally {
      await download.delete()
    }
    await click('Close')
    assert.deepEqual(posts, ['/api/design'])
    assert.deepEqual(await read(policy), before)
    assert.equal(existsSync(state), false)
    console.log('Studio exported the imported design with four pins and no deployment grants')
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
}
