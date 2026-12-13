import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Exercise the actual offline page. The synthetic paths never need to exist.
export async function portfolioPage(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('Unexpected network request')
  })
  const folder = resolve('examples/portfolio')
  const groups = page.locator('fieldset')
  const field = (i, key) => groups.nth(i).locator('input[name="' + key + '"]')
  const remove = (i) => groups.nth(i).locator('.remove')
  const publicFile = page.locator('#download')
  const privateFile = page.locator('#connections')
  async function download(button, name) {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
    try {
      assert.equal(file.suggestedFilename(), name)
      return JSON.parse(await readFile(await file.path(), 'utf8'))
    } finally {
      await file.delete()
    }
  }
  async function fits(name) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (!process.env.SCREENSHOTS) return
    await mkdir(process.env.SCREENSHOTS, { recursive: true })
    await page.screenshot({ path: resolve(process.env.SCREENSHOTS, name + '.png'), fullPage: true })
  }
  try {
    await page.goto(pathToFileURL(resolve(folder, 'index.html')).href)
    await page.getByRole('heading', { name: 'Project portfolio', exact: true }).waitFor()
    assert.equal(await groups.count(), 3)
    assert.ok(await privateFile.isDisabled())
    await fits('portfolio')
    const sample = JSON.parse(await readFile(resolve(folder, 'sample.json'), 'utf8'))
    assert.deepEqual(await download(publicFile, 'Portfolio.json'), sample)

    for (const [key, values] of [
      ['id', ['constructor', 'prototype', 'mobile', 'Upper', 'a'.repeat(49)]],
      ['project', ['', 'mobile', '.hidden', 'name/path', 'München', 'z'.repeat(49)]],
    ]) {
      const input = field(0, key)
      for (const invalid of values) {
        await input.fill(invalid)
        assert.equal(await input.getAttribute('aria-invalid'), 'true')
        assert.ok(await input.getAttribute('aria-describedby'))
        assert.ok(await publicFile.isDisabled())
      }
      await input.fill('a'.repeat(48))
      assert.ok(await publicFile.isEnabled())
      await input.fill('web')
    }
    await remove(2).click()
    await field(0, 'id').fill('intern')
    await field(0, 'project').fill('Web_1.2-x')
    const teams = [
      { id: 'intern', project: 'Web_1.2-x', repository: '/private/web', report: '/private/web.json' },
      {
        id: 'mobile',
        project: 'mobile',
        repository: 'C:\\private\\app',
        report: 'C:\\private\\report.json',
      },
    ]
    for (const [index, team] of teams.entries()) {
      await groups.nth(index).locator('summary').click()
      await field(index, 'repository').fill(team.repository)
      await field(index, 'report').fill(team.report)
    }
    assert.deepEqual(await download(privateFile, 'Connections.json'), { teams })
    for (const path of ['relative/file', 'https://example.org/a', '//server/share', teams[0].report]) {
      await field(1, 'report').fill(path)
      assert.ok(await privateFile.isDisabled())
      assert.ok(await publicFile.isEnabled())
    }
    await field(1, 'report').fill(teams[1].report)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Deutsch' }).click()
    await page.getByRole('heading', { name: 'Projektportfolio', exact: true }).waitFor()
    await fits('portfolio-mobile')
    assert.deepEqual(await download(privateFile, 'Connections.json'), { teams })
    await field(0, 'id').fill('renamed')
    assert.ok(await privateFile.isDisabled())
    await field(0, 'id').fill('intern')
    assert.ok(await privateFile.isEnabled())
    await page.setViewportSize({ width: 320, height: 760 })
    for (const summary of await page.locator('.commands details + details summary').all())
      await summary.click()
    const adopt = page.locator('#adopt')
    const command =
      'node portfolio.mjs adopt Received Connections.json --from Outbox --sha256 HASH --publisher FINGERPRINT'
    assert.equal(await adopt.locator('summary').innerText(), 'Geteiltes Portfolio übernehmen')
    assert.equal(await adopt.locator('pre').innerText(), command + '\n' + command + ' --review DIGEST')
    assert.ok(await adopt.locator('pre').evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

    // Swapping valid project keys must never silently swap or reassign private paths.
    await field(0, 'project').fill('mobile')
    await field(1, 'project').fill('Web_1.2-x')
    assert.ok(await privateFile.isDisabled())
    const blueprint = await download(publicFile, 'Portfolio.json')
    assert.doesNotMatch(JSON.stringify(blueprint), /private|repository|report/)
    assert.equal(blueprint.nodes.intern.inputs.kennung, 'mobile')
    assert.equal(blueprint.nodes.mobile.inputs.kennung, 'Web_1.2-x')
    for (const [i, team] of teams.entries()) {
      assert.equal(await field(i, 'repository').inputValue(), team.repository)
      await groups.nth(i).locator('.keep').click()
      team.project = await field(i, 'project').inputValue()
    }
    assert.deepEqual(await download(privateFile, 'Connections.json'), { teams })
    await page.getByRole('button', { name: 'English' }).click()
    assert.equal(await adopt.locator('summary').innerText(), 'Adopt a shared portfolio')
    assert.ok(await adopt.locator('pre').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await remove(0).click()
    assert.ok(await remove(0).isDisabled())
    assert.deepEqual(await download(privateFile, 'Connections.json'), { teams: [teams[1]] })
    const add = page.locator('#add')
    for (let i = 1; i < 12; i++) await add.click()
    assert.equal(await groups.count(), 12)
    assert.ok(await add.isDisabled())
    assert.ok(await privateFile.isDisabled())
    assert.deepEqual(await page.locator('.metric b').allTextContents(), ['12', '48', '24'])
    assert.equal(Object.keys((await download(publicFile, 'Portfolio.json')).nodes).length, 12)
    assert.deepEqual(errors, [])
    console.log('Offline portfolio kept local paths separate across edits and language changes')
  } finally {
    await page.close()
  }
}
