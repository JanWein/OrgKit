import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { read, sha, write } from '../core/io.js'
import { checkReview } from '../core/pins.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { starter } from '../core/starter.js'
import { serve } from '../core/studio.js'
import { unpackBlueprint } from '../core/transfer.js'

// Import real signed packages but install no adapters. An author must be able to
// share the design without turning an execution error into a deployment approval.
export async function browserDesign(base, page, click, shots) {
  await mkdir(base, { recursive: true })
  const sample = (name) => resolve('examples/project-transfer/sample', name)
  const digest = (await readFile(sample('SHA256.txt'), 'utf8')).trim()
  const args = [sample('trust.json'), sample('review.json'), resolve(base, 'catalog'), digest]
  const preview = await unpackBlueprint(...args)
  assert.equal(preview.root, 'lab/review@1.0.0')
  const { output: imported } = await unpackBlueprint(...args, preview.review)
  const before = await read(imported)
  assert.deepEqual(before.providers, {})
  const { manifest: root } = await starter(
    'blueprint',
    'workshop/engineering',
    resolve(base, 'starter'),
    imported,
    preview.root,
  )
  const draft = { ...(await read(root)), title: 'Engineering review' }
  // Seven local versions plus the two transferred blueprints span two search pages.
  // All reference the same contracts without suites. Keep the imported policy intact.
  const { publicKey, privateKey } = await keygen(resolve(base, 'pages'))
  const location = resolve(base, 'registry-pages')
  const snapshot = {}
  for (let i = 0; i < 7; i++) {
    const manifest = {
      ...draft,
      name: 'pages/engineering',
      title: 'Archived project',
      version: '1.0.' + i,
    }
    const entry = await publish(manifest, location, privateKey)
    snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  before.sources.pages = {
    publicKey,
    fingerprint: publicFingerprint(await readFile(publicKey)),
    location,
    snapshot,
  }
  const policy = resolve(base, 'catalog', 'paged-policy.json')
  await write(policy, before)
  const state = resolve(base, 'state')
  const server = await serve({ policy, root, state })
  const url = 'http://127.0.0.1:' + server.address().port
  const requests = []
  function observe(request) {
    const path = new URL(request.url()).pathname
    if (['/api/prepare', '/api/plan', '/api/design', '/api/apply'].includes(path)) requests.push(path)
  }
  async function open(authoring) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === url + '/api/workspace'),
      page.goto(url),
    ])
    assert.equal((await response.json()).authoring, authoring)
  }
  async function legacyWorkspace(authoring, checks) {
    await page.route(
      url + '/api/workspace',
      async (route) => {
        const workspace = await (await route.fetch()).json()
        delete workspace.canFindHarnesses
        if (!checks) delete workspace.canPlanChecks
        await route.fulfill({ json: workspace })
      },
      { times: 1 },
    )
    await open(authoring)
  }
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const plan = dialog.getByRole('radio', { name: 'Deployment plan', exact: true })
  const design = dialog.getByRole('radio', { name: 'Design only', exact: true })
  const confirm = dialog.getByLabel('I checked the release for confidential data.')
  async function fits() {
    for (const element of [dialog, dialog.locator('.body')])
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function edit(blueprint) {
    await click('Code')
    await dialog.getByRole('textbox', { name: 'Blueprint JSON' }).fill(JSON.stringify(blueprint))
    await click('Update canvas')
    await dialog.waitFor({ state: 'hidden' })
  }
  async function repeatedPackages() {
    // Same title, publisher and version. Only the local ID distinguishes each instance.
    const ids = ['source', 'qa', 'project-' + 'w'.repeat(39) + 'z']
    const title = 'Vom Commit zur Teamnachricht'
    const instance = (id) => page.locator('.react-flow__node[data-id="' + id + '"]')
    const nodes = Object.fromEntries(ids.map((id) => [id, { use: preview.root }]))
    await edit({ ...draft, nodes })
    async function visibleID(container, id) {
      const label = container.locator('.node-id')
      await label.waitFor()
      assert.equal(await label.textContent(), id)
      assert.ok(
        await label.evaluate(
          (el) =>
            el.clientWidth > 0 && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
        ),
      )
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      const cards = page.locator('.react-flow__node .node-card')
      await cards.nth(2).waitFor()
      assert.equal(await cards.count(), ids.length)
      for (const id of ids) {
        const card = instance(id).locator('.node-card')
        await visibleID(card, id)
        assert.equal(await instance(id).getAttribute('aria-label'), id + ' · ' + title)
        assert.equal(await card.locator('.node-head strong').textContent(), title)
        assert.match(await card.locator('.node-head small').textContent(), /lab.*v1\.0\.0/)
      }
      await shots('design-instances-' + width)
      for (const id of ids) {
        await instance(id).locator('.node-id').click()
        await visibleID(page.locator('.inspector'), id)
        if (id === ids.at(-1)) await shots('design-instance-inspector-' + width)
        await click('Close inspector')
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  async function review(version, includeChecks = true) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/design')),
      click('Review design'),
    ])
    assert.equal(response.status(), 200)
    const request = response.request()
    assert.equal(request.method(), 'POST')
    assert.ok(!(await request.allHeaders()).authorization)
    const body = { root: { ...draft, version } }
    if (includeChecks) body.includeChecks = true
    assert.deepEqual(request.postDataJSON(), body)
    const result = await response.json()
    assert.ok(!Object.hasOwn(result, 'harnesses'))
    assert.ok(!Object.hasOwn(result, 'parentPorts'))
    assert.equal(result.scope, 'design')
    assert.equal(result.published, false)
    assert.equal(result.dependencies, 10)
    assert.equal(result.resources.length, 4)
    assert.equal(result.workflows.length, 2)
    assert.ok(result.workflows.every((w) => w.approval))
    assert.deepEqual(result.parameters, [])
    for (const label of ['Design review', 'Required inputs', 'Resources and providers', 'Workflows'])
      await dialog.getByText(label, { exact: true }).waitFor()
    const text = await dialog.innerText()
    for (const { provider } of result.resources) assert.ok(text.includes(provider), provider)
    for (const { on, invoke } of result.workflows) assert.ok(text.includes(on + ' → ' + invoke), invoke)
    const section = dialog.getByRole('region', { name: 'Behavior checks' })
    const template = button('Download checks template')
    if (includeChecks) {
      // These signed contracts have no test suites. Their pinned release is still exportable.
      assert.equal(result.checklist.outputs.length, 4)
      assert.ok(result.checklist.outputs.every((output) => output.status === 'missing-suite'))
      assert.equal(
        await section.locator('.check-output summary').filter({ hasText: 'Missing suite' }).count(),
        4,
      )
      assert.ok(await template.isDisabled())
    } else {
      assert.ok(!Object.hasOwn(result, 'checklist'))
      assert.equal(await section.count(), 0)
      assert.equal(await template.count(), 0)
    }
    const command = dialog.locator('code').filter({ hasText: 'orgkit publish' })
    assert.ok((await command.textContent()).endsWith(result.review))
    assert.ok(!(await confirm.isChecked()))
    assert.ok(await button('Download release').isDisabled())
    await fits()
    return result
  }
  async function reviewPart() {
    const ticket = 'forge/tickets@1.0.0'
    const { manifest } = await starter(
      'blueprint',
      'workshop/tickets',
      resolve(base, 'part'),
      policy,
      ticket,
    )
    const part = await read(manifest)
    // Let the author choose the parent connection. The release keeps the requested range.
    const request = 'forge/revision@^1.0.0'
    const ref = 'forge/revision@1.0.0'
    part.requires.head = request
    const unbound = structuredClone(part)
    delete unbound.nodes.source.bindings
    await edit(unbound)
    await page.locator('[data-id="source"] .node-head').click()
    const head = page.getByRole('combobox', { name: 'Head', exact: true })
    await head.selectOption({ label: 'Parent · $parent.head' })
    assert.equal(await head.inputValue(), '$parent.head')
    await click('Prepare design')
    assert.ok(await design.isChecked())
    assert.ok(await plan.isDisabled())
    await dialog.getByText(/cannot be deployed on its own/).waitFor()

    // An older server that omits the parent preview must not enable an export.
    const endpoint = url + '/api/design'
    await page.route(
      endpoint,
      async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        delete json.parentPorts
        await route.fulfill({ response, json })
      },
      { times: 1 },
    )
    await click('Review blueprint part')
    await dialog
      .getByRole('alert')
      .filter({ hasText: /required parent port/ })
      .waitFor()
    assert.equal(await button('Download release').count(), 0)

    const [response] = await Promise.all([
      page.waitForResponse(endpoint),
      click('Review blueprint part'),
    ])
    assert.equal(response.status(), 200)
    assert.deepEqual(response.request().postDataJSON(), { root: part, part: true })
    const result = await response.json()
    const { packages } = await openCatalog(policy)
    const { sha256, signer } = packages.get(ref)
    assert.deepEqual(result.parentPorts, { head: { request, ref, sha256, signer } })
    assert.ok(!Object.hasOwn(result, 'checklist') && !Object.hasOwn(result, 'harnesses'))
    const ports = dialog.getByRole('region', { name: 'Required parent ports' })
    await ports.getByText('Preview identity for head').click()
    const text = await ports.innerText()
    for (const value of ['$parent.head', request, ref, sha256, signer, 'cannot be deployed on its own'])
      assert.ok(text.includes(value), value)
    assert.equal(await dialog.getByRole('region', { name: 'Behavior checks' }).count(), 0)
    await dialog.getByText('Ports and bindings').click()
    await dialog.getByText('head → $parent.head · ' + ref).waitFor()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await fits()
      await ports.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await shots(width === 390 ? 'design-part-mobile' : 'design-part')
    }

    assert.ok(await button('Download release').isDisabled())
    await confirm.check()
    const [download] = await Promise.all([page.waitForEvent('download'), click('Download release')])
    try {
      assert.equal(download.suggestedFilename(), 'tickets-1.0.0.json')
      const bytes = await readFile(await download.path())
      assert.equal(sha(bytes), result.review)
      const copy = JSON.parse(bytes)
      assert.deepEqual(copy, result.manifest)
      checkReview(copy, result.review)
      const { metadata, ...draft } = copy
      assert.deepEqual(draft, part)
      const pins = metadata['orgkit.dependencies'].selections
      assert.deepEqual(Object.keys(pins).sort(), ['forge/queue@1.0.0', ticket])
    } finally {
      await download.delete()
    }
    await click('Close')
    await page.setViewportSize({ width: 1440, height: 900 })
    assert.deepEqual(requests.splice(0), ['/api/design', '/api/design'])
  }
  async function emptySearch(design, action, offset, nextOffset) {
    const [response] = await Promise.all([page.waitForResponse(url + '/api/design'), click(action)])
    assert.equal(response.status(), 200)
    // Repeat the submitted draft, including the edited version, without substituting the pinned manifest.
    assert.deepEqual(response.request().postDataJSON(), {
      root: { ...draft, version: '1.0.1' },
      includeChecks: true,
      harnessOffset: offset,
    })
    const result = await response.json()
    assert.equal(result.review, design.review)
    assert.deepEqual(result.harnesses, { offset, nextOffset, candidates: [] })
    const region = dialog.getByRole('region', { name: 'Test blueprints' })
    const title = 'Page ' + (offset / 8 + 1) + ' · No matches on this page'
    await region.getByText(title, { exact: true }).waitFor()
    const coverage = region.getByRole('region', { name: 'Test coverage' })
    assert.equal(await coverage.locator('.coverage-gap').filter({ hasText: 'Missing suite' }).count(), 4)
    assert.equal(await coverage.locator('code').count(), 0)
    assert.equal(await button('Previous page').isDisabled(), offset === 0)
    assert.equal(await button('Next page').isDisabled(), nextOffset === null)
    assert.ok(await button('Download checks template').isDisabled())
    assert.ok(await button('Download release').isDisabled())
    await fits()
  }
  try {
    page.on('request', observe)
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(true)
    await page.getByText('Design only', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Deploy', exact: true }).count(), 0)
    await repeatedPackages()
    await reviewPart()
    await edit(draft)
    await page.getByText('Design only', { exact: true }).waitFor()
    await click(draft.title)
    await click('Prepare release')
    assert.ok(await plan.isChecked())
    await click('Cancel')
    await shots('design-authoring')
    await page.setViewportSize({ width: 390, height: 844 })
    await shots('design-authoring-mobile')
    await click('Design only')
    assert.ok(await design.isChecked())
    await click('Cancel')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('Prepare design')
    assert.ok(await design.isChecked())
    assert.deepEqual(requests, [])
    await shots('design-only')
    const first = await review(draft.version)
    await shots('design-review')
    await confirm.check()
    await click('Back')
    await page.setViewportSize({ width: 390, height: 844 })
    await dialog.getByLabel('Release version').fill('1.0.1')
    await fits()
    const next = await review('1.0.1')
    assert.notEqual(next.review, first.review)
    const tracker = dialog.locator('.design-row').filter({
      has: page.getByText('source/desk/tracker', { exact: true }),
    })
    await tracker.getByText('Ports and bindings').click()
    await tracker.getByText('head → source/repo.head · forge/revision@1.0.0').waitFor()
    await fits()
    await shots('design-review-mobile')
    await emptySearch(next, 'Find test blueprints', 0, 8)
    await emptySearch(next, 'Next page', 8, null)
    await emptySearch(next, 'Previous page', 0, 8)
    await confirm.check()
    const saved = page.waitForEvent('download')
    await click('Download release')
    const download = await saved
    try {
      assert.equal(download.suggestedFilename(), 'engineering-1.0.1.json')
      const bytes = await readFile(await download.path())
      assert.equal(sha(bytes), next.review)
      const copy = JSON.parse(bytes)
      assert.deepEqual(copy, next.manifest)
      checkReview(copy, next.review)
      const { packages } = await openCatalog(policy)
      const pins = copy.metadata['orgkit.dependencies'].selections
      assert.equal(Object.keys(pins).length, next.dependencies)
      for (const [ref, record] of packages) {
        const { manifest, sha256, signer } = record
        if (manifest.kind === 'Adapter' || Object.hasOwn(snapshot, ref))
          assert.ok(!Object.hasOwn(pins, ref))
        else assert.deepEqual(pins[ref], { version: manifest.version, sha256, signer })
      }
    } finally {
      await download.delete()
    }
    await click('Close')
    assert.deepEqual(requests, Array(5).fill('/api/design'))
    assert.deepEqual(await read(policy), before)
    assert.equal(existsSync(state), false)

    // Servers offering checklists without blueprint discovery still support normal design review.
    await legacyWorkspace(true, true)
    await click('Prepare design')
    assert.equal((await review(draft.version)).review, first.review)
    assert.equal(await button('Find test blueprints').count(), 0)
    await click('Close')

    // An unrelated grant restores the regular workspace but cannot authorize Git.
    const file = resolve('examples/external/portable.mjs')
    const grant = {
      runner: 'node',
      file,
      sha256: sha(await readFile(file)),
      packages: ['north/portable'],
    }
    const configured = { ...before, providers: { 'north/local': grant } }
    await write(policy, configured)
    // An older server advertises design review without the optional checks extension.
    await legacyWorkspace(false, false)
    await page.getByText('Review issue').waitFor()
    await click(draft.title)
    await click('Prepare release')
    await click('Review release')
    await dialog
      .getByRole('alert')
      .filter({ hasText: /Provider denied/ })
      .waitFor()
    assert.ok(await plan.isChecked())
    await design.check()
    await click('Cancel')
    await click('Deploy')
    assert.ok(await button('Confirm deployment').isDisabled())
    await shots('design-denied-mobile')
    await click('Prepare design only')
    assert.ok(await design.isChecked())
    assert.equal(await dialog.getByLabel('Release version').inputValue(), draft.version)
    await fits()
    assert.equal((await review(draft.version, false)).review, first.review)
    assert.equal(await button('Find test blueprints').count(), 0)
    await click('Close')
    assert.deepEqual(await read(policy), configured)
    assert.equal(existsSync(state), false)
    console.log('Studio exported a design with verified dependency pins and no provider grants')
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
}
