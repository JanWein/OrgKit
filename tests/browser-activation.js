// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { reviewActivation } from '../core/activation.js'
import { hub } from '../core/hub.js'
import { write } from '../core/io.js'
import { activationFixture } from './activation-fixture.js'

// The same proposal appears under different action grants for the planner
// and the operator. Neither session should start the fixture's marker adapter.
export async function browserActivation(page, click, shots) {
  const cleanup = []
  const t = { after: (fn) => cleanup.push(fn) }
  const identities = {}
  function role(name, actions, extra = []) {
    const tokenEnv = 'ACTIVATION_UI_' + randomBytes(8).toString('hex')
    process.env[tokenEnv] = randomBytes(32).toString('hex')
    const grants = { permissions: ['catalog', 'plan', ...extra], actions }
    identities[name] = { tokenEnv, projects: { desk: grants, legacy: grants } }
  }
  let server
  const desktop = { width: 1440, height: 900 }
  try {
    const { file, options, propose } = await activationFixture(t, true)
    await propose((grant) => {
      grant.actions = ['forge/queue#open', 'forge/queue#recent']
      grant.readOnly = ['forge/queue#recent']
      grant.secretFiles = { INTERNAL: 'private-reference.txt' }
    })
    const { review } = await reviewActivation(options)
    const { activation } = await reviewActivation({ ...options, approve: review })
    const project = {
      root: options.root,
      policy: options.candidate,
      trustedLocal: true,
      dualControl: true,
      routes: { 'web.issues.changed->mobile.issues.open': 'review' },
    }
    role('observer', [])
    role('planner', ['mobile.issues.open', 'web.issues.recent'])
    role('operator', ['mobile.issues.open', 'mobile.issues.recent'], ['deploy', 'write'])
    const config = file('hub.json')
    await write(config, {
      apiVersion: 'orgkit/hub-v1',
      storage: 'control',
      projects: { desk: { ...project, activation }, legacy: project },
      identities,
    })
    server = await hub(config)
    const url = 'http://127.0.0.1:' + server.address().port
    const dialog = page.getByRole('dialog')
    const section = dialog.getByRole('region', { name: 'Activation review' })
    async function signIn(actor, project = 'desk') {
      await page.goto(url)
      await page
        .getByLabel('Access token')
        .fill(process.env[identities[actor].tokenEnv])
        .catch(() => {
          throw Error('Could not fill test login')
        })
      await click('Continue')
      await click(project)
      await page.getByText('Blueprint valid').waitFor()
    }
    async function checkActions(read, writeAccess) {
      await section.getByText('Activation at planning', { exact: true }).waitFor()
      const entries = section.getByRole('listitem')
      assert.equal(await entries.count(), 2)
      for (const [key, effect, access] of [
        [read, 'Read', 'Direct'],
        ['mobile.issues.open', 'Write', writeAccess],
      ]) {
        const row = entries.filter({ has: page.getByText(key, { exact: true }) })
        await row.getByText(effect, { exact: true }).waitFor()
        assert.ok((await row.innerText()).includes(access))
      }
      const text = await section.textContent()
      assert.doesNotMatch(text, /private-reference|INTERNAL|[\da-f]{64}/)
      for (const el of [dialog, dialog.locator('.body'), section])
        assert.ok(await el.evaluate((e) => e.scrollWidth <= e.clientWidth))
    }
    await page.setViewportSize(desktop)
    await signIn('observer', 'legacy')
    await click('Propose')
    await dialog.getByText('Inputs and resolved versions').waitFor()
    assert.equal(await section.count(), 0)
    await signIn('observer')
    await click('Propose')
    await section.getByText('No actions were visible to your role.').waitFor()
    assert.equal(await section.getByRole('listitem').count(), 0)

    await signIn('planner')
    await click('Propose')
    await checkActions('web.issues.recent', 'No direct write permission')
    await shots('activation-plan')
    await click('Submit proposal')
    await page.getByText(/Submitted for review/).waitFor()
    await signIn('operator')
    await page.setViewportSize({ width: 320, height: 760 })
    await click('Workspace operations')
    await click('Proposals')
    await click('planner · 2 resources')
    await dialog.getByText('Review proposal', { exact: true }).waitFor()
    await checkActions('mobile.issues.recent', 'Confirmation required')
    await section.scrollIntoViewIfNeeded()
    await shots('activation-proposal-mobile')
    await click('Reject proposal')
    await dialog.getByText('Request completed').waitFor()
    assert.equal(existsSync(file('unexpected-execution')), false)
    console.log('Studio showed role-specific activation rights on desktop and mobile without execution')
  } finally {
    for (const { tokenEnv } of Object.values(identities)) delete process.env[tokenEnv]
    if (server?.listening) await new Promise((done) => server.close(done))
    for (const remove of cleanup) await remove()
    await page.setViewportSize(desktop)
  }
}
