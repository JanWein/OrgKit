import { chromium } from 'playwright-core'
import { unzipSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, mkdir, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { relative, resolve, sep } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { serve } from '../core/studio.js'
import { examples, demo } from '../core/setup.js'
import { launch } from './team.js'
import { officeStudio } from '../examples/office/setup.mjs'
import { projects } from '../examples/projects/setup.mjs'
import { launchOffice } from './office-stack.js'
import { browserShutdown } from './browser-fixture.js'
import { browserTransfer } from './browser-transfer.js'
import { browserRecovery } from './browser-recovery.js'
import { browserHistory } from './browser-history.js'
import { browserDesign } from './browser-design.js'
import { browserIntake } from './browser-intake.js'
import { browserUpdates } from './browser-updates.js'
import { browserPinnedUpdate } from './browser-pinned-update.js'
import { browserDestinations } from './browser-destinations.js'
import { browserDeliveryImpact } from './browser-delivery-impact.js'
import { browserActivation } from './browser-activation.js'
import { portfolioPage } from './browser-portfolio.js'
import { browserProjects } from './browser-projects.js'
import { browserPublishLayer } from './browser-publish-layer.js'
import { browserEditions } from './browser-editions.js'
import { profile } from '../core/ecosystem.js'
import { write, read, sha, pretty } from '../core/io.js'

// Log only fixed phase names, timings and Node resource counts. Request bodies,
// login details and page contents must stay out of CI diagnostics.
const started = performance.now()
let current = 'Studio setup'
let since = started
function phase(name) {
  const now = performance.now()
  console.log(
    `[ui] +${Math.round(now - started)}ms ${name} (after ${current} ${Math.round(now - since)}ms)`,
  )
  current = name
  since = now
}
// An unreferenced timer can also report leaked handles after the last test.
setInterval(() => {
  const elapsed = Math.round(performance.now() - since)
  if (elapsed < 30000) return
  const resources = {}
  for (const type of process.getActiveResourcesInfo()) resources[type] = (resources[type] || 0) + 1
  console.log(`[ui] waiting ${elapsed}ms in ${current}`, resources)
}, 30000).unref()

// Preserve the original assertion even when a shutdown step also fails.
async function fixture(cleanup, run) {
  const errors = []
  try {
    await run()
  } catch (error) {
    errors.push(error)
  }
  for (const [name, close] of Object.entries(cleanup)) {
    phase(name)
    try {
      await close()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length > 1) throw new AggregateError(errors, 'Browser test and cleanup errors')
  if (errors.length) throw errors[0]
}

// Isolate the browser clock so the rest of the workflow uses real time.
async function checkFitDuringConnection(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  try {
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.clock.install()
    await page.goto(url)
    await page.getByText('Blueprint valid').waitFor()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const source = page.locator('[data-nodeid="sales"][data-handleid="out-contacts"]')
    const target = page.locator('[data-nodeid="audience"][data-handleid="in-source"]')
    const center = async () => {
      const box = await target.boundingBox()
      assert.ok(box)
      return box.x + box.width / 2
    }
    const finishFit = async () => {
      // Give React a turn to commit between the delayed fit and the animation.
      await page.clock.runFor(250)
      await target.waitFor()
      await page.clock.runFor(250)
    }
    await button('Close inspector').click()
    await button('Open inspector').waitFor()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await finishFit()

    // Press before the canvas can refit to the narrower inspector layout.
    await page.locator('[data-id="audience"] .node-head').click()
    await button('Close inspector').waitFor()
    await source.hover()
    const before = await center()
    await page.mouse.down()
    try {
      await finishFit()
      assert.ok(Math.abs((await center()) - before) < 2, 'The target moved during the port press')
    } finally {
      await page.mouse.up()
    }
    await button('Fit canvas').click()
    await finishFit()
    assert.ok(Math.abs((await center()) - before) > 20, 'Explicit Fit did not move the target')
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

const base = await mkdtemp(resolve(tmpdir(), 'orgkit-browser-'))
const { policy } = await demo(base)
const indexes = resolve(base, 'indexes.json')
await write(indexes, {
  apiVersion: 'orgkit/indexes-v1',
  indexes: { community: { file: 'catalog.json' } },
})
const server = await serve({
  policy,
  indexes,
  state: resolve(base, 'state'),
  root: resolve(examples, 'onboarding.json'),
})
const closeStudio = browserShutdown(server, 'Studio')
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && existsSync(p))
let browser
const cleanup = {
  'Chromium shutdown': () => browser?.close(),
  'Studio shutdown': closeStudio,
  'Temporary files': () => rm(base, { recursive: true, force: true }),
}
await fixture(cleanup, async () => {
  phase('Chromium startup')
  assert(executablePath, 'Set CHROME_PATH to a Chromium browser executable')
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  const rejected = []
  page.on('response', (response) => {
    if (response.status() >= 400) rejected.push([new URL(response.url()).pathname, response.status()])
  })
  page.setDefaultTimeout(15000)
  const open = () => page.goto('http://127.0.0.1:' + server.address().port)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const shots = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await mkdir(process.env.SCREENSHOTS, { recursive: true })
    await page.waitForTimeout(500)
    await page.screenshot({ path: resolve(process.env.SCREENSHOTS, name + '.png') })
  }
  async function exportAdapter(title, from, port, language) {
    const name = 'partner/contacts'
    const before = await readFile(policy)
    await click('3 verified sources')
    await page.locator('.registry').getByText(title, { exact: true }).click()
    await click('Create adapter')
    const modal = page.getByRole('dialog', { name: 'Create adapter' })
    const field = modal.getByLabel('Publisher and name')
    await field.fill('atlas/contact-list')
    assert.ok(await button('Download ZIP').isDisabled())
    await field.fill(name)
    const radio = modal.getByRole('radio', { name: language === 'node' ? 'Node.js' : 'Python' })
    await radio.check()
    await modal.getByText(from, { exact: true }).waitFor()
    await modal.getByText(port + '.search', { exact: true }).waitFor()
    await shots('adapter-' + language)
    const saved = page.waitForEvent('download')
    await click('Download ZIP')
    const download = await saved
    assert.equal(download.suggestedFilename(), 'partner-contacts-' + language + '.zip')
    const archive = unzipSync(await readFile(await download.path()))
    await download.delete()
    for (const element of [modal, modal.locator('.body')]) {
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    await click('Close')
    await modal.waitFor({ state: 'hidden' })
    assert.deepEqual(await readFile(policy), before)

    // Compare every file with the same signed release via the CLI, without extracting the ZIP.
    const folder = resolve(base, 'cli-' + language)
    const args = [
      'bin/orgkit.js',
      'starter',
      'adapter',
      name,
      folder,
      '--policy',
      policy,
      '--from',
      from,
      '--language',
      language,
    ]
    execFileSync(process.execPath, args, { windowsHide: true, timeout: 15000 })
    const files = await readdir(folder, { recursive: true, withFileTypes: true })
    const expected = {}
    for (const entry of files.filter((item) => item.isFile())) {
      const file = resolve(entry.parentPath, entry.name)
      const path = relative(folder, file).split(sep).join('/')
      expected['orgkit-adapter/' + path] = await readFile(file)
    }
    assert.deepEqual(Object.keys(archive).sort(), Object.keys(expected).sort())
    for (const [path, bytes] of Object.entries(expected)) {
      assert.deepEqual(Buffer.from(archive[path]), bytes, path)
    }
  }
  phase('Studio workflows')
  await open()
  await page.getByText('Blueprint valid').waitFor()
  // React Flow measures node handles and paints the wires after graph validation.
  const checkConnections = async () => {
    const edges = page.locator('.react-flow__edge')
    await edges.nth(2).waitFor({ state: 'visible' })
    assert.equal(await edges.count(), 3)
  }
  await checkConnections()
  await shots('studio')
  await exportAdapter('Contact list', 'atlas/contact-list@1.0.0', 'contacts', 'node')
  const details = resolve(base, 'details.json')
  await write(details, {
    owner: 'Atlas example',
    namespace: 'atlas',
    source: 'https://example.org/atlas',
    license: 'MIT',
    location: 'https://example.org/atlas',
    expires: '2099-01-01T00:00:00Z',
  })
  const publisher = await profile(policy, details, resolve(base, 'keys/atlas.key'))
  await write(
    resolve(base, 'catalog.json'),
    await profile(policy, details, resolve(base, 'keys/atlas.key'), true),
  )
  await click('3 verified sources')
  await page.getByText('Compare independent publishers').click()
  await page.getByLabel('Publisher directory').setInputFiles({
    name: 'index.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([publisher, { ...publisher, signature: 'invalid' }])),
  })
  await page.getByLabel('Search publisher offers').fill('atlas/contacts')
  await page.getByText('3 matches · 1 invalid profile · No trust changes').waitFor()
  await page.getByText('Source and fingerprint').first().click()
  await page
    .getByText(/SHA-256 [a-f0-9]{64}/)
    .first()
    .waitFor()
  await click('Close')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await checkConnections()
  await click('3 verified sources')
  await page.getByText('Compare independent publishers').click()
  await page.getByLabel('Search publisher offers').fill('contact-list')
  await click('Search indexes')
  await page.getByText('Key and release match your catalog').waitFor()
  await shots('market')
  await click('Add atlas/contact-list@1.0.0 to blueprint')
  await page.getByText('5 nodes', { exact: false }).waitFor()
  await click('Undo')
  await page.getByText('4 nodes', { exact: false }).waitFor()
  await page.locator('.react-flow__node[data-id="audience"]').click()
  await page.getByLabel('Lifecycle stage').selectOption({ label: 'Lead' })
  await click('Deploy')
  await click('Confirm deployment')
  await page.getByText('Deployment complete').waitFor()
  await shots('result')
  assert.match(await page.locator('dialog pre').textContent(), /"rows": 2/)
  await click('Done')
  await click('Deployment status')
  await page.getByText('2 matches').waitFor()
  await click('Done')
  await click('Add Contact list')
  await page.getByText('5 nodes', { exact: false }).waitFor()
  await click('Remove node')
  for (let i = 0; i < 3; i++) {
    await click('Undo')
    await page.getByText('5 nodes', { exact: false }).waitFor()
    await click('Redo')
    await page.getByText('4 nodes', { exact: false }).waitFor()
  }
  await page.getByText('Blueprint valid').waitFor()
  await checkConnections()
  for (const card of await page.locator('.node-head').all()) await card.waitFor({ state: 'visible' })
  await page.locator('[data-id="audience"] .node-head').click()
  const source = page.getByRole('combobox', { name: 'Source', exact: true })
  await source.selectOption('')
  await page.getByText('Review issue').waitFor()
  const port = (id, handle) => page.locator('[data-nodeid="' + id + '"][data-handleid="' + handle + '"]')
  const target = port('audience', 'in-source')
  // React Flow matches handles during pointer movement, before the planner runs.
  await port('sales', 'out-contacts').dragTo(target, { steps: 10 })
  await target.and(page.locator('.linked')).waitFor()
  assert.equal(await source.inputValue(), 'sales.contacts')
  await page.getByText('Blueprint valid').waitFor()
  await checkFitDuringConnection(browser, page.url())
  await click('Interface')
  const checkbox = page.getByLabel('Export as blueprint output')
  await checkbox.check()
  await page.getByText('Blueprint valid').waitFor()
  await click('Code')
  const json = JSON.parse(await page.getByRole('textbox', { name: 'Blueprint JSON' }).inputValue())
  assert.equal(json.nodes.audience.inputs.stage, 'Lead')
  assert(!Object.values(json.nodes).some((n) => 'measured' in n))
  assert.equal(json.exports.contacts, 'audience.contacts')
  await click('Update canvas')
  await page.reload()
  await page.getByText('Blueprint valid').waitFor()
  assert.equal(await page.getByLabel('Lifecycle stage').inputValue(), '1')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.getByText('Blueprint valid').waitFor()
  await shots('phone')
  await click('Component library')
  await exportAdapter('Contact directory', 'atlas/contacts@1.0.0', 'value', 'python')
  await page.getByPlaceholder('Search library').fill('CSV')
  await click('Add CSV export')
  await page.getByLabel('Column separator').waitFor()
  await page.getByText('Review issue').waitFor()
  await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('audience.contacts')
  await page.getByText('Blueprint valid').waitFor()
  await click('Customer onboarding')
  await click('Operating model')
  await page.getByText('https://schema.org/email', { exact: true }).waitFor()
  await shots('model-mobile')
  assert.ok(await page.locator('.body.design').evaluate((el) => el.scrollWidth === el.clientWidth))
  const savedModel = page.waitForEvent('download')
  await click('Download JSON-LD')
  const downloaded = await savedModel
  assert.equal(downloaded.suggestedFilename(), 'onboarding.jsonld')
  assert.equal((await read(await downloaded.path()))['@type'], 'prov:Plan')
  await downloaded.delete()
  await click('Done')
  await click('Customer onboarding')
  await click('Prepare release')
  await page.getByLabel('Publisher and name').fill('independent/sales')
  await click('Review release')
  await page.getByText('Sign locally after review').waitFor()
  await shots('release')
  assert.ok(await page.locator('.body.shipping').evaluate((el) => el.scrollWidth === el.clientWidth))
  assert.ok(await button('Download release').isDisabled())
  await page.getByLabel('I checked the release for confidential data.').check()
  const saved = page.waitForEvent('download')
  await click('Download release')
  const prepared = await saved
  const copy = await read(await prepared.path())
  assert.equal(copy.name, 'independent/sales')
  assert.equal(copy.metadata['orgkit.dependencies'].apiVersion, 'orgkit/dependencies-v1')
  assert.ok((await page.locator('.shipping code').textContent()).endsWith(sha(pretty(copy))))
  await prepared.delete()
  await click('Close')
  await click('Customer onboarding')
  await click('Design from requirements')
  await page.getByLabel('Organization name').fill('Example studio')
  const contacts = page.getByLabel('atlas/contacts@1.0.0', { exact: true })
  await contacts.check()
  await page.getByText('Choose output sources', { exact: true }).click()
  await click('Add another contacts')
  await page
    .getByLabel('Source for contacts', { exact: true })
    .selectOption('atlas/contact-list#contacts')
  await page
    .getByLabel('Source for contacts-2', { exact: true })
    .selectOption('atlas/sqlite-crm#contacts')
  await page.getByLabel('Source for contacts-2', { exact: true }).scrollIntoViewIfNeeded()
  assert.ok(await page.locator('.body.brief').evaluate((el) => el.scrollWidth === el.clientWidth))
  await shots('sources')
  await click('Compare options')
  await page.getByText('contacts ← n1.contacts', { exact: true }).waitFor()
  await page.getByText('contacts-2 ← n2.contacts', { exact: true }).waitFor()
  await click('Edit needs')
  await click('Remove output contacts-2')
  await contacts.uncheck()
  await page.getByLabel('relay/drafts@1.0.0').check()
  await page.getByLabel('relay/table@1.0.0').check()
  await page.getByLabel('Preferred package').selectOption('north/outreach')
  await shots('requirements')
  await click('Compare options')
  await button('Use blueprint').waitFor()
  const dialog = page.getByRole('dialog')
  assert.ok(await dialog.evaluate((el) => el.scrollWidth === el.clientWidth))
  await page.setViewportSize({ width: 1366, height: 840 })
  await shots('suggestions')
  await click('Use blueprint')
  await page.getByText('Blueprint valid').waitFor()
  await click('Code')
  const suggested = JSON.parse(await page.getByRole('textbox', { name: 'Blueprint JSON' }).inputValue())
  assert.equal(suggested.title, 'Example studio')
  assert.ok(Object.values(suggested.nodes).some((n) => n.use === 'north/outreach@1.0.0'))
  assert.equal(suggested.provides.drafts, 'relay/drafts@1.0.0')
  await click('Update canvas')
  assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
  assert.deepEqual(errors, [])
  assert.deepEqual(rejected, [
    ['/api/plan', 400],
    ['/api/plan', 400],
  ])
  console.log('Studio passed desktop and mobile workflows')
  phase('Transfer')
  await browserTransfer(resolve(base, 'transfer'), page, click, shots)
  phase('Recovery')
  await browserRecovery(resolve(base, 'recovery'), page, click, shots)
  assert.deepEqual(rejected.splice(2), [['/v1/projects/sales/plan', 400]])
  phase('History')
  await browserHistory(resolve(base, 'portable'), page, click, shots)
  assert.deepEqual(errors, [])
  assert.equal(rejected.length, 2)
  phase('Hub setup')
  const team = await launch(resolve(base, 'team'), {
    dualControl: true,
    routes: { 'export.file.exported->inbox.queue.open': 'review' },
  })
  const closeTeam = browserShutdown(team.server, 'Hub', team.close)
  await fixture({ 'Hub shutdown': closeTeam }, async () => {
    phase('Hub workflows')
    await page.setViewportSize({ width: 1366, height: 840 })
    async function signIn(actor) {
      await page.goto(team.url)
      await page.getByLabel('Access token').waitFor()
      if (actor === 'planner') await shots('hub-signin')
      await page.getByLabel('Access token').fill(process.env[team.keys[actor]])
      await click('Continue')
      await click('sales')
      await page.getByText('Blueprint valid').waitFor()
    }
    await signIn('planner')
    await page.getByLabel('Lifecycle stage').selectOption({ label: 'Lead' })
    await click('Propose')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()
    assert.equal(await page.evaluate(() => localStorage.length), 0)
    await signIn('owner')
    await click('Workspace operations')
    await click('Proposals')
    await click('planner · 4 resources')
    await shots('hub-proposal')
    await click('Approve deployment')
    await page.getByText('Request completed').waitFor()
    await click('Events')
    await page
      .getByText(/orgkit.relay.table.exported/)
      .first()
      .waitFor()
    await click('Actions')
    await click('export · file.summary')
    await click('Invoke action')
    await page.getByText('Request completed').waitFor()
    assert.match(await page.locator('dialog pre').textContent(), /"rows": 2/)
    await click('Audit')
    await page
      .getByText(/invoke · owner/)
      .first()
      .waitFor()
    await shots('hub-audit')
    await click('Revisions')
    await click('Review #1')
    await page.getByText('Review restoration').waitFor()
    await click('Close')
    await signIn('planner')
    await click('Add Task inbox')
    await page.locator('[data-id="audience"] .node-head').click()
    await page.getByLabel('Lifecycle stage').selectOption({ label: 'Customer' })
    await page.locator('.project-name').click()
    await click('Event workflows')
    await page.locator('.flow-form input[name=name]').fill('followup')
    await page.locator('.flow-form select[name=invoke]').selectOption('inbox.queue.open')
    await shots('workflow')
    await click('Add workflow')
    await page.getByText('Blueprint valid').waitFor()
    await click('Propose')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()
    await signIn('owner')
    await click('Workspace operations')
    await click('Proposals')
    await click('planner · 5 resources')
    await click('Approve deployment')
    await page.getByText('Request completed').waitFor()
    await click('Deliveries')
    await page.getByText('followup · waiting').waitFor()
    await shots('delivery')
    await click('approve')
    await page.getByText('Request completed').waitFor()
    await click('Refresh activity')
    await click('Process due deliveries')
    await page.getByText('Request completed').waitFor()
    assert.match(await page.locator('dialog pre').textContent(), /"done"/)
    await click('Metrics')
    await page.getByText('Delivery status').waitFor()
    assert.equal(await page.locator('.queue-summary dl').last().locator('dd').nth(2).textContent(), '1')
    await shots('operations')
    // Simulate an older Hub and a second page of delayed jobs without sending any external work.
    let deliveryPages = false
    const queries = []
    const decisions = []
    const item = {
      id: 'a'.repeat(64),
      name: 'handoff',
      status: 'checking',
      target: 'inbox.queue.open',
      attempts: 2,
      checks: 2,
      due: Date.now() + 180000,
      approver: 'owner',
      destination: 'https://receiver.example.org/tasks/',
      input: { file: 'contacts.csv', rows: 2 },
    }
    await page.route('**/v1/projects', async (route) => {
      const response = await route.fetch()
      const account = await response.json()
      delete account.deliveryPages
      if (deliveryPages) account.deliveryPages = true
      await route.fulfill({ json: account })
    })
    await page.route('**/v1/projects/sales/deliverypage', (route) => {
      const query = route.request().postDataJSON()
      queries.push(query)
      if (query.before) {
        return route.fulfill({ json: { items: decisions.length ? [] : [item], next: null } })
      }
      const first = { ...item, name: 'latest', id: 'b'.repeat(64), status: query.status || 'done' }
      if (query.status === 'waiting') first.obsolete = true
      return route.fulfill({ json: { items: [first], next: 76 } })
    })
    await page.route('**/v1/projects/sales/dispatch', (route) =>
      route.fulfill({ json: [{ id: item.id, status: 'checking' }] }),
    )
    await page.route('**/v1/projects/sales/decide', (route) => {
      decisions.push(route.request().postDataJSON())
      return route.fulfill({ json: { id: item.id, status: 'rejected' } })
    })
    const deliveryFilter = page.getByRole('combobox', { name: 'Delivery status' })
    async function openDeliveries() {
      await signIn('owner')
      await click('Workspace operations')
      await click('Deliveries')
    }
    await openDeliveries()
    await page.getByText('followup · done').waitFor()
    assert.equal(await deliveryFilter.count(), 0)
    assert.deepEqual(queries, [])
    deliveryPages = true
    await openDeliveries()
    await page.getByText('latest · done').waitFor()
    assert.equal(await button('Stop further attempts').count(), 0)
    await click('Process due deliveries')
    await page.getByText('Waiting for provider confirmation').waitFor()
    await click('View unconfirmed deliveries')
    await page.getByText('latest · checking').waitFor()
    await click('Older')
    await page.getByText('handoff · checking').waitFor()
    await page.getByText('Page 2').waitFor()
    await page.getByText('Decision by owner').waitFor()
    await page.getByText(/Next attempt due/).waitFor()
    await page.getByText(/2 deferrals/).waitFor()
    assert.deepEqual(queries, [{}, { status: 'checking' }, { before: 76, status: 'checking' }])
    assert.ok(await button('Older').isDisabled())
    await shots('checking')
    await page.setViewportSize({ width: 360, height: 800 })
    await click('Stop further attempts')
    await page.getByText(/may still finish/).waitFor()
    await shots('checking-mobile')
    for (const element of [dialog, page.locator('.ops'), page.locator('.delivery')]) {
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    await click('Cancel')
    assert.deepEqual(decisions, [])
    await click('Stop further attempts')
    await click('Confirm stop')
    await page.getByText('Request completed').waitFor()
    assert.deepEqual(decisions, [{ id: item.id, decision: 'reject' }])
    await click('Back to deliveries')
    await page.getByText('No deliveries in this view.').waitFor()
    assert.deepEqual(queries.at(-1), { before: 76, status: 'checking' })
    await click('Newer')
    await page.getByText('latest · checking').waitFor()
    assert.deepEqual(queries.at(-1), { status: 'checking' })
    await deliveryFilter.selectOption('running')
    await page.getByText('latest · running').waitFor()
    await button('Stop further attempts').waitFor()
    await deliveryFilter.selectOption('pending')
    await page.getByText('latest · pending').waitFor()
    await button('Stop further attempts').waitFor()
    await deliveryFilter.selectOption('failed')
    await page.getByText('latest · failed').waitFor()
    await button('retry').waitFor()
    await button('reject').waitFor()
    await deliveryFilter.selectOption('waiting')
    await page.getByText('latest · waiting').waitFor()
    await button('reject').waitFor()
    assert.equal(await button('approve').count(), 0)
    await deliveryFilter.selectOption('rejected')
    await page.getByText('latest · rejected').waitFor()
    assert.equal(await page.locator('.delivery button').count(), 0)
    await page.unroute('**/v1/projects')
    await page.unroute('**/v1/projects/sales/deliverypage')
    await page.unroute('**/v1/projects/sales/dispatch')
    await page.unroute('**/v1/projects/sales/decide')
    assert.deepEqual(errors, [])
    assert.deepEqual(rejected, [
      ['/api/plan', 400],
      ['/api/plan', 400],
    ])
    console.log('Hub passed sign-in, paired review, deployment, event, action and audit workflows')
  })
  phase('Office setup')
  const office = await officeStudio(resolve(base, 'company'), 0)
  const closeOffice = browserShutdown(office, 'Office')
  await fixture({ 'Office shutdown': closeOffice }, async () => {
    phase('Office review')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('http://127.0.0.1:' + office.address().port)
    await page.getByText('Blueprint valid').waitFor()
    await page.getByLabel('Component layer').selectOption('Departments')
    await button('Add Sales operations').waitFor()
    await button('Add Access control').waitFor()
    assert.equal(await button('Add Team roster').count(), 0)
    await page.getByRole('button', { name: /Inside this blueprint/ }).click()
    await page.locator('.constituent').filter({ hasText: 'SQLite history' }).waitFor()
    const salesCard = await page.locator('[data-id="sales"] .node-card').boundingBox()
    const accessCard = await page.locator('[data-id="access"] .node-card').boundingBox()
    assert(salesCard.y + salesCard.height < accessCard.y)
    await shots('office')
    phase('Office deployment')
    await click('Deploy')
    await click('Confirm deployment')
    await page.getByText('Deployment complete').waitFor()
    const values = await page.locator('.output-metrics dd').allTextContents()
    assert.deepEqual(values, ['3', '2', '3', '2', '1'])
    await shots('overview')
    await click('Done')
    phase('Office mobile')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await page.getByText('Blueprint valid').waitFor()
    await click('Component library')
    await page.getByLabel('Component layer').selectOption('Storage')
    await button('Add SQLite history').waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
    assert.deepEqual(errors, [])
    assert.equal(rejected.length, 2)
    console.log(
      'Office passed layer selection, blueprint inspection and company deployment on local data',
    )
  })
  phase('Projects setup')
  const project = await launchOffice(resolve(base, 'projects'), undefined, projects)
  await fixture({ 'Projects shutdown': project.close }, async () => {
    phase('Project workflows')
    await page.setViewportSize({ width: 1440, height: 900 })
    async function signIn(role, name = 'project') {
      await page.goto(project.url)
      await page.getByLabel('Access token').fill(process.env['ORGKIT_' + role])
      await click('Continue')
      await click(name)
      await page.getByText('Blueprint valid').waitFor()
    }
    await signIn('PLANNER')
    await page.getByLabel('Component layer').selectOption('IT projects')
    await button('Add Review desk').waitFor()
    await shots('projects')
    await page.locator('.project-name').click()
    await click('Operating model')
    await page.getByText('2 approval steps').waitFor()
    await page.getByText('repo.head.changed → tracker.queue.open').waitFor()
    await shots('model-project')
    await page.locator('.design summary').filter({ hasText: 'Git revision' }).click()
    await page.getByText(/urn:example:roles:repository-owner/).waitFor()
    await click('Done')
    await click('Propose')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()
    await signIn('OPERATOR')
    await click('Workspace operations')
    await click('Proposals')
    await click('planner · 3 resources')
    await click('Approve deployment')
    await page.getByText('Request completed').waitFor()
    const actionResult = page.getByRole('region', { name: 'Action result' })
    await click('Actions')
    await click('tracker · queue.recent')
    await click('Invoke action')
    await actionResult.getByText('No items returned.').waitFor()
    assert.equal(await actionResult.getByRole('listitem').count(), 0)
    for (const name of ['review', 'notify']) {
      await click('Deliveries')
      await page.getByText(name + ' · waiting').waitFor()
      if (name === 'notify') await shots('team-notice')
      await click('approve')
      await page.getByText('Request completed').waitFor()
      await click('Refresh activity')
      await click('Process due deliveries')
      await page.getByText('Request completed').waitFor()
      assert.match(await page.locator('dialog pre').textContent(), /"done"/)
      if (name === 'review') {
        await click('Revisions')
        await click('Reconcile now')
        await page.getByText('Request completed').waitFor()
      }
    }
    await click('Actions')
    await click('tracker · queue.recent')
    await click('Invoke action')
    await actionResult.getByText('Request completed').waitFor()
    assert.equal(await actionResult.getByRole('listitem').count(), 1)
    const ticket = JSON.parse(await actionResult.locator('pre').textContent()).output[0]
    assert.equal(ticket.number, 1)
    assert.match(ticket.commit, /^[a-f0-9]{40,64}$/)
    await actionResult.getByText(ticket.commit, { exact: true }).waitFor()
    await shots('ticket-result')
    await click('Back to actions')
    await click('team · channel.recent')
    await click('Invoke action')
    await actionResult.getByText('Request completed').waitFor()
    const message = 'Review ticket #1 opened for commit ' + ticket.commit
    await actionResult.getByRole('listitem').getByText(message).waitFor()
    assert.equal(await actionResult.locator('pre').isVisible(), false)
    await shots('team-result')
    await page.setViewportSize({ width: 390, height: 844 })
    await shots('team-result-mobile')
    await actionResult.getByText('Full JSON').click()
    await actionResult.locator('pre').waitFor()
    assert.ok(
      JSON.parse(await actionResult.locator('pre').textContent()).output[0].text.includes(message),
    )
    for (const element of [dialog, page.locator('.ops'), actionResult]) {
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    assert.deepEqual(errors, [])
    assert.equal(rejected.length, 2)
    console.log('Git review, ticket approval and team notice verified in Studio')
    phase('Enterprise metrics')
    const { root } = await project.api('operator', 'enterprise')('workspace')
    await project.apply('enterprise', root)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn('OPERATOR', 'enterprise')
    await click('Workspace operations')
    await click('Actions')
    await click('office · overview.read')
    await click('Invoke action')
    await actionResult.getByText('Request completed').waitFor()
    const metrics = actionResult.locator('.output-metrics')
    assert.deepEqual(await metrics.locator('dd').allTextContents(), ['3', '2', '3', '2', '1'])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await shots('action-metrics-' + width)
      const tiles = await metrics.locator('dt').evaluateAll((labels) =>
        labels.map((label) => {
          const text = document.createRange()
          text.selectNodeContents(label)
          return {
            lines: text.getClientRects().length,
            stacked:
              label.getBoundingClientRect().bottom <=
              label.nextElementSibling.getBoundingClientRect().top,
          }
        }),
      )
      assert.deepEqual(tiles, Array(5).fill({ lines: 1, stacked: true }))
      assert.ok(await metrics.evaluate((el) => el.scrollWidth <= el.clientWidth))
    }
    assert.deepEqual(errors, [])
    console.log('Enterprise action metrics passed on desktop and mobile')
  })
  phase('Destinations')
  await browserDestinations(resolve(base, 'destinations'), page, click, shots)
  phase('Delivery impact')
  await browserDeliveryImpact(resolve(base, 'impact'), page, click, shots)
  phase('Activation')
  await browserActivation(page, click, shots)
  phase('Design')
  await browserDesign(resolve(base, 'design'), page, click, shots)
  phase('Intake')
  await browserIntake(resolve(base, 'intake'), page, click, shots)
  phase('Updates')
  await browserUpdates(resolve(base, 'updates'), page, click, shots)
  phase('Pinned update')
  await browserPinnedUpdate(resolve(base, 'pinned'), page, click, shots)
  phase('Signed editions')
  await browserEditions(browser)
  phase('Portfolio')
  await portfolioPage(browser)
  phase('Single-project configurator')
  await browserProjects(resolve(base, 'project-configurations'), browser)
  await browserPublishLayer(browser)
  assert.deepEqual(errors, [])
  assert.deepEqual(rejected.slice(2), [
    ['/api/plan', 400],
    ['/api/prepare', 400],
    ['/v1/projects/sales/plan', 400],
  ])
  phase('Page shutdown')
  await page.close()
})
phase('Process exit')
