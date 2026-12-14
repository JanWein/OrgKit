import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { launch } from './team.js'

// Removing a workflow leaves its resources intact. A deployment review still
// needs to account for the delivery that was waiting on that particular route.
export async function browserDeliveryImpact(base, page, click, shots) {
  const root = resolve('examples/follow-up.json')
  const draft = await read(root)
  const changed = { ...draft, workflows: {} }
  const target = draft.workflows.followup.invoke
  const routes = { ['export.file.exported->' + target]: 'review' }
  const destination =
    'https://receiver.example.org/team/sales/inbox/customer-follow-up/priority-requests/'
  const impact = {
    name: 'followup',
    target,
    destination,
    change: 'removed',
    counts: { waiting: 1 },
    attempted: 0,
  }
  let team = await launch(base, { root, routes })
  const dialog = page.getByRole('dialog')
  const panel = dialog.locator('.delivery-impact')
  const route = panel.locator('.impact-route')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const wait = (text) => dialog.getByText(text, { exact: true }).waitFor()
  async function signIn(actor) {
    await page.goto(team.url)
    await page
      .getByLabel('Access token')
      .fill(process.env[team.keys[actor]])
      .catch(() => {
        throw Error('Could not fill test login')
      })
    await click('Continue')
    await click('sales')
    await page.getByText('Blueprint valid').waitFor()
  }
  async function plan(action) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === team.url + '/v1/projects/sales/plan'),
      click(action),
    ])
    assert.equal(response.status(), 200)
    assert.deepEqual(response.request().postDataJSON().root, changed)
    return response.json()
  }
  async function remove(actor) {
    await signIn(actor)
    await click(draft.title)
    await click('Event workflows')
    const preview = await plan('Remove workflow')
    await click('Close')
    await click(actor === 'owner' ? 'Deploy' : 'Propose')
    return preview
  }
  async function protectedPanel() {
    await wait('Delivery impact')
    assert.ok((await panel.innerText()).includes('Delivery protection is on.'))
  }
  async function checkImpact(blocked) {
    await wait('Delivery impact')
    for (const text of [
      impact.name,
      'Route removed',
      'Target · ' + target,
      'Destination · ' + destination,
      'Awaiting approval · 1',
      'Attempted · 0',
    ])
      await route.getByText(text, { exact: true }).waitFor()
    assert.equal((await panel.innerText()).includes('Deployment blocked'), blocked)
    assert.doesNotMatch(await panel.textContent(), /unused\.secret|fixture-credential|contacts\.csv/)
    for (const el of [dialog, dialog.locator('.body'), panel, route])
      assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth))
  }
  async function propose() {
    // This planner has no delivery permissions. The guard remains visible,
    // while only the authorized operator sees outstanding work on the route.
    const preview = await remove('planner')
    assert.equal(preview.protectDeliveries, true)
    assert.equal(preview.deliveryImpact, undefined)
    await protectedPanel()
    assert.equal(await route.count(), 0)
    assert.ok(await button('Submit proposal').isEnabled())
    const proposal = await plan('Submit proposal')
    assert.equal(proposal.deliveryImpact, undefined)
    await page.getByText(/Submitted for review/).waitFor()
    return proposal.review
  }
  async function openProposal() {
    await click('Proposals')
    await dialog.getByRole('button', { name: /^planner · / }).click()
    await wait('Review proposal')
    await protectedPanel()
  }
  try {
    // The test rejects the delivery before dispatch. No receiver is contacted.
    const policy = resolve(base, 'demo/policy.json')
    const config = await read(policy)
    const file = 'unused.secret'
    await writeFile(resolve(base, 'demo', file), 'fixture-credential')
    config.providers['north/tasks'].connections = {
      inbox: { package: 'north/inbox', destination, secretFiles: { TOKEN: file } },
    }
    await write(policy, config)
    const initial = await team.owner('plan', { root: draft })
    await team.owner('apply', { review: initial.review })
    const [job] = (await team.owner('deliverypage', {})).items
    assert.equal(job.status, 'waiting')
    assert.equal(job.destination, destination)
    await page.setViewportSize({ width: 1440, height: 900 })
    const advisory = await remove('owner')
    assert.deepEqual(advisory.deliveryImpact, [impact])
    assert.equal(advisory.protectDeliveries, undefined)
    await checkImpact(false)
    assert.ok(await button('Confirm deployment').isEnabled())
    await shots('impact-advisory')
    await click('Cancel')

    await team.close()
    team = await launch(base, { root, routes, protectDeliveries: true })
    const previous = await propose()
    const blocked = await remove('owner')
    assert.deepEqual(blocked.deliveryImpact, [impact])
    await checkImpact(true)
    assert.ok(await button('Confirm deployment').isDisabled())
    await shots('impact-blocked')
    await click('Cancel')
    await page.setViewportSize({ width: 320, height: 760 })
    await click('Workspace operations')
    await openProposal()
    await checkImpact(true)
    assert.ok(await button('Approve deployment').isDisabled())
    assert.ok(await button('Reject proposal').isEnabled())
    await panel.scrollIntoViewIfNeeded()
    await shots('impact-proposal-mobile')
    await route.scrollIntoViewIfNeeded()
    await shots('impact-route-mobile')
    await assert.rejects(team.owner('apply', { review: previous }), /Resolve or reject outstanding/)
    await click('Deliveries')
    await wait('followup · waiting')
    await click('reject')
    await wait('Request completed')
    const [rejected] = (await team.owner('deliverypage', {})).items
    assert.equal(rejected.id, job.id)
    assert.equal(rejected.status, 'rejected')
    assert.equal(rejected.attempts, 0)

    // The original proposal is a snapshot, even after the queue is cleared.
    await assert.rejects(team.owner('apply', { review: previous }), /Deliveries changed/)
    await openProposal()
    await checkImpact(true)
    assert.ok(await button('Approve deployment').isDisabled())
    await click('Reject proposal')
    await wait('Request completed')
    assert.deepEqual(await team.owner('proposals'), [])
    await click('Close')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('Deploy')
    const fresh = await plan('Refresh plan')
    assert.equal(fresh.deliveryImpact, undefined)
    await protectedPanel()
    assert.equal(await route.count(), 0)
    assert.ok(await button('Confirm deployment').isEnabled())
    await click('Cancel')
    assert.equal((await team.owner('workspace')).revision, 1)

    assert.notEqual(await propose(), previous)
    await signIn('owner')
    await click('Workspace operations')
    await openProposal()
    assert.equal(await route.count(), 0)
    assert.ok(await button('Approve deployment').isEnabled())
    await shots('impact-cleared')
    await click('Approve deployment')
    await wait('Request completed')
    const active = await team.owner('workspace')
    assert.equal(active.revision, 2)
    assert.deepEqual(active.root, changed)
    console.log('Verified delivery impact, protected removal, stale review and fresh approval')
  } finally {
    await team.close()
  }
}
