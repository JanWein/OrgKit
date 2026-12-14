import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { intake } from '../core/intake.js'
import { read, sha, write } from '../core/io.js'
import { keygen, publicFingerprint, publish } from '../core/registry.js'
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

async function findBlueprint(page, dialog, response, design, preview, shots) {
  const section = dialog.getByRole('region', { name: 'Behavior checks' })
  const find = section.getByRole('button', { name: 'Find test blueprints' })
  const results = section.getByRole('region', { name: 'Test blueprints' })
  const candidates = section.locator('.harness-candidate')
  assert.equal(await results.count(), 0)
  const url = response.url()
  const request = { ...response.request().postDataJSON(), harnessOffset: 0 }
  async function search() {
    const [reply] = await Promise.all([page.waitForResponse(url), find.click()])
    assert.equal(reply.status(), 200)
    assert.equal(reply.request().method(), 'POST')
    assert.deepEqual(reply.request().postDataJSON(), request)
    return reply.json()
  }

  // Return a valid match for a different version. The current review must not use it.
  await page.route(
    url,
    async (route) => {
      const postData = { ...request, root: { ...request.root, version: '1.0.1' } }
      await route.fulfill({ response: await route.fetch({ postData }) })
    },
    { times: 1 },
  )
  const stale = await search()
  assert.notEqual(stale.review, design.review)
  assert.equal(stale.harnesses.candidates.length, 1)
  await section.getByRole('alert').filter({ hasText: 'The design review changed' }).waitFor()
  assert.equal(await candidates.count(), 0)

  const { harnesses, ...review } = await search()
  assert.deepEqual(review, design)
  const { sha256, signer } = preview.releases.find((item) => item.name === preview.root)
  assert.deepEqual(harnesses, {
    offset: 0,
    nextOffset: null,
    candidates: [
      {
        ref: preview.root,
        sha256,
        signer,
        pinned: false,
        providers: ['readers/gitea', 'readers/nextcloud'],
        resources: 2,
        tests: design.checklist.outputs.map((output) => ({
          component: output.component,
          port: output.port,
          contract: output.contract,
          export: output.exports[0],
          fixtures: output.fixtures,
          caseCount: output.caseCount,
          readActions: output.readActions,
        })),
      },
    ],
  })
  await results.getByText('Page 1 · 1 match', { exact: true }).waitFor()
  assert.equal(await section.getByRole('alert').count(), 0)
  assert.equal(await candidates.count(), 1)
  for (const name of ['Previous page', 'Next page'])
    assert.ok(await results.getByRole('button', { name }).isDisabled())
  const summary = candidates.locator('summary')
  assert.ok((await summary.innerText()).includes(preview.root))
  assert.ok((await summary.innerText()).includes('Local pins needed'))
  await summary.click()
  const text = await candidates.innerText()
  assert.ok(text.includes(sha256))
  assert.ok(text.includes(signer))
  assert.ok(text.includes('orgkit find-harnesses draft.json ' + preview.root))
  const tests = candidates.locator('.harness-test')
  assert.equal(await tests.count(), 2)
  for (const [i, test] of harnesses.candidates[0].tests.entries()) {
    const row = tests.nth(i)
    assert.ok((await row.innerText()).includes(test.component))
    assert.equal(await row.locator('dt:text-is("Export name") + dd').innerText(), test.export)
    assert.equal(await row.locator('dt:text-is("Test values") + dd').innerText(), 'reported')
  }
  for (const width of [1024, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 760 : 900 })
    for (const element of [dialog, dialog.locator('.body'), section, results, candidates])
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await results.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await shots(width === 320 ? 'intake-harnesses-mobile' : 'intake-harnesses')
  }
  assert.ok(await dialog.getByRole('button', { name: 'Download release' }).isDisabled())
  await page.setViewportSize({ width: 1440, height: 900 })
}

