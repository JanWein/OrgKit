import assert from 'node:assert/strict'
import { readFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { read, sha, write } from '../core/io.js'
import { publish } from '../core/registry.js'
import { demo, examples } from '../core/setup.js'
import { launch } from './team.js'

async function contacts(base) {
  const dir = resolve(base, 'demo')
  const { policy } = await demo(dir)
  const source = await read(resolve(examples, 'packages/atlas/sqlite-crm-1.1.0.json'))
  const target = { ...source, name: 'north/portable', title: 'Portable CRM', provider: 'north/local' }
  await publish(target, resolve(dir, 'registries/north'), resolve(dir, 'keys/north.key'))
  const file = resolve(examples, 'external/portable.mjs')
  const access = await read(policy)
  const migrate = [source.provides.contacts]
  access.providers[source.provider].migrate = migrate
  access.providers[target.provider] = {
    runner: 'node',
    file,
    sha256: sha(await readFile(file)),
    packages: [target.name],
    actions: ['atlas/contacts#search'],
    migrate,
  }
  await write(policy, access)
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/recovery',
    version: '1.0.0',
    title: 'Contact recovery',
    nodes: { crm: { use: source.name + '@' + source.version } },
    provides: source.provides,
    exports: { contacts: 'crm.contacts' },
  }
  const options = { root: resolve(base, 'root.json'), dualControl: true }
  await write(options.root, root)
  const replacement = target.name + '@' + target.version
  const desired = { ...root, nodes: { crm: { use: replacement, transfer: 'contacts' } } }
  return { options, desired, replacement, source }
}

function execute(file, sql) {
  const db = new DatabaseSync(file)
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}

// Interrupt revision persistence after a real transfer. The destination can change
// before recovery, so reimporting the snapshot would silently lose a contact edit.
export async function browserRecovery(base, page, click, shots) {
  const { options, desired, replacement, source } = await contacts(base)
  const state = resolve(base, 'control/project-sales')
  const current = async () => (await read(resolve(state, 'state.json'))).resources[0]
  const ledger = resolve(base, 'control/control.sqlite')
  let team = await launch(base, options)
  try {
    const initial = await team.planner('plan', { root: await read(options.root), propose: true })
    await team.owner('apply', { review: initial.review })
    const old = await current()
    const db = resolve(state, 'resources', old.key, 'crm.sqlite')
    execute(db, "UPDATE contacts SET name='Edited at source' WHERE id='c01'")
    const original = await readFile(db)
    const plan = await team.planner('plan', { root: desired, propose: true })
    assert.equal(plan.changes[0].operation, 'transfer')
    execute(
      ledger,
      "CREATE TRIGGER stop_revision BEFORE INSERT ON revisions WHEN NEW.n=2 BEGIN SELECT RAISE(ABORT,'interruption'); END",
    )
    await assert.rejects(team.owner('apply', { review: plan.review }), /HTTP 400/)
    execute(ledger, 'DROP TRIGGER stop_revision')
    const { recovery } = await team.planner('history')
    assert.equal(recovery.transfers, 1)
    await team.close()
    const records = resolve(state, 'resources', (await current()).key, 'records.json')
    const rows = await read(records)
    assert.equal(rows.find((r) => r.id === 'c01').name, 'Edited at source')
    rows.find((r) => r.id === 'c02').name = 'Edited during pause'
    await write(records, rows)

    team = await launch(base, options)
    const dialog = page.getByRole('dialog')
    const wait = (text) => dialog.getByText(text, { exact: true }).waitFor()
    async function signIn(role) {
      await page.goto(team.url)
      await page
        .getByLabel('Access token')
        .fill(process.env[team.keys[role]])
        .catch(() => {
          throw Error('Could not fill recovery login')
        })
      await click('Continue')
      await click('sales')
    }
    async function review() {
      await wait('Resume interrupted deployment')
      await wait('Original transfer plan')
      const row = await dialog.locator('.transfer-review').innerText()
      for (const label of [
        source.name,
        replacement,
        'Port contacts',
        source.provides.contacts,
        'Source data retained',
      ])
        assert.ok(row.includes(label), label)
      await wait('Current changes')
      assert.equal(await dialog.locator('em.check').textContent(), 'check')
    }
    async function request(button, expected) {
      const [sent] = await Promise.all([
        page.waitForRequest((req) => req.url().endsWith('/plan')),
        click(button),
      ])
      assert.deepEqual(sent.postDataJSON(), expected)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn('planner')
    await page.getByText(/Deployment paused\./).waitFor()
    await click('Operations')
    await click('Revisions')
    await dialog.getByText(/Based on revision #1 · 1 transfer/).waitFor()
    await request('Review interrupted deployment', { recovery: recovery.id })
    await wait('Review recovery')
    await review()
    await page.setViewportSize({ width: 390, height: 844 })
    for (const el of [dialog, dialog.locator('.body')])
      assert.ok(await el.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await shots('recovery-mobile')
    await request('Submit recovery', { recovery: recovery.id, propose: true })
    await wait('Request completed')
    assert.deepEqual((await team.owner('history')).recovery, recovery)
    const [proposal] = await team.owner('proposals')
    assert.equal(proposal.resuming, true)
    assert.deepEqual(proposal.root, desired)
    assert.deepEqual(proposal.originalTransfers, plan.changes)

    await page.setViewportSize({ width: 1440, height: 900 })
    // The operator can still review a recovery when a registry is offline.
    // Restore it before approval so the full workspace can reload on success.
    const registry = resolve(base, 'demo/registries/north')
    await rename(registry, registry + '-offline')
    try {
      await signIn('owner')
      await page.getByRole('heading', { name: 'Offline recovery' }).waitFor()
      await shots('recovery-offline')
      await click('Workspace operations')
      await click('Proposals')
      await dialog.getByRole('button', { name: /Resume interrupted deployment · planner/ }).click()
      await wait('Review proposal')
      await review()
    } finally {
      await rename(registry + '-offline', registry)
    }
    await shots('recovery-approval')
    await dialog.getByRole('button', { name: 'Approve deployment' }).scrollIntoViewIfNeeded()
    await shots('recovery-changes')
    await click('Approve deployment')
    await wait('Request completed')
    const result = JSON.parse(await dialog.locator('pre').textContent())
    assert.equal(result.revision, 2)
    assert.deepEqual(
      result.changes.map((c) => c.operation),
      ['check'],
    )
    assert.deepEqual(result.outputs.contacts, rows)
    assert.deepEqual(await read(records), rows)
    assert.deepEqual(
      (await read(resolve(state, 'retained.json'))).map((r) => r.key),
      [old.key],
    )
    assert.deepEqual(await readFile(db), original)
    const history = await team.planner('history')
    assert.ok(!history.paused && !history.recovery)
    assert.deepEqual(
      history.revisions.map((r) => r.n),
      [2, 1],
    )
    await click('Revisions')
    await dialog.getByRole('button', { name: 'Review #2' }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Review interrupted deployment' }).count(), 0)
    console.log('Studio resumed a paused transfer after restart without overwriting destination edits')
  } finally {
    await team.close()
  }
}
