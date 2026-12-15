// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { digest, sha } from '../core/io.js'
import { serve } from '../core/studio.js'
import { reviewDemo } from '../examples/project-directory/review.mjs'
import { editions } from './edition-fixture.js'
import { browserShutdown } from './browser-fixture.js'

// Include newly created directories, changed bytes and identical rewrites.
async function tree(base) {
  const entries = []
  for (const name of (await readdir(base, { recursive: true })).sort()) {
    const path = join(base, name)
    const info = await lstat(path, { bigint: true })
    entries.push([name, String(info.mtimeNs), info.isFile() ? sha(await readFile(path)) : null])
  }
  return digest(entries)
}

async function download(page, selector, filename) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)])
  try {
    assert.equal(file.suggestedFilename(), filename)
    return await readFile(await file.path())
  } finally {
    await file.delete()
  }
}

async function review(page, url, { first, next, nextPart }) {
  const errors = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', (err) => errors.push(err.name))
  await page.route(/^https?:/, async (route) => {
    const request = route.request()
    const { origin, pathname } = new URL(request.url())
    const allowed =
      request.method() === 'GET'
        ? !pathname.startsWith('/api/') || pathname === '/api/workspace'
        : request.method() === 'POST' && pathname === '/api/editions'
    if (origin === url && allowed) return route.continue()
    errors.push('Unexpected request outside edition review')
    await route.abort()
  })
  await page.goto(url)
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  await heading('Review signed editions').waitFor()
  assert.equal(await page.getByText('Try a generated example').count(), 0)
  await page.getByText('Studio uses a separate operator policy', { exact: false }).waitFor()
  const submit = page.locator('#edition-review-submit')
  const report = page.locator('#edition-report')
  const error = page.locator('#edition-review-error')
  const api = () => page.waitForResponse((response) => response.url() === url + '/api/editions')
  const candidatePin = page.locator('#edition-candidate-sha256')
  async function choose(slot, archive) {
    await page.setInputFiles('#edition-' + slot + '-file', {
      name: slot + '.json',
      mimeType: 'application/json',
      buffer: archive.bytes,
    })
  }
  async function show(archive, comparison = false) {
    const [response] = await Promise.all([api(), submit.click()])
    assert.equal(response.status(), 200)
    assert.equal(await response.request().headerValue('x-orgkit-draft'), null)
    const result = await response.json()
    assert.equal(result.apiVersion, 'orgkit/edition-review-v1')
    assert.equal(result.candidate.root, JSON.parse(archive.bytes).root)
    assert.equal(result.candidate.sha256, archive.sha256)
    assert.equal(result.candidate.releases.length, JSON.parse(archive.bytes).records.length)
    await heading(comparison ? 'Edition impact' : 'Edition overview').waitFor()
    assert.doesNotMatch(JSON.stringify(result), /private-edition-/)
    assert.doesNotMatch(await report.innerText(), /private-edition-/)
    assert.ok(await report.isVisible())
    assert.ok(await error.isHidden())
    return result
  }
  async function draft(result) {
    const [response, bytes] = await Promise.all([
      api(),
      download(page, '#edition-draft-download', 'parent-draft.json'),
    ])
    assert.equal(response.status(), 200)
    assert.equal(await response.request().headerValue('x-orgkit-draft'), result.digest)
    const { manifest, sha256 } = await response.json()
    assert.equal(sha(bytes), sha256)
    assert.deepEqual(JSON.parse(bytes), manifest)
    assert.equal(manifest.name, 'local/edition')
    assert.equal(manifest.nodes.imported.use, result.candidate.root)
    return manifest
  }
  async function fits(name) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.ok(await report.evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.SCREENSHOTS) {
      await mkdir(process.env.SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: join(process.env.SCREENSHOTS, name + '.png'), fullPage: true })
    }
  }

  assert.ok(await submit.isDisabled())
  await choose('candidate', next)
  assert.ok(await submit.isDisabled())
  await candidatePin.fill('0'.repeat(64))
  const [denied] = await Promise.all([api(), submit.click()])
  assert.equal(denied.status(), 400)
  await error.waitFor()
  assert.match(await error.innerText(), /SHA-256/)
  assert.ok(await report.isHidden())
  await candidatePin.fill(next.sha256)
  const single = await show(next)
  assert.equal(single.candidate.part, false)
  await draft(single)

  await choose('previous', first)
  await report.waitFor({ state: 'hidden' })
  assert.ok(await submit.isDisabled())
  await page.fill('#edition-previous-sha256', first.sha256)
  const compared = await show(next, true)
  assert.equal(compared.previous.sha256, first.sha256)
  assert.notEqual(compared.digest, single.digest)
  for (const code of ['approval-removed', 'provider-changed']) {
    assert.ok(compared.changes.warnings.includes(code))
    await report.locator('[data-warning="' + code + '"]').waitFor()
  }
  const saved = await download(page, '#edition-report-download', 'edition-report.json')
  assert.deepEqual(JSON.parse(saved), compared)
  await fits('edition-impact')

  await page.setViewportSize({ width: 320, height: 760 })
  await report.getByText('Review fingerprints', { exact: true }).click()
  await report.getByText(compared.digest, { exact: true }).waitFor()
  await report.getByLabel('View section').selectOption({ label: 'Components' })
  await report.getByRole('searchbox').fill('forge/matrix')
  const component = report.locator('.edition-record')
  await component.locator('summary').click()
  await component.getByText('forge/matrix@1.0.0', { exact: true }).waitFor()
  await fits('edition-impact-mobile')
  await page.click('#edition-previous-clear')
  await report.waitFor({ state: 'hidden' })
  await choose('candidate', nextPart)
  await candidatePin.fill(nextPart.sha256)
  const part = await show(nextPart)
  assert.equal(part.candidate.part, true)
  assert.equal(part.previous, undefined)
  await heading('Parent requirements').waitFor()
  await report.locator('.edition-parent').getByText('forge/revision@1.0.0').waitFor()
  await fits('edition-part-mobile')
  const parent = await draft(part)
  assert.equal(parent.requires.head, 'forge/revision@1.0.0')
  assert.equal(parent.nodes.imported.bindings.head, '$parent.head')

  // Changing the expected digest must remove the export for the earlier result.
  await candidatePin.fill('')
  await report.waitFor({ state: 'hidden' })
  assert.ok(await submit.isDisabled())
  assert.ok(await page.isHidden('#edition-draft-download'))
  assert.deepEqual(errors, [])
}

