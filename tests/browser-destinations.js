import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { launch } from './team.js'

// Two instances use the same adapter. Only the first is targeted by the
// workflow. Leave its delivery waiting so no network request is dispatched.
export async function browserDestinations(base, page, click, shots) {
  const root = resolve(base, 'follow-up.json')
  const draft = await read('examples/follow-up.json')
  draft.nodes.archive = { use: draft.nodes.inbox.use, position: { x: 855, y: 0 } }
  await write(root, draft)
  const team = await launch(base, {
    root,
    routes: { 'export.file.exported->inbox.queue.open': 'review' },
  })
  const targets = {
    inbox: 'https://receiver.example.org/team/inbox/',
    archive: 'https://receiver.example.org/team/archive/' + 'a'.repeat(80) + '/',
  }
  const dialog = page.getByRole('dialog')
  const privateValues = /PRIVATE_PATH|local-only\.secret|fixture-credential/
  async function signIn(actor) {
    await page.goto(team.url)
    await page.getByLabel('Access token').fill(process.env[team.keys[actor]])
    await click('Continue')
    await click('sales')
    await page.getByText('Blueprint valid').waitFor()
  }
  async function checkReview() {
    const rows = dialog.locator('.row')
    for (const [id, url] of Object.entries(targets)) {
      const row = rows.filter({ has: page.getByText(id, { exact: true }) })
      await row.getByText('Destination · ' + url, { exact: true }).waitFor()
    }
    const labels = rows.getByText(/^Destination · /)
    assert.equal(await labels.count(), 2)
    assert.doesNotMatch(await dialog.textContent(), privateValues)
    for (const el of [dialog, dialog.locator('.body')])
      assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth))
  }
  try {
    const policy = resolve(base, 'demo/policy.json')
    const config = await read(policy)
    const file = 'local-only.secret'
    await writeFile(resolve(base, 'demo', file), 'fixture-credential')
    config.providers['north/tasks'].connections = Object.fromEntries(
      Object.entries(targets).map(([id, destination]) => [
        id,
        {
          package: 'north/inbox',
          destination,
          secretFiles: { TOKEN: file },
          paths: { PRIVATE_PATH: file },
        },
      ]),
    )
    await write(policy, config)
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn('planner')
    await click('Propose')
    await checkReview()
    await shots('destination-plan')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()

    await signIn('owner')
    await click('Deploy')
    await checkReview()
    await click('Cancel')
    await page.setViewportSize({ width: 390, height: 844 })
    await click('Workspace operations')
    await click('Proposals')
    await dialog.getByRole('button', { name: /^planner · / }).click()
    await checkReview()
    await shots('destination-approval')
    await click('Approve deployment')
    await dialog.getByText('Request completed').waitFor()
    await click('Deliveries')
    const job = dialog.locator('.delivery').filter({ hasText: 'followup · waiting' })
    await job.getByText('Destination · ' + targets.inbox, { exact: true }).waitFor()
    assert.doesNotMatch(await job.textContent(), privateValues)
    assert.ok(!(await job.textContent()).includes(targets.archive))
    await shots('destination-delivery')
  } finally {
    await team.close()
  }
}
