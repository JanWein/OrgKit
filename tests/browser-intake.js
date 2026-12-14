import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { intake } from '../core/intake.js'
import { read, sha, write } from '../core/io.js'
import { serve } from '../core/studio.js'

async function reviewChecks(page, dialog, design, click, shots) {
  const { checklist } = design
  assert.equal(checklist.scope, 'evidence-checklist')
  assert.equal(checklist.blueprint, design.review)
  assert.equal(checklist.resources, 2)
  assert.equal(checklist.expected, 2)
  assert.equal(checklist.matched, 0)
  assert.equal(checklist.executed, false)
  assert.equal(checklist.complete, false)
  assert.deepEqual(checklist.untestable, [])
  const section = dialog.getByRole('region', { name: 'Behavior checks' })
  await section.getByRole('heading', { name: 'Behavior checks' }).waitFor()
  const rows = section.locator('.check-output')
  assert.equal(await rows.count(), 2)
  assert.equal(checklist.outputs.length, 2)
  // Both readers provide "data". Only their blueprint exports distinguish the harness ports.
  const ports = ['gitea', 'nextcloud']
  for (const [i, port] of ports.entries()) {
    const component = 'readers/' + port + '@1.0.0'
    const { suite, ...output } = checklist.outputs[i]
    assert.match(suite, /^[0-9a-f]{64}$/)
    assert.deepEqual(output, {
      component,
      provider: 'readers/' + port,
      port: 'data',
      contract: 'inventory/version@1.0.0',
      instances: [i === 0 ? 'imported/gitservice' : 'imported/cloud'],
      exports: [port],
      status: 'pending',
      caseCount: 1,
      fixtures: ['reported'],
      readActions: [],
      writeActions: [],
    })
    const row = rows.nth(i)
    const summary = row.locator('summary')
    const text = await summary.innerText()
    assert.ok(text.includes(component))
    assert.match(text, /\bdata\b/)
    assert.match(text, /1 case\b/)
    assert.ok(text.includes('Evidence needed'))
    await summary.click()
    assert.equal(await row.locator('dt:text-is("Export names") + dd').innerText(), port)
    assert.equal(await row.locator('dt:text-is("Test values") + dd').innerText(), 'reported')
    if (i === 0) await summary.click()
  }
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 760 : 900 })
    for (const element of [dialog, dialog.locator('.body'), section, rows.first(), rows.last()])
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await section.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shots(width === 320 ? 'intake-checks-mobile' : 'intake-checks')
  }
  const release = dialog.getByRole('button', { name: 'Download release' })
  assert.ok(await release.isDisabled())
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    click('Download checks template'),
  ])
  try {
    assert.equal(template.suggestedFilename(), 'checks-template.json')
    assert.deepEqual(JSON.parse(await readFile(await template.path())), {
      apiVersion: 'orgkit/install-checks-v1',
      checks: ports.map((port) => ({
        harness: '',
        port,
        fixtures: '',
        evidence: '',
        publicKey: '',
        reviewer: '',
        review: '',
      })),
    })
  } finally {
    await template.delete()
  }
  assert.ok(await release.isDisabled())
  await page.setViewportSize({ width: 1440, height: 900 })
}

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
    const capabilities = await workspace.json()
    assert.equal(capabilities.authoring, true)
    assert.equal(capabilities.canPlanChecks, true)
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
    assert.deepEqual(response.request().postDataJSON(), { root: draft, includeChecks: true })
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
    await reviewChecks(page, dialog, design, click, shots)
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
    console.log('Studio exported two checks and the unchanged four-pin design without deployment grants')
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
}
