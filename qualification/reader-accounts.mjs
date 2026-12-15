// SPDX-License-Identifier: MIT
// Exercise the source page or an unpacked release with synthetic identities only.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

assert.ok(process.argv.length <= 3, 'Usage: node qualification/reader-accounts.mjs [accounts.html]')
const source = process.argv[2]
  ? pathToFileURL(process.argv[2])
  : new URL('../examples/portfolio-audit/accounts.html', import.meta.url)
assert.ok(existsSync(source), 'Missing offline reader account page')
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((path) => path && existsSync(path))
assert.ok(executablePath, 'Set CHROME_PATH to a Chromium browser executable')

// Both teams share each service, but have different resources, writers and readers.
const teams = ['billing', 'stock'].map((id, i) => ({
  id,
  project: ['Billing', 'Stock'][i],
  gitea: {
    url: 'https://git.example.org/forge/api/v1/repos/acme/' + id + '/',
    repositoryId: 100 + i,
    author: id + 'writer',
  },
  matrix: {
    url: 'https://chat.example.org/chat/_matrix/client/v3/rooms/%21' + id + '%3Aexample.org/',
    sender: '@' + id + 'sender:example.org',
  },
  commitStatus: { context: 'orgkit/verify', creator: id + 'ci' },
}))
const readers = teams.map(({ id, gitea, matrix }, i) => ({
  id,
  gitea: {
    url: gitea.url,
    credentialFile: id + '-audit.secret',
    login: id + 'observer',
    userId: 42 + i,
  },
  matrix: {
    url: matrix.url,
    credentialFile: id + '-observer.secret',
    userId: '@' + id + 'observer:example.org',
  },
}))

async function exercise(page) {
  const targets = page.locator('#targets[type=file]')
  const cards = page.locator('#teams article[data-id]')
  const field = (id, name) =>
    page.locator('#teams article[data-id="' + id + '"] input[name="' + name + '"]')
  const button = page.locator('#download')
  const sha = page.locator('#sha')
  const command = page.locator('#command')
  const load = (text, name = 'targets.json') =>
    targets.setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    })

  async function invalidTarget(text) {
    await load(text)
    const alert = page.locator('#error[role=alert]').filter({ hasText: /\S/ })
    await alert.waitFor()
    assert.ok((await alert.innerText()).trim())
    assert.doesNotMatch(await page.locator('body').innerText(), /private-marker/)
    assert.equal(await cards.count(), 0)
    assert.ok(await button.isDisabled())
  }

  async function fits(lang) {
    assert.equal(await page.locator('html').getAttribute('lang'), lang)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        lang + ' page overflows at width ' + width,
      )
    }
  }

  async function fillReaders() {
    await field('billing', 'login').waitFor()
    assert.equal(await cards.count(), 2)
    for (const { id, gitea, matrix } of readers) {
      assert.ok(await button.isDisabled())
      await field(id, 'login').fill(gitea.login)
      await field(id, 'gitId').fill(String(gitea.userId))
      await field(id, 'matrixId').fill(matrix.userId)
    }
  }

  async function download(filename = 'targets.json') {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
    try {
      assert.equal(file.suggestedFilename(), 'readers.json')
      const bytes = await readFile(await file.path())
      // Check the bytes actually delivered, including whitespace and final line endings.
      const digest = createHash('sha256').update(bytes).digest('hex')
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      assert.deepEqual(JSON.parse(text), { apiVersion: 'orgkit/portfolio-readers-v1', teams: readers })
      assert.equal(await sha.innerText(), digest)
      const expected =
        'node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers ' +
        filename +
        ' readers.json ' +
        digest
      assert.equal(await command.innerText(), expected)
      await page.evaluate(() => {
        window.copiedCommand = null
      })
      await page.locator('#copy').click()
      assert.equal(await page.evaluate(() => window.copiedCommand), expected)
      return digest
    } finally {
      await file.delete()
    }
  }

  async function invalidated(digest) {
    assert.ok(await button.isDisabled())
    for (const output of [sha, command]) assert.ok(!(await output.textContent()).includes(digest))
  }

  // Capture the copied command in this page alone, leaving the system clipboard untouched.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copiedCommand = text
        },
      },
    })
  })
  await page.goto(source.href)
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  const heading = page.locator('h1')
  const english = await heading.innerText()
  assert.ok(await button.isDisabled())
  await invalidTarget('{"private-marker":')
  const untrusted = 'test ; untrusted.json'
  await load(JSON.stringify({ teams }), untrusted)
  await fillReaders()

  const first = await download()
  await fits('en')
  await page.locator('#de').click()
  assert.notEqual(await heading.innerText(), english)
  await fits('de')
  assert.equal(await download(), first)

  // Start every challenge from a complete, exportable configuration.
  for (const [name, invalid] of [
    ['login', readers[0].gitea.login],
    ['login', readers[0].gitea.login.toUpperCase()],
    ['gitId', String(readers[0].gitea.userId)],
    ['matrixId', readers[0].matrix.userId],
    ['login', teams[0].gitea.author],
    ['login', teams[1].commitStatus.creator],
    ['matrixId', teams[0].matrix.sender],
    ['gitId', '0'],
    ['gitId', '9007199254740992'],
  ]) {
    const input = field('stock', name)
    const valid = await input.inputValue()
    await input.fill(invalid)
    await invalidated(first)
    await input.fill(valid)
    await page.locator('#download:enabled').waitFor()
  }
  await page.locator('#en').click()
  assert.equal(await heading.innerText(), english)
  readers[0].gitea.userId = 99
  await field('billing', 'gitId').fill('99')
  const second = await download()
  assert.notEqual(second, first)

  // A bad replacement file must not leave the previous private configuration available.
  const bad = structuredClone(teams)
  bad[1].gitea.url += '?token=private-marker'
  await invalidTarget(JSON.stringify({ teams: bad }))
  await invalidated(second)
  // The staged document changes the prescribed command, never the reader contents.
  const staged = {
    teams,
    initial: ['billing'],
    publisher: 'a'.repeat(64),
    versions: { '0.9.0': 'b'.repeat(64), '1.0.0': 'c'.repeat(64) },
  }
  await load(JSON.stringify(staged), untrusted)
  await fillReaders()
  assert.equal(await download('approved-targets.json'), second)
  await page.locator('#clear').click()
  assert.equal(await cards.count(), 0)
  assert.equal(await targets.inputValue(), '')
  await invalidated(second)
}

const browser = await chromium.launch({ executablePath, headless: true })
try {
  const context = await browser.newContext({ locale: 'en-US', offline: true, serviceWorkers: 'block' })
  const errors = []
  context.on('request', (request) => {
    if (request.url() !== source.href && !request.url().startsWith('blob:'))
      errors.push('Unexpected request')
  })
  await context.route(/^https?:/, (route) => route.abort())
  await context.routeWebSocket(/.*/, (socket) => {
    errors.push('Unexpected WebSocket')
    return socket.close()
  })
  const page = await context.newPage()
  page.on('pageerror', () => errors.push('Page error'))
  page.setDefaultTimeout(10000)
  await exercise(page)
  assert.deepEqual(errors, [])
  await context.close()
  console.log('Offline reader accounts validated in English and German for two teams')
} finally {
  await browser.close()
}
