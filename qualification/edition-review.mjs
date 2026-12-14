// SPDX-License-Identifier: MIT
// Exercise the actual Hub approvals and locks. No adapter or queue state is edited.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { pretty, read, sha } from '../core/io.js'
import { proposeEdition, inspectEdition, applyEdition } from '../examples/project-directory/adopt.mjs'

const label = 'engineering-gitea-ci-matrix'
const files = ['company.json', 'next-company.json', 'final-company.json']

export async function editionReview(installation, planner, owner, whileStopped, initial, url) {
  const { sources } = await read(resolve(installation, 'registry/policy.json'))
  const designs = await Promise.all(files.map((file) => read(resolve(installation, file))))
  const preserved = []
  let blockedRetarget = false

  async function cli(role, command, ...args) {
    const script = fileURLToPath(new URL('../examples/project-directory/adopt.mjs', import.meta.url))
    const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [script, command, new URL(url).port, ...args],
      {
        env: { PATH, SystemRoot, TEMP, TMP, TMPDIR, ORGKIT_TOKEN: process.env['ORGKIT_' + role] },
        timeout: 120000,
        windowsHide: true,
      },
    )
    return JSON.parse(stdout)
  }

  function verifyLock(lock, index) {
    const parent = '1.' + index + '.0'
    const project = '1.' + (index + 1) + '.0'
    const retained = { ...lock.selections }
    for (const [name, version] of [
      ['local/teams', parent],
      ['organisations/' + label, parent],
      ['departments/' + label, parent],
      ['forge/' + label, project],
      ['forge/desk-gitea-issues-matrix', project],
    ]) {
      const selected = Object.entries(lock.selections).filter(([ref]) => ref.startsWith(name + '@'))
      assert.equal(selected.length, 1)
      const digest = sources[name.split('/')[0]].snapshot[name + '@' + version]
      assert.match(digest, /^[a-f0-9]{64}$/)
      assert.deepEqual(selected[0][1], { version, sha256: digest })
      delete retained[selected[0][0]]
    }
    // The four components, four contracts and every worker connection must
    // stay on their original pins across both changes of blueprint.
    assert.equal(Object.keys(retained).length, 8)
    for (const [request, pin] of Object.entries(retained))
      assert.deepEqual(pin, initial.lock.selections[request])
    assert.deepEqual(lock.providers, initial.lock.providers)
    assert.deepEqual(lock.connections, initial.lock.connections)
  }

  async function active(index, revision = index + 1) {
    const workspace = await planner('workspace')
    assert.equal(workspace.revision, revision)
    assert.deepEqual(workspace.root, designs[index])
    verifyLock(workspace.lock, index)
    return workspace.lock
  }

  function verifyProposal(root, plan, proposal) {
    assert(plan.dualControl && proposal.protectDeliveries)
    assert.equal(proposal.review, plan.review)
    assert.equal(proposal.blueprintSha256, sha(pretty(root)))
    assert.deepEqual(proposal.root, root)
    assert.deepEqual(proposal.changes, plan.changes)
    assert.equal(plan.changes.length, 8)
  }

  async function propose(root) {
    const plan = await planner('plan', { root, propose: true })
    const [proposal] = await owner('proposals')
    verifyProposal(root, plan, proposal)
    return proposal
  }

  async function blockRetarget(job) {
    const changed = structuredClone(designs[0])
    assert.equal(changed.nodes.projects.inputs.billing, 'Billing')
    changed.nodes.projects.inputs.billing = 'Other-Billing'
    const { review, deliveryImpact } = await propose(changed)
    assert.deepEqual(deliveryImpact, [
      {
        name: job.name,
        target: job.target,
        destination: job.destination,
        change: 'changed',
        counts: { waiting: 1 },
        attempted: 0,
      },
    ])
    await assert.rejects(owner('apply', { review }), /Resolve or reject outstanding deliveries/)
    await owner('reject', { review })
    await active(0)
    assert.deepEqual(await owner('deliveries'), [job])
    blockedRetarget = true
  }

  async function deploy(index, revision, update) {
    const root = designs[index]
    let proposal
    if (update) {
      const digest = sha(pretty(root))
      const preview =
        index === 1
          ? await cli('PLANNER', 'propose', resolve(installation, files[index]), digest)
          : await proposeEdition(planner, root, digest)
      proposal = await inspectEdition(owner, preview.review, digest)
      if (index === 1) {
        const inspected = await cli('OPERATOR', 'inspect', preview.review, digest)
        assert.equal(preview.applied, false)
        assert.equal(inspected.applied, false)
        assert.equal(inspected.approval, proposal.approval)
        assert.deepEqual(inspected.changes, proposal.changes)
        assert.deepEqual(inspected.outputs, Object.keys(root.exports))
        assert.deepEqual(proposal.root, root)
        assert.equal(proposal.blueprintSha256, digest)
        assert.equal(proposal.protectDeliveries, true)
      } else verifyProposal(root, preview, proposal)
      assert.match(proposal.approval, /^[a-f0-9]{64}$/)
    } else {
      proposal = await propose(root)
    }
    // The first export adds aliases on tracker, so its dependent team
    // also updates. The second export changes only team. Never move a leaf.
    assert.deepEqual(
      proposal.changes,
      initial.changes.map((step) => {
        const affected =
          step.id.endsWith('/desk/team') || (index === 1 && step.id.endsWith('/desk/tracker'))
        return { ...step, operation: update && affected ? 'update' : 'check' }
      }),
    )
    assert.deepEqual(proposal.workflows, initial.workflows)
    assert.equal(proposal.deliveryImpact, undefined)
    verifyLock(proposal.lock, index)
    const { review } = proposal
    await assert.rejects(planner('apply', { review }))
    const result =
      update && index === 1
        ? await cli('OPERATOR', 'apply', review, proposal.blueprintSha256, proposal.approval)
        : update
          ? await applyEdition(owner, review, proposal.blueprintSha256, proposal.approval)
          : await owner('apply', { review })
    assert.equal(result.revision, revision)
    if (update && index === 1) {
      assert.equal(result.applied, true)
      assert.equal(result.resourceCount, 8)
    } else assert.equal(result.resources.length, 8)
    assert.deepEqual(await active(index, revision), proposal.lock)
    return { outputs: result.outputs, lock: proposal.lock }
  }

  async function advance(job) {
    const index = preserved.length + 1
    assert.equal(job.name, 'projects/billing/imported/imported/' + (index === 1 ? 'review' : 'notify'))
    assert.equal(job.status, 'waiting')
    assert.equal(job.attempts, 0)
    assert.equal(job.obsolete, false)
    const before = await active(index - 1)
    if (index === 1) await blockRetarget(job)
    const { outputs, lock } = await deploy(index, index + 1, true)
    assert.notDeepEqual(lock, before)
    assert.equal(outputs['tickets-billing'].opened, index - 1)
    assert.equal(outputs['tickets-stock'].opened, 0)
    const check = async () => {
      const waiting = (await owner('deliveries')).filter((item) => item.status === 'waiting')
      assert.deepEqual(waiting, [job])
      assert.deepEqual(await owner('dispatch', {}), [])
    }
    await check()
    if (index === 2) {
      assert.equal(outputs['notices-billing'].messages, 0)
      assert.equal(outputs['notices-stock'].messages, 0)
      await whileStopped(async () => {})
      await active(index)
      await check()
    }
    preserved.push(job.id)
  }

  async function finish() {
    assert(blockedRetarget)
    assert.equal(new Set(preserved).size, 2)
    // Reconcile exposes health only. Reapply the same locked design to see
    // the final output counters without another version change.
    const before = await active(2)
    const { outputs, lock } = await deploy(2, 4, false)
    assert.deepEqual(lock, before)
    for (const id of ['billing', 'stock']) {
      assert.equal(outputs['tickets-' + id].opened, 1)
      assert.equal(outputs['notices-' + id].messages, 1)
    }
    assert.deepEqual(await read(resolve(installation, files[0])), designs[0])
    return { nestedUpdates: preserved.length, preserved, blockedRetarget }
  }
  return { advance, finish }
}
