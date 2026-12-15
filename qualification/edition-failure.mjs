// SPDX-License-Identifier: MIT
// Only called by the disposable loopback portfolio exercise.
import assert from 'node:assert/strict'
import { lstat, mkdtemp, rename, rmdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pretty, sha } from '../core/io.js'
import { applyEdition } from '../examples/project-directory/adopt.mjs'

// Withhold only the Stock fixture's mounted credential. Leave the Hub, the
// worker, their journals and the services that keep Billing's receipts intact.
async function interrupt(dir, resume, owner, proposal) {
  const file = resolve(dir, resume ? 'stock-matrix.secret' : 'stock-ci.secret')
  const info = await lstat(file)
  assert(info.isFile() && info.nlink === 1)
  const offline = await mkdtemp(resolve(dir, 'offline-'))
  const saved = resolve(offline, 'credential')
  const { review, blueprintSha256, approval } = proposal
  await rename(file, saved)
  try {
    await assert.rejects(
      applyEdition(owner, review, blueprintSha256, approval),
      resume
        ? /projects\/stock\/imported\/imported\/desk\/team apply: .*Cannot read mounted secret/
        : /projects\/stock\/imported\/imported\/repo apply: .*Cannot read mounted secret/,
    )
  } finally {
    await rename(saved, file)
    await rmdir(offline)
  }
}

export async function recoverDeployment({
  dir,
  owner,
  planner,
  whileStopped,
  recover,
  proposal,
  job,
  resume,
}) {
  const { root, lock, revision } = await planner('workspace')
  const { revisions } = await owner('history')
  assert.equal(revision, resume ? 3 : 1)
  assert.equal(revisions[0].n, revision)
  const deliveries = await owner('deliveries')
  assert.deepEqual(
    deliveries.filter((item) => item.status === 'waiting'),
    [job],
  )
  await interrupt(dir, resume, owner, proposal)

  const paused = await owner('history')
  assert(paused.paused)
  assert.deepEqual(paused.revisions, revisions)
  assert.equal(paused.recovery.revision, revision)
  assert.equal(paused.recovery.operation, 'apply')
  const checkPaused = async () => {
    const workspace = await planner('workspace')
    assert.equal(workspace.paused, true)
    assert.equal(workspace.revision, revision)
    assert.deepEqual(workspace.root, root)
    assert.deepEqual(workspace.lock, lock)
    assert.deepEqual(await planner('history'), paused)
    assert.deepEqual(await owner('proposals'), [])
    await assert.rejects(owner('dispatch', {}), /No active workflow deployment/)
    assert.deepEqual(await owner('deliveries'), deliveries)
  }
  await checkPaused()
  await whileStopped(async () => {})
  await checkPaused()
  const pending = (await owner('status')).filter((item) => item.phase === 'pending')
  assert.deepEqual(
    pending.map((item) => item.id),
    ['projects/stock/imported/imported/' + (resume ? 'desk/team' : 'repo')],
  )
  const evidence = {}
  if (resume) {
    // Stock's Matrix resource changed. Its durable operation must finish
    // against the interrupted revision, even with no message sent yet.
    await assert.rejects(
      planner('plan', { revision, propose: false }),
      /Finish interrupted delivery with the previous plan before changing it/,
    )
    await checkPaused()
    evidence.blockedUnsafeRestore = true
  }

  const target = resume ? 'resume' : String(revision)
  const digest = sha(pretty(resume ? proposal.root : root))
  const expected = resume ? proposal.lock : lock
  const { historyReview } = await recover('PLANNER', 'preview', target, digest)
  assert.match(historyReview, /^[a-f0-9]{64}$/)
  assert.deepEqual(await owner('proposals'), [])
  const { review } = await recover('PLANNER', 'propose', target, digest, historyReview)
  assert.notEqual(review, proposal.review)
  const [submitted] = await owner('proposals')
  assert.equal(submitted.review, review)
  assert.equal(submitted.historyBound, true)
  assert.equal(submitted.historyReview, historyReview)
  assert.equal(submitted.restoreRevision, resume ? undefined : revision)
  assert.deepEqual(submitted.recovery, paused.recovery)
  assert.equal(submitted.resuming, resume)
  assert.equal(submitted.deliveryImpact, undefined)
  assert.deepEqual(submitted.workflows, proposal.workflows)
  assert.deepEqual(submitted.lock, expected)
  const { approval } = await recover('OPERATOR', 'inspect', review, digest)
  assert.match(approval, /^[a-f0-9]{64}$/)
  const result = await recover('OPERATOR', 'apply', review, digest, approval)
  assert.equal(result.applied, true)
  assert.equal(result.revision, revision + 1)
  assert.equal(result.resourceCount, 8)
  assert.deepEqual(result.lock, expected)
  const after = await owner('history')
  assert.equal(after.paused, undefined)
  assert.equal(after.recovery, undefined)
  assert.equal(after.revisions[0].n, result.revision)
  assert.deepEqual(after.revisions.slice(1), revisions)
  if (!resume) assert.equal(after.revisions[0].fingerprint, revisions[0].fingerprint)
  assert.deepEqual(await owner('deliveries'), deliveries)
  const status = await owner('status')
  assert.equal(status.length, 8)
  assert(status.every((item) => item.healthy && item.phase === 'ready'))
  const audit = []
  let afterRow = 0
  for (;;) {
    const { items, cursor } = await owner('audit', { after: afterRow })
    if (!items.length) break
    audit.push(...items.filter((row) => row.operation === 'apply' && row.actor === 'operator'))
    afterRow = cursor
  }
  const suffix = (resume ? ' resume ' : ' supersede ') + paused.recovery.id
  assert.deepEqual(
    audit.slice(-4).map(({ outcome, target }) => [outcome, target]),
    [
      ['started', 'planner@' + proposal.review],
      ['failed', 'planner@' + proposal.review],
      ['started', 'planner@' + review + suffix],
      ['succeeded', 'planner@' + review + suffix],
    ],
  )
  if (resume) evidence.resumedAfterFailure = submitted.resuming
  else evidence.restoredRevision = submitted.restoreRevision
  return { result, evidence }
}
