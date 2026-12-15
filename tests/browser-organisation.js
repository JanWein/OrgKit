// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { read } from '../core/io.js'
import { activate } from '../examples/project-directory/activate.mjs'

function team(id, project) {
  const secret = (role) => 'secrets/' + id + '-' + role + '.secret'
  return {
    id,
    project,
    gitea: {
      url: 'https://code.example.org/api/v1/repos/acme/' + id + '/',
      credentialFile: secret('git'),
    },
    commitStatus: { context: 'ci/' + id, creator: id + '-bot', credentialFile: secret('ci') },
    matrix: {
      url: 'https://chat.example.org/_matrix/client/v3/rooms/%21' + id + '%3Aexample.org/',
      credentialFile: secret('matrix'),
    },
  }
}

export async function browserOrganisation(base, browser) {
  const page = await browser.newPage({ acceptDownloads: true })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.name))
  await page.route(/^https?:/, async (route) => {
    errors.push('Unexpected request')
    await route.abort()
  })
  const url = pathToFileURL(resolve('examples/project-directory/configure.html')).href
  const rows = page.locator('fieldset.team')
  const button = page.locator('#download')
  const fill = (name, value) =>
    rows
      .last()
      .locator('input[name=' + name + ']')
      .fill(value)
  async function complete({ id, project, gitea, commitStatus, matrix }) {
    await fill('id', id)
    await fill('project', project)
    await fill('git', gitea.url)
    await fill('room', matrix.url)
    await fill('context', commitStatus.context)
    await fill('creator', commitStatus.creator)
    assert(await button.isEnabled())
  }
  async function fits(width) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  const teams = [team('web', 'Web-23'), team('api', 'Services_2')]
  const [web, api] = teams
  const settings = resolve(base, 'teams.json')
  try {
    await page.goto(url + '#de')
    assert.equal(await page.inputValue('#language'), 'de')
    await fits(320)
    await page.goto('about:blank')
    await page.goto(url)
    assert.equal(await page.inputValue('#language'), 'en')
    assert.equal(await rows.count(), 1)
    assert(await button.isDisabled())
    await complete(web)
    await page.click('#addTeam')
    assert(await button.isDisabled())
    await complete(api)
    const updates = page.getByRole('radio', { name: 'Prepare updates' })
    const late = page.getByRole('radio', { name: 'Use later releases' })
    const command = 'node examples/project-directory/activate.mjs ../private/stack ../private/teams.json'
    const recipient =
      command +
      ' --policy ../edition0/policy.json --sha256 POLICY_SHA256 --recipient-key ../private-key/selector.key --port 4360'
    assert(await page.getByRole('radio', { name: 'Bundled template' }).isChecked())
    assert(await page.isHidden('#lateSetup'))
    assert(await page.isHidden('#lateNext'))
    assert(await page.isHidden('#updateSetup'))
    assert.equal(await page.textContent('#activate'), command + ' --port 4360')
    const original = await page.textContent('#preview')
    await fill('id', 'a'.repeat(48))
    assert(await button.isEnabled())
    await updates.check()
    assert(await button.isDisabled())
    assert.match(await page.textContent('#status'), /40/)
    assert(await page.isVisible('#updateSetup'))
    assert(await page.isHidden('#standardSetup'))
    assert.equal(
      await page.textContent('#activate'),
      command + ' --updates --policy ../rehearsal/policy.json --sha256 POLICY_SHA256 --port 4360',
    )
    assert.equal(await page.getAttribute('#updateGuide', 'href'), '../../docs/organisation-updates.md')
    const firstId = rows.first().locator('input[name=id]')
    for (const mode of [updates, late]) {
      await mode.check()
      await fill('id', 'a'.repeat(41))
      assert(await button.isDisabled())
      await fill('id', 'a'.repeat(40))
      assert(await button.isEnabled())
      await fill('id', 'tickets-web')
      assert(await button.isDisabled())
      await page.check('#standard')
      assert(await button.isEnabled())
      assert.equal(await page.textContent('#activate'), command + ' --port 4360')
      await mode.check()
      assert(await button.isDisabled())
      await fill('id', api.id)
      await firstId.fill('notices-api')
      assert(await button.isDisabled())
      await firstId.fill('notices-other')
      assert(await button.isEnabled())
      await firstId.fill(web.id)
      assert.equal(await page.textContent('#preview'), original)
    }
    assert.equal(await updates.isChecked(), false)
    assert(await page.isHidden('#updateSetup'))
    assert(await page.isHidden('#standardSetup'))
    assert(await page.isVisible('#lateSetup'))
    assert(await page.isVisible('#lateNext'))
    assert.equal(await page.getAttribute('#lateGuide', 'href'), '../../docs/late-updates.md')
    assert.equal(await page.textContent('#activate'), recipient)
    assert.deepEqual(await page.locator('#lateSetup pre, #lateNext pre').allTextContents(), [
      'node bin/orgkit.js keygen ../private-key/selector',
      'node examples/project-directory/publish-edition.mjs ../edition0 ../publisher-keys 0',
      'node examples/project-directory/refresh.mjs ../private/stack 1 ../edition1/policy.json NEXT_SHA256',
    ])
    await fits(320)
    for (const [field, invalid, valid] of [
      ['id', web.id, api.id],
      ['id', 'constructor', api.id],
      ['project', web.project, api.project],
      ['git', web.gitea.url.replace('acme/web', 'ACME/Web'), api.gitea.url],
      ['git', api.gitea.url + '?private=1', api.gitea.url],
      ['room', web.matrix.url.replace('%21web%3Aexample.org', '!web:EXAMPLE.org'), api.matrix.url],
      ['creator', 'two users', api.commitStatus.creator],
      ['context', '', api.commitStatus.context],
    ]) {
      await fill(field, invalid)
      assert(await button.isDisabled(), field)
      await fill(field, valid)
      assert(await button.isEnabled(), field)
    }
    await page.selectOption('#language', 'de')
    const later = page.getByRole('radio', { name: 'Spätere Versionen übernehmen' })
    assert(await later.isChecked())
    assert.equal(await page.getAttribute('#lateGuide', 'href'), '../../docs/spaetere-updates.md')
    assert.match(await page.textContent('#lateNext'), /getrennte Schritte/)
    assert.equal(await page.textContent('#activate'), recipient)
    await fits(320)
    await page.getByRole('radio', { name: 'Updates vorbereiten' }).check()
    assert.equal(await later.isChecked(), false)
    assert(await page.isHidden('#lateSetup'))
    assert(await page.isHidden('#lateNext'))
    assert.doesNotMatch(await page.textContent('#activate'), /recipient-key/)
    assert.equal(await page.getAttribute('#updateGuide', 'href'), '../../docs/organisationswechsel.md')
    assert.match(await page.textContent('#updateSetup'), /bestätigte Prüfsumme/)
    await fits(320)
    await later.check()
    await fits(1440)
    for (let i = 2; i < 12; i++) await page.click('#addTeam')
    assert.equal(await rows.count(), 12)
    assert(await page.isDisabled('#addTeam'))
    assert(await button.isDisabled())
    for (let i = 12; i > 2; i--) await rows.last().locator('button.remove').click()
    assert.equal(await rows.count(), 2)
    assert(await button.isEnabled())
    assert.equal(await page.textContent('#preview'), original)
    assert.equal(await page.textContent('#activate'), recipient)
    await mkdir(resolve(base, 'secrets'), { recursive: true })
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    try {
      assert.equal(download.suggestedFilename(), 'teams.json')
      await download.saveAs(settings)
      assert.deepEqual(await read(settings), { teams })
    } finally {
      await download.delete()
    }
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
  for (const member of teams)
    for (const { credentialFile } of [member.gitea, member.commitStatus, member.matrix])
      await writeFile(resolve(base, credentialFile), 'synthetic-' + credentialFile, {
        flag: 'wx',
        mode: 0o600,
      })
  const stack = resolve(base, 'organisation')
  const result = await activate(stack, settings, 4360)
  assert.equal(result.projects, 2)
  const company = await read(resolve(stack, 'company.json'))
  assert.deepEqual(company.nodes.projects.inputs, { web: web.project, api: api.project })
  const checks = await read(resolve(stack, 'worker/check/rule.json'))
  const issues = await read(resolve(stack, 'worker/issues/rule.json'))
  const { providers } = await read(resolve(stack, 'worker/policy.json'))
  for (const { id, project, commitStatus, gitea, matrix } of teams) {
    const prefix = 'projects/' + id + '/imported/imported/'
    const { context, creator } = commitStatus
    assert.deepEqual(checks.rules[prefix + 'check'], { context, creator })
    assert.deepEqual(issues.rules[prefix + 'desk/tracker'], {
      context,
      creator,
      project,
      destination: gitea.url,
    })
    for (const [slug, leaf, account] of [
      ['gitea', 'repo', commitStatus],
      ['gitea-status', 'check', commitStatus],
      ['gitea-issues', 'desk/tracker', gitea],
      ['matrix', 'desk/team', matrix],
    ]) {
      const actual = providers['forge/' + slug].connections[prefix + leaf]
      assert.equal(actual.destination, slug === 'matrix' ? matrix.url : gitea.url)
      assert.equal(actual.secretFiles.TOKEN, resolve(base, account.credentialFile))
    }
  }
  console.log('Offline organisation configurator activated two teams from the exported file')
}
