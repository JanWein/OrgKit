import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { serve } from '../core/studio.js'

// Two real providers share a contact contract. The source exports a filtered view,
// but replacement must preserve edits to records outside that view as well.
export async function browserTransfer(base, page, click, shots) {
  const { policy } = await demo(base)
  const state = resolve(base, 'state')
  const archive = resolve(state, 'retained.json')
  const root = resolve(base, 'transfer.json')
  const source = await read(resolve(examples, 'packages/atlas/sqlite-crm-1.1.0.json'))
  const target = {
    ...source,
    name: 'north/portable',
    title: 'Portable CRM',
    description: 'Store transferred contacts in a local JSON file and filter them by sales region.',
    provider: 'north/local',
  }
  const replacement = target.name + '@' + target.version
  await publish(target, resolve(base, 'registries/north'), resolve(base, 'keys/north.key'))
  const file = resolve(examples, 'external/portable.mjs')
  const access = await read(policy)
  const migrate = [source.provides.contacts]
  access.providers[source.provider].migrate = migrate
  access.providers[target.provider] = {
    runner: 'node',
    file,
    sha256: sha(await readFile(file)),
    packages: [target.name],
    actions: ['atlas/contacts#search'],
    migrate,
  }
  await write(policy, access)
  await write(root, {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/transfer',
    version: '1.0.0',
    title: 'Contact migration',
    nodes: { crm: { use: source.name + '@' + source.version, inputs: { region: 'Europe' } } },
    provides: source.provides,
    exports: { contacts: 'crm.contacts' },
  })

  const server = await serve({ policy, root, state })
  const dialog = page.getByRole('dialog')
  async function confirm() {
    const [response] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/api/apply')),
      click('Confirm deployment'),
    ])
    assert.equal(response.status(), 200)
    const report = await response.json()
    await page.getByText('Deployment complete').waitFor()
    assert.deepEqual(JSON.parse(await dialog.locator('pre').textContent()), report.outputs)
    await click('Done')
    return report
  }
  const fits = async (element) =>
    assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.getByText('Blueprint valid').waitFor()
    await click('Deploy')
    const initial = await confirm()
    const dbFile = resolve(initial.resources[0].directory, 'crm.sqlite')
    const db = new DatabaseSync(dbFile)
    try {
      db.exec("UPDATE contacts SET name='Edited in Europe' WHERE id='c01'")
      db.exec("UPDATE contacts SET name='Edited in Americas' WHERE id='c02'")
    } finally {
      db.close()
    }
    const editedDatabase = await readFile(dbFile)

    await page.locator('[data-id="crm"] .node-head').click()
    await click('Replace component')
    await page.getByLabel('Replacement component').selectOption(replacement)
    assert.ok(await dialog.getByRole('button', { name: 'Stage replacement' }).isDisabled())
    await page.getByLabel('Transfer port').selectOption('contacts')
    await dialog.getByText('Port value schema · ' + migrate[0]).waitFor()
    await shots('replacement')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(dialog)
    await fits(dialog.locator('.body'))
    await shots('replacement-mobile')
    await click('Stage replacement')
    await page.getByText('Transfer staged').waitFor()
    await page.getByText('Blueprint valid').waitFor()
    await fits(page.locator('.inspector .i-scroll'))
    await click('Deploy')
    const row = dialog.locator('.transfer-review')
    await row.waitFor()
    await row.getByRole('region', { name: 'Legacy contract-wide grant' }).waitFor()
    assert.equal(await row.getByText('Manifest SHA-256 pins').count(), 0)
    const review = await row.innerText()
    for (const text of [source.name, replacement, 'Port contacts', migrate[0], 'Source data retained'])
      assert.ok(review.includes(text), text)
    await fits(dialog)
    await fits(dialog.locator('.body'))
    await shots('transfer-review-mobile')
    await click('Cancel')
    assert.equal(existsSync(archive), false)
    assert.equal((await read(resolve(state, 'state.json'))).resources[0].package, source.name)

    // Both provider grants constrain the transfer to the same signed releases.
    // Reload the staged draft to obtain a new review under the scoped policy.
    const from = source.name + '@' + source.version
    const { packages } = await openCatalog(policy)
    const route = {
      resource: 'crm',
      port: 'contacts',
      contract: migrate[0],
      contractSha256: packages.get(migrate[0]).sha256,
      from,
      fromSha256: packages.get(from).sha256,
      to: replacement,
      toSha256: packages.get(replacement).sha256,
    }
    for (const component of [source, target]) {
      const grant = access.providers[component.provider]
      grant.migrationRoutes = [route]
      grant.durableApply = [component.name]
    }
    await write(policy, access)
    await page.setViewportSize({ width: 1440, height: 900 })
    let planned
    await page.route(
      '**/api/plan',
      async (request) => {
        const plan = await (await request.fetch()).json()
        planned = plan.changes[0].migrationRoute
        plan.changes[0].migrationRoute = { ...route, resource: 'other' }
        await request.fulfill({ json: plan })
      },
      { times: 1 },
    )
    await page.reload()
    await page.getByText('Blueprint valid').waitFor()
    await click('Deploy')
    await row.getByRole('alert').waitFor()
    assert.deepEqual(planned, route)
    assert.ok(await dialog.getByRole('button', { name: 'Confirm deployment' }).isDisabled())
    await click('Cancel')
    await page.reload()
    await page.getByText('Blueprint valid').waitFor()
    await click('Deploy')
    const scoped = row.getByRole('region', { name: 'Scoped migration route' })
    for (const value of ['crm.contacts', route.from, route.to, route.contract])
      await scoped.getByText(value, { exact: true }).waitFor()
    await scoped.getByText('Manifest SHA-256 pins').click()
    for (const value of [route.fromSha256, route.toSha256, route.contractSha256])
      await scoped.getByText(value, { exact: true }).waitFor()
    await shots('transfer-review')
    await page.setViewportSize({ width: 320, height: 760 })
    for (const element of [dialog, dialog.locator('.body'), row, scoped]) await fits(element)
    await shots('transfer-route-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    const applied = await confirm()
    assert.deepEqual(
      applied.changes.map((c) => c.operation),
      ['transfer'],
    )
    assert.equal(applied.changes[0].from, source.name)
    assert.deepEqual(applied.changes[0].migrationRoute, route)
    assert.equal(applied.changes[0].retained, true)
    const records = resolve(applied.resources[0].directory, 'records.json')
    const rows = await read(records)
    assert.equal(rows.length, 5)
    assert.equal(rows.find((r) => r.id === 'c01').name, 'Edited in Europe')
    assert.equal(rows.find((r) => r.id === 'c02').name, 'Edited in Americas')
    assert.deepEqual(
      applied.outputs.contacts,
      rows.filter((r) => r.region === 'Europe'),
    )
    assert.deepEqual(
      (await read(archive)).map((r) => r.package),
      [source.name],
    )
    assert.deepEqual(await readFile(dbFile), editedDatabase)

    await page.getByText('Transfer complete', { exact: true }).waitFor()
    await click('Remove transfer marker')
    await page.getByText('Blueprint valid').waitFor()
    await click('Code')
    const saved = JSON.parse(await page.getByRole('textbox', { name: 'Blueprint JSON' }).inputValue())
    assert.equal(saved.nodes.crm.use, replacement)
    assert.equal(Object.hasOwn(saved.nodes.crm, 'transfer'), false)
    await click('Update canvas')
    rows.find((r) => r.id === 'c01').name = 'Edited on destination'
    await write(records, rows)
    await page.getByText('Blueprint valid').waitFor()
    await click('Deploy')
    const again = await confirm()
    assert.ok(!again.changes.some((c) => ['transfer', 'remove'].includes(c.operation)))
    assert.deepEqual(
      again.outputs.contacts,
      rows.filter((r) => r.region === 'Europe'),
    )
    assert.equal((await read(archive)).length, 1)
    console.log('Studio reviewed replacement retained the source and preserved both contact edits')
  } finally {
    await new Promise((done) => server.close(done))
  }
}