// Add two pages of Gitea-only test blueprints to a separate local policy. The signed
// operations/tools release on page three also covers Nextcloud.
async function selectionCatalog(base, original) {
  const { publicKey, privateKey } = await keygen(resolve(base, 'checks'))
  const location = resolve(base, 'registry-checks')
  const snapshot = {}
  for (let i = 0; i < 16; i++) {
    const manifest = {
      apiVersion: 'orgkit/v1',
      kind: 'Blueprint',
      name: 'checks/gitea-' + String(i).padStart(2, '0'),
      version: '1.0.0',
      title: 'Git version check',
      nodes: { reader: { use: 'readers/gitea@1.0.0' } },
      provides: { version: 'inventory/version@1.0.0' },
      exports: { version: 'reader.data' },
    }
    const entry = await publish(manifest, location, privateKey)
    snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  const checks = {
    publicKey,
    fingerprint: publicFingerprint(await readFile(publicKey)),
    location,
    snapshot,
  }
  const catalog = { ...original, sources: { ...original.sources, checks } }
  const policy = resolve(base, 'catalog', 'selection-policy.json')
  await write(policy, catalog)
  return { policy, catalog, refs: Object.keys(snapshot) }
}

async function selectBlueprints(base, page, click, shots, root, state, original) {
  const { policy, catalog, refs } = await selectionCatalog(base, original)
  const draft = await read(root)
  const both = draft.nodes.imported.use
  const all = [...refs, both]
  const dialog = page.getByRole('dialog')
  const results = dialog.getByRole('region', { name: 'Test blueprints' })
  const coverage = results.getByRole('region', { name: 'Test coverage' })
  const add = (ref) => results.getByRole('button', { name: 'Add ' + ref, exact: true })
  const remove = (ref) => coverage.getByRole('button', { name: 'Remove ' + ref, exact: true })
  const command = coverage.locator('code').filter({ hasText: 'orgkit prepare-checks' })
  const assignments = coverage.locator('.coverage-assignment')
  const overlaps = coverage.locator('.coverage-overlap')
  const gaps = coverage.locator('.coverage-gap')
  const server = await serve({ policy, root, state })
  const url = 'http://127.0.0.1:' + server.address().port
  const posts = []
  function observe(req) {
    if (req.method() === 'POST' && req.url().startsWith(url + '/api/'))
      posts.push(new URL(req.url()).pathname)
  }
  let searches = 0
  async function search(action, offset) {
    const [response] = await Promise.all([page.waitForResponse(url + '/api/design'), click(action)])
    searches++
    assert.equal(response.status(), 200)
    assert.deepEqual(response.request().postDataJSON(), {
      root: draft,
      includeChecks: true,
      harnessOffset: offset,
    })
    const { harnesses } = await response.json()
    const expected = all.slice(offset, offset + 8)
    assert.deepEqual(
      harnesses.candidates.map((item) => item.ref),
      expected,
    )
    await add(expected[0]).waitFor()
  }
  async function selection(selected, covered) {
    const label = covered + ' of 2 outputs covered · ' + selected.length + ' of 16 selected'
    assert.equal(await coverage.getByRole('status').innerText(), label)
    assert.deepEqual(await coverage.locator('ol b').allTextContents(), selected)
    assert.equal(await assignments.count(), covered)
    assert.equal(await gaps.count(), 2 - covered)
    if (!selected.length) return assert.equal(await command.count(), 0)
    assert.equal(
      await command.textContent(),
      'orgkit prepare-checks draft.json ' +
        selected.join(' ') +
        ' --policy policy.json --releases bindings.json',
    )
  }
  async function fits(capture = false) {
    for (const width of [1024, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 760 : 900 })
      for (const element of [dialog, dialog.locator('.body'), results, coverage, command])
        assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
      if (capture) {
        await coverage.evaluate((el) => el.scrollIntoView({ block: 'start' }))
        await shots(width === 320 ? 'intake-coverage-mobile' : 'intake-coverage')
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  try {
    page.on('request', observe)
    await page.goto(url)
    await click('Prepare design')
    await click('Review design')
    await dialog.getByRole('button', { name: 'Find test blueprints' }).waitFor()
    await search('Find test blueprints', 0)
    await selection([], 0)
    const first = refs[0]
    await add(first).click()
    assert.ok(await add(first).isDisabled())
    await selection([first], 1)
    assert.ok((await gaps.innerText()).includes('readers/nextcloud@1.0.0'))
    await search('Next page', 8)
    await search('Next page', 16)
    await add(both).click()
    await selection([first, both], 2)
    const git = assignments.filter({ hasText: 'readers/gitea@1.0.0' })
    const cloud = assignments.filter({ hasText: 'readers/nextcloud@1.0.0' })
    assert.ok((await git.innerText()).includes(first + ' → version'))
    assert.ok((await cloud.innerText()).includes(both + ' → nextcloud'))
    const overlap = await overlaps.innerText()
    for (const text of ['readers/gitea@1.0.0', first, both]) assert.ok(overlap.includes(text))
    await click('View coverage')
    const heading = coverage.getByRole('heading', { name: 'Test coverage' })
    assert.ok(await heading.evaluate((el) => document.activeElement === el))
    await fits(true)
    await remove(first).click()
    await selection([both], 2)
    assert.ok((await git.innerText()).includes(both + ' → gitea'))
    assert.equal(await overlaps.count(), 0)
    await remove(both).click()
    await selection([], 0)

    // Choose the second page first. The command must preserve the user's order.
    await search('Previous page', 8)
    for (const ref of refs.slice(8)) await add(ref).click()
    await search('Previous page', 0)
    for (const ref of refs.slice(0, 8)) await add(ref).click()
    const ordered = [...refs.slice(8), ...refs.slice(0, 8)]
    await selection(ordered, 1)
    assert.deepEqual(await coverage.locator('.coverage-unused').allTextContents(), ordered.slice(1))
    assert.ok((await git.innerText()).includes(ordered[0]))
    await fits()
    await search('Next page', 8)
    await search('Next page', 16)
    assert.ok(await add(both).isDisabled())
    await remove(ordered[0]).click()
    await add(both).click()
    await selection([...ordered.slice(1), both], 2)
    assert.ok((await git.innerText()).includes(ordered[1]))
    assert.ok(await dialog.getByRole('button', { name: 'Download release' }).isDisabled())

    // Simulate withdrawal of a chosen blueprint on its page. No obsolete command may survive.
    await page.route(
      url + '/api/design',
      async (route) => {
        const current = await (await route.fetch()).json()
        current.harnesses.candidates = current.harnesses.candidates.filter(
          (item) => item.ref !== ordered[1],
        )
        await route.fulfill({ json: current })
      },
      { times: 1 },
    )
    await click('Previous page')
    searches++
    await dialog.getByRole('alert').filter({ hasText: 'The test blueprint changed' }).waitFor()
    assert.equal(await dialog.locator('code').filter({ hasText: 'orgkit prepare-checks' }).count(), 0)
    await search('Find test blueprints', 0)
    await selection([], 0)
    await click('Close')
    assert.deepEqual(posts, Array(1 + searches).fill('/api/design'))
    assert.deepEqual(await read(policy), catalog)
    assert.equal(existsSync(state), false)
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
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
    assert.equal(capabilities.canFindHarnesses, true)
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
    assert.ok(!Object.hasOwn(design, 'harnesses'))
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
    assert.deepEqual(posts, ['/api/design'])
    await findBlueprint(page, dialog, response, design, preview, shots)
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
    assert.deepEqual(posts, ['/api/design', '/api/design', '/api/design'])
    assert.deepEqual(await read(policy), before)
    assert.equal(existsSync(state), false)
    console.log('Studio exported two checks and the unchanged four-pin design without deployment grants')
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
  await selectBlueprints(base, page, click, shots, root, state, before)
  assert.deepEqual(await read(policy), before)
  assert.deepEqual(await read(root), draft)
}
