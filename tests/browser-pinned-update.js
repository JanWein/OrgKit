import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pretty, read, sha, write } from '../core/io.js'
import { openCatalog, publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { serve } from '../core/studio.js'
import { launch } from './team.js'

// The signed sales hub requests the same component by range as its parent
// requests exactly. A later publication changes only the nested resolution.
export async function browserPinnedUpdate(base, page, click, shots) {
  const dir = resolve(base, 'demo')
  const { policy } = await demo(dir)
  const root = resolve(base, 'contacts.json')
  const crm = 'atlas/sqlite-crm@'
  const range = crm + '^1.0.0'
  const hub = 'north/sales-hub@1.0.0'
  const draft = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/contacts',
    title: 'Contact directories',
    version: '1.0.0',
    nodes: { crm: { use: crm + '1.0.0' }, backup: { use: hub } },
    provides: { contacts: 'atlas/contacts@1.0.0' },
    exports: { contacts: 'crm.contacts' },
    metadata: { note: 'Keep both directories' },
  }
  await write(root, draft)
  const team = await launch(base, { root, dualControl: true })
  const dialog = page.getByRole('dialog')
  const pin = dialog.getByRole('checkbox', { name: 'Pin dependencies', exact: true })
  const choice = dialog.getByRole('combobox', { name: 'Update crm', exact: true })
  const wait = (text) => dialog.getByText(text, { exact: true }).waitFor()
  const response = (route) => page.waitForResponse((r) => r.url().endsWith('/' + route))
  async function fits() {
    for (const element of [dialog, dialog.locator('.body')])
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function signIn(role) {
    await page.goto(team.url)
    await page
      .getByLabel('Access token')
      .fill(process.env[team.keys[role]])
      .catch(() => {
        throw Error('Could not fill test login')
      })
    await click('Continue')
    const [workspace] = await Promise.all([response('workspace'), click('sales')])
    assert.equal((await workspace.json()).canPinUpdate, true)
    await page.getByText('Blueprint valid').waitFor()
  }
  async function download(blueprint) {
    await click(draft.title)
    const [file] = await Promise.all([page.waitForEvent('download'), click('Download blueprint')])
    const bytes = await readFile(await file.path())
    await file.delete()
    assert.equal(file.suggestedFilename(), 'contacts.json')
    assert.equal(sha(bytes), sha(pretty(blueprint)))
    assert.equal(bytes.toString(), pretty(blueprint))
  }
  async function stage(before, version, shot) {
    const alreadyPinned = !!before.metadata['orgkit.dependencies']
    const updates = { crm: crm + version }
    await click(draft.title)
    await click('Review updates')
    await choice.selectOption(updates.crm)
    assert.equal(await pin.isChecked(), alreadyPinned)
    assert.equal(await pin.isDisabled(), alreadyPinned)
    if (!alreadyPinned) await pin.check()
    async function review(button) {
      const [result] = await Promise.all([response('reviewupdate'), click(button)])
      assert.equal(result.status(), 200)
      assert.deepEqual(result.request().postDataJSON(), { root: before, updates, pin: true })
      return result.json()
    }
    const report = await review('Preview changes')
    if (!alreadyPinned) {
      await wait('Pinned blueprint')
      await pin.uncheck()
      assert.equal(await dialog.getByRole('button', { name: 'Stage updates' }).count(), 0)
      assert.equal(await dialog.getByText('Pinned blueprint', { exact: true }).count(), 0)
      await pin.check()
      assert.deepEqual(await review('Preview changes'), report)
    }
    const { dependencies, sha256 } = report.pinned
    const after = structuredClone(before)
    after.nodes.crm.use = updates.crm
    after.metadata['orgkit.dependencies'] = dependencies
    assert.equal(sha(pretty(after)), sha256)
    assert.equal(dependencies.apiVersion, 'orgkit/dependencies-v1')
    const catalog = await openCatalog(policy)
    const requests = [draft.provides.contacts, updates.crm, hub, range]
    assert.deepEqual(Object.keys(dependencies.selections).sort(), requests.sort())
    for (const request of requests) {
      const ref = request === range ? crm + '1.2.0' : request
      const { manifest, sha256, signer } = catalog.packages.get(ref)
      assert.deepEqual(dependencies.selections[request], { version: manifest.version, sha256, signer })
    }
    await wait('Pinned blueprint')
    await wait(sha256)
    await dialog.getByText('Frozen requests', { exact: true }).click()
    const frozen = dialog.locator('.update-pinned .update-delta')
    assert.equal(await frozen.count(), requests.length)
    for (const request of requests) {
      const row = frozen.filter({ has: page.getByText(request, { exact: true }) })
      assert.equal(await row.innerText(), request + ' → ' + dependencies.selections[request].version)
    }
    await fits()
    await shots(shot)
    assert.deepEqual(await review('Stage updates'), report)
    await dialog.waitFor({ state: 'hidden' })
    return after
  }
  let local
  try {
    const first = await team.planner('plan', { root: draft, propose: true })
    assert.equal(first.lock.selections[range].version, '1.1.0')
    await team.owner('apply', { review: first.review })
    const release = await read(resolve(examples, 'packages/atlas/sqlite-crm-1.1.0.json'))
    release.version = '1.2.0'
    await publish(release, resolve(dir, 'registries/atlas'), resolve(dir, 'keys/atlas.key'))
    local = await serve({ policy, root, state: resolve(base, 'local') })
    await page.setViewportSize({ width: 1440, height: 900 })
    const [workspace] = await Promise.all([
      response('workspace'),
      page.goto('http://127.0.0.1:' + local.address().port),
    ])
    assert.equal((await workspace.json()).canPinUpdate, true)
    await page.getByText('Blueprint valid').waitFor()
    const pinned = await stage(draft, '1.1.0', 'pin-update')
    await download(pinned)
    const digest = sha(pretty(pinned))
    await click('Deploy')
    await wait('Blueprint SHA-256')
    await wait(digest)
    await click('Cancel')
    await page.setViewportSize({ width: 320, height: 760 })
    const newer = await stage(pinned, '1.2.0', 'pin-update-mobile')
    await download(newer)
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('Undo')
    await download(pinned)
    await click('Undo')
    await download(draft)
    assert.deepEqual(await read(root), draft)

    await signIn('planner')
    const [conflict, proposed] = await Promise.all([response('plan'), stage(draft, '1.1.0', 'pin-hub')])
    assert.deepEqual(proposed, pinned)
    assert.equal(conflict.status(), 400)
    assert.equal(conflict.request().postDataJSON().upgrade, false)
    assert.match((await conflict.json()).error, /Blueprint dependency differs/)
    await click('Propose')
    const replan = dialog.getByRole('checkbox', { name: 'Use pinned versions for this plan' })
    assert.equal(
      await dialog.locator('.pin-conflict').innerText(),
      range + ' · Active 1.1.0 → Pinned 1.2.0',
    )
    assert.equal(await replan.isChecked(), false)
    assert.ok(await dialog.getByRole('button', { name: 'Submit proposal' }).isDisabled())
    await shots('pin-conflict')
    await page.setViewportSize({ width: 320, height: 760 })
    await fits()
    await shots('pin-conflict-mobile')
    const [resolved] = await Promise.all([response('plan'), replan.check()])
    assert.equal(resolved.request().postDataJSON().upgrade, true)
    const plan = await resolved.json()
    assert.equal(plan.blueprintSha256, digest)
    assert.equal(plan.lock.selections[range].version, '1.2.0')
    await wait('Blueprint SHA-256')
    await wait(digest)
    await fits()
    await page.setViewportSize({ width: 1440, height: 900 })
    await shots('pin-replan')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()
    const [proposal] = await team.owner('proposals')
    assert.equal(proposal.blueprintSha256, digest)
    assert.deepEqual(proposal.root, pinned)
    assert.deepEqual((await team.owner('workspace')).root, draft)
    await signIn('owner')
    await page.setViewportSize({ width: 390, height: 844 })
    await click('Workspace operations')
    await click('Proposals')
    await dialog.getByRole('button', { name: /^planner · / }).click()
    await wait('Review proposal')
    await wait('Blueprint SHA-256')
    await wait(digest)
    const comparison = dialog.getByRole('region', { name: 'Release comparison' })
    await comparison.getByText('Show changes', { exact: true }).click()
    const releases = comparison.locator('ul.release-changes > li')
    // The nested 1.1.0 becomes the direct dependency. Its bytes remain in
    // use, while the new 1.2.0 appears only through the unchanged sales hub.
    assert.equal(await releases.count(), 2)
    for (const [change, version, selection] of [
      ['removed', '1.0.0', first.lock.selections[crm + '1.0.0']],
      ['added', '1.2.0', plan.lock.selections[range]],
    ]) {
      const row = comparison.locator('ul.release-changes > li[data-change="' + change + '"]')
      assert.equal(await row.count(), 1)
      assert.ok((await row.innerText()).includes(crm + version))
      assert.ok((await row.locator('code').allTextContents()).includes(selection.sha256))
    }
    assert.equal(await comparison.locator('ul.output-changes > li').count(), 0)
    await fits()
    await shots('pin-approval-mobile')
    assert.equal((await team.owner('workspace')).revision, 1)
    await click('Approve deployment')
    await wait('Request completed')
    const active = await team.owner('workspace')
    assert.equal(active.revision, 2)
    assert.deepEqual(active.root, pinned)
    assert.equal(active.lock.selections[range].version, '1.2.0')
    console.log('Verified pinned downloads, Undo, lock conflict and dual-control deployment')
  } finally {
    if (local) await new Promise((done) => local.close(done))
    await team.close()
  }
}