async function reviewExamples(browser, base) {
  const server = await reviewDemo(join(base, 'demo'))
  const close = browserShutdown(server, 'Studio review examples')
  let page
  try {
    page = await browser.newPage({ viewport: { width: 360, height: 780 } })
    page.setDefaultTimeout(15000)
    await page.goto('http://127.0.0.1:' + server.address().port)
    const report = page.locator('#edition-report')
    for (const [name, count] of [
      ['Team', 6],
      ['Project', 10],
      ['Division', 11],
      ['Organization', 12],
    ]) {
      await page.getByRole('button', { name, exact: true }).click()
      await report.waitFor({ state: 'hidden' })
      const [response] = await Promise.all([
        page.waitForResponse('**/api/editions'),
        page.click('#edition-review-submit'),
      ])
      assert.equal(response.status(), 200)
      const { candidate, previous, changes } = await response.json()
      assert.equal(candidate.releases.length, count)
      assert.equal(candidate.part, name === 'Team')
      assert.equal(candidate.workflows.length, name === 'Team' ? 0 : 2)
      assert.notEqual(candidate.sha256, previous.sha256)
      assert.deepEqual(
        changes.interface.filter((x) => x.section === 'exports').map((x) => x.key),
        ['notices', 'tickets'],
      )
      assert.deepEqual(changes.resources, [])
      assert.deepEqual(changes.workflows, [])
      await report.waitFor()
      if (name === 'Project') {
        assert.equal(candidate.aliases['desk.notices'], 'desk/team.channel')
        assert.ok(changes.aliases.some(({ port }) => port === 'desk.notices'))
        await report.getByLabel('View section').selectOption({ label: 'Interface' })
        await report.getByRole('searchbox').fill('desk.notices')
        const alias = report.locator('.edition-record')
        await alias.locator('summary').click()
        await alias.getByText('desk/team.channel', { exact: true }).last().waitFor()
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    console.log(
      'Studio compared four generated Gitea and Matrix editions with unchanged workflow routes',
    )
  } finally {
    try {
      await page?.close()
    } finally {
      await close()
    }
  }
}

export async function browserEditions(browser) {
  const base = await mkdtemp(join(tmpdir(), 'orgkit-editions-'))
  let page, close
  try {
    await reviewExamples(browser, base)
    const sample = await editions(base)
    const before = await tree(base)
    const server = await serve({
      transferPolicy: sample.transferPolicy,
      previousTransferPolicy: sample.previousTransferPolicy,
    })
    close = browserShutdown(server, 'Edition review')
    page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 900 } })
    await review(page, 'http://127.0.0.1:' + server.address().port, sample)
    assert.deepEqual(await page.context().storageState({ indexedDB: true }), {
      cookies: [],
      origins: [],
    })
    assert.equal(await page.evaluate(() => sessionStorage.length), 0)
    assert.equal(await tree(base), before)
    console.log(
      'Studio reviewed signed editions and exported parent drafts without changing local storage',
    )
  } finally {
    try {
      await page?.close()
    } finally {
      try {
        await close?.()
      } finally {
        await rm(base, { recursive: true, force: true, maxRetries: 5 })
      }
    }
  }
}
