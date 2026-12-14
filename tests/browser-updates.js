import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { serve } from '../core/studio.js'
import { updateFixture } from './update-fixture.js'

export async function browserUpdates(base, page, click, shots) {
  const { policy, root, state, draft, updates } = await updateFixture(base)
  const original = await read(policy)
  const from = draft.nodes.source.use
  const to = updates.source
  const retained = 'forge/git@1.0.0'
  const expected = structuredClone(draft)
  expected.nodes.source.use = to
  const server = await serve({ policy, root, state })
  const url = 'http://127.0.0.1:' + server.address().port
  const dialog = page.getByRole('dialog')
  const choice = dialog.getByRole('combobox', { name: 'Update source', exact: true })
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const delta = (key) =>
    dialog.locator('.update-delta').filter({ has: page.getByText(key, { exact: true }) })
  const posts = []
  function observe(request) {
    if (request.method() === 'POST' && request.url().startsWith(url + '/api/'))
      posts.push(new URL(request.url()).pathname)
  }
  async function checkDraft(value) {
    await dialog.waitFor({ state: 'hidden' })
    await click('Code')
    const text = await dialog.getByRole('textbox', { name: 'Blueprint JSON' }).inputValue()
    assert.deepEqual(JSON.parse(text), value)
    await click('Close')
  }
  async function fits() {
    for (const element of [dialog, dialog.locator('.body')])
      assert.ok(await element.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  async function open() {
    await click(draft.title)
    await click('Review updates')
    assert.equal(await choice.inputValue(), '')
    assert.ok(await button('Preview changes').isDisabled())
    await choice.selectOption(to)
    await fits()
  }
  async function request(name) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === url + '/api/reviewupdate'),
      click(name),
    ])
    assert.equal(response.status(), 200)
    assert.deepEqual(response.request().postDataJSON(), { root: draft, updates })
    const result = await response.json()
    assert.deepEqual(result.changes, [{ node: 'source', from, to, kind: 'Blueprint' }])
    assert.deepEqual(result.warnings, ['approval-removed', 'automatic-action'])
    assert.deepEqual(result.bindings, [])
    assert.deepEqual(
      result.retained.find((r) => r.ref === retained),
      {
        ref: retained,
        kind: 'Component',
        sha256: original.sources.forge.snapshot[retained],
        signer: original.sources.forge.fingerprint,
      },
    )
    assert.equal(result.executed, false)
    assert.equal(result.published, false)
    assert.match(result.review, /^[a-f0-9]{64}$/)
    return result.review
  }
  async function preview(shot) {
    const review = await request('Preview changes')
    await dialog.getByText('Design preview', { exact: true }).waitFor()
    await dialog.getByText('A workflow no longer requires approval.', { exact: true }).waitFor()
    assert.deepEqual(await delta('source/notify').locator('dd strong').allTextContents(), [
      'Approval required',
      'Automatic',
    ])
    if (shot) await shots(shot)
    await dialog.getByText('Signed releases', { exact: true }).click()
    await dialog.getByText(review, { exact: true }).waitFor()
    for (const [ref, operation] of [
      [from, 'Removed'],
      [to, 'Added'],
      [retained, 'Retained'],
    ]) {
      const { fingerprint, snapshot } = original.sources[ref.split('/')[0]]
      const row = delta(ref)
      assert.ok((await row.innerText()).includes(operation))
      assert.deepEqual(await row.locator('code').allTextContents(), [snapshot[ref], fingerprint])
    }
    await fits()
    return review
  }
  try {
    page.on('request', observe)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url)
    await page.getByText('Design only', { exact: true }).waitFor()
    await open()
    assert.deepEqual(posts, [])
    await shots('update-selection')
    const review = await preview('update-review')
    await choice.selectOption('')
    assert.equal(await dialog.getByText('Design preview', { exact: true }).count(), 0)
    assert.equal(await button('Stage updates').count(), 0)
    assert.ok(await button('Preview changes').isDisabled())
    await choice.selectOption(to)
    assert.equal(await preview(), review)
    await click('Cancel')
    await checkDraft(draft)

    // Both catalogs are valid, but the same two releases now have another
    // signer. A preview from the first catalog cannot authorize this change.
    const alternate = await updateFixture(resolve(base, 'alternate'))
    const studio = (await read(alternate.policy)).sources.studio
    for (const key of ['location', 'publicKey'])
      studio[key] = resolve(dirname(alternate.policy), studio[key])
    assert.notEqual(studio.fingerprint, original.sources.studio.fingerprint)
    assert.deepEqual(studio.snapshot, original.sources.studio.snapshot)
    await open()
    assert.equal(await preview(), review)
    await write(policy, { ...original, sources: { ...original.sources, studio } })
    try {
      assert.notEqual(await request('Stage updates'), review)
      await dialog.getByRole('alert').filter({ hasText: 'The update review changed.' }).waitFor()
      assert.equal(await button('Stage updates').count(), 0)
      await shots('update-review-changed')
    } finally {
      await write(policy, original)
    }
    await click('Cancel')
    await checkDraft(draft)

    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    assert.equal(await preview('update-review-mobile'), review)
    await page.setViewportSize({ width: 320, height: 760 })
    await delta(retained).scrollIntoViewIfNeeded()
    await fits()
    await shots('update-retained-mobile')
    assert.equal(await request('Stage updates'), review)
    await dialog.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await checkDraft(expected)
    await click('Undo')
    await checkDraft(draft)
    assert.deepEqual(posts, Array(6).fill('/api/reviewupdate'))
    assert.deepEqual(await read(root), draft)
    assert.deepEqual(await read(policy), original)
    assert.equal(existsSync(state), false)
    console.log('Studio rechecked signed updates, blocked a changed signer and undid a draft-only edit')
  } finally {
    page.off('request', observe)
    await new Promise((done) => server.close(done))
  }
}
