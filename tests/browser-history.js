import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { createInterface } from 'node:readline'

// Only consume the login file of this disposable instance. Never pipe access
// details to the test log, including Playwright's diagnostics on a failed fill.
async function credentials(child, base) {
  const lines = createInterface({ input: child.stdout, signal: AbortSignal.timeout(240000) })
  for await (const line of lines) {
    if (!line.startsWith('Private login file ')) continue
    const file = line.slice('Private login file '.length)
    assert.ok(/^okh-[\w-]+\/o\/demo-access\.txt$/.test(relative(base, file).replaceAll('\\', '/')))
    const login = (await readFile(file, 'utf8')).split(/\r?\n/)
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(login[0])) throw Error('Expected local Studio')
    return { file, login }
  }
  throw Error('Ticket history Studio did not start')
}

export async function browserHistory(base, page, click, shots) {
  await mkdir(base, { recursive: true })
  const child = spawn(
    process.execPath,
    ['qualification/portable/history.mjs', '.', '--studio', '--stdio-lifetime'],
    {
      windowsHide: true,
      env: { ...process.env, TMPDIR: base, TMP: base, TEMP: base },
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  )
  const closed = once(child, 'close')
  let file
  try {
    const access = await credentials(child, base)
    file = access.file
    const { login } = access
    const dialog = page.getByRole('dialog')
    const wait = (text) => page.getByText(text, { exact: true }).waitFor()
    async function signIn(role) {
      await page.goto(login[0])
      const token = login[login.indexOf(role) + 1]
      if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Missing demo credential')
      await page
        .getByLabel('Access token')
        .fill(token)
        .catch(() => {
          throw Error('Could not fill demo login')
        })
      await click('Continue')
      await click('engineering')
      if (role === 'Planner') {
        await wait('Blueprint valid')
        await page.locator('[data-id="tracker"] .node-head').click()
      } else {
        await click('Project operations')
      }
    }
    async function receipt() {
      await wait('Request completed')
      return JSON.parse(await dialog.locator('pre').textContent())
    }
    async function approve(transfer) {
      await click('Propose')
      await click('Submit proposal')
      await page.getByText(/Submitted for review/).waitFor()
      await signIn('Operator')
      await click('Proposals')
      await click('planner · 3 resources')
      await wait('Review proposal')
      const row = dialog.locator('.transfer-review')
      if (transfer) {
        const text = await row.innerText()
        for (const label of [
          'forge/tickets',
          'partner/tickets@1.1.0',
          'Port history',
          'records/ticket-history@1.0.0',
          'Separate snapshot schema',
          'Source data retained',
        ])
          assert.ok(text.includes(label), label)
        await shots('ticket-transfer-review')
        await page.setViewportSize({ width: 390, height: 844 })
        await shots('ticket-transfer-review-mobile')
        assert.ok(await dialog.locator('.body').evaluate((el) => el.scrollWidth <= el.clientWidth))
        await page.setViewportSize({ width: 1440, height: 900 })
      } else {
        assert.equal(await row.count(), 0)
      }
      await click('Approve deployment')
      const applied = await receipt()
      assert.equal(
        applied.changes.some((change) => change.operation === 'transfer'),
        transfer,
      )
      assert.equal(applied.outputs.queue.opened, 2)
      assert.equal(applied.outputs.channel.messages, transfer ? 1 : 2)
      await click('Revisions')
      await click('Reconcile now')
      await receipt()
    }
    async function recent(action) {
      await click('Actions')
      await click(action)
      await click('Invoke action')
      return (await receipt()).output
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn('Planner')
    await click('Replace component')
    await page.getByLabel('Replacement component').selectOption('partner/tickets@1.1.0')
    await page.getByLabel('Transfer port').selectOption('history')
    await shots('ticket-replacement')
    await click('Stage replacement')
    await wait('Transfer staged')
    await wait('Blueprint valid')
    await approve(true)
    await click('Deliveries')
    await wait('notify · waiting')
    await dialog.getByText(/Review ticket #2 opened for commit/).waitFor()
    await click('approve')
    await receipt()
    await click('Refresh activity')
    await click('Process due deliveries')
    assert.deepEqual(
      (await receipt()).map((job) => job.status),
      ['done'],
    )

    await signIn('Planner')
    await wait('Transfer complete')
    await shots('ticket-transfer-complete')
    await click('Remove transfer marker')
    await wait('Blueprint valid')
    await approve(false)
    const tickets = await recent('tracker · queue.recent')
    const messages = await recent('team · channel.recent')
    assert.deepEqual(
      tickets.map((ticket) => ticket.number),
      [2, 1],
    )
    assert.equal(messages.length, 2)
    for (const [i, { number, commit }] of tickets.entries())
      assert.ok(messages[i].text.includes('Review ticket #' + number + ' opened for commit ' + commit))
    await shots('ticket-transfer-notices')
    await signIn('Planner')
    await click('Code')
    const root = JSON.parse(await page.getByRole('textbox', { name: 'Blueprint JSON' }).inputValue())
    assert.equal(root.nodes.tracker.use, 'partner/tickets@1.1.0')
    assert.equal(Object.hasOwn(root.nodes.tracker, 'transfer'), false)
  } finally {
    child.stdin.end()
    const [code] = await closed
    assert.equal(code, 0)
  }
  assert.ok(!existsSync(file))
  console.log('Studio transferred ticket history and recovered the second team notice exactly once')
}
