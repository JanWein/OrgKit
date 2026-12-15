// SPDX-License-Identifier: MIT
// Exercise the actual Hub approvals and locks. No adapter or queue state is edited.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { pretty, read, sha } from '../core/io.js'
import { keygen } from '../core/registry.js'
import { proposeEdition, inspectEdition } from '../examples/project-directory/adopt.mjs'
import { publishEdition } from '../examples/project-directory/publish-edition.mjs'
import { recoverDeployment } from './edition-failure.mjs'
import { inspectLayers } from './layer-inbox.mjs'

const label = 'engineering-gitea-ci-matrix'
const files = ['company.json', 'next-company.json', 'final-company.json']

// The first trial creates each new edition only once there is a waiting job.
// The separate publisher trial receives all three in advance and admits them
// one at a time under exactly the same operator and queue checks.
export async function beginEditions(dir, published = false) {
  if (published) {
    const inbox = process.env.ORGKIT_EDITION_INBOX
    const { signers, policies } = await inspectLayers(inbox, process.env.ORGKIT_EDITION_ANCHOR)
    assert.deepEqual(signers, {
      forge: process.env.ORGKIT_FORGE_SIGNER,
      departments: process.env.ORGKIT_DEPARTMENTS_SIGNER,
      organisations: process.env.ORGKIT_ORGANISATIONS_SIGNER,
    })
    const editions = policies.map((sha256, stage) => ({
      policy: resolve(inbox, String(stage), 'policy.json'),
      sha256,
    }))
    const { privateKey } = await keygen(resolve(dir, 'recipient-keys/local'))
    return {
      authority: editions[0],
      recipientKey: privateKey,
      next: (stage) => editions[stage],
      received: {
        publisherJobs: Object.keys(signers).length,
        receivedEditions: editions.length,
        issuerKeysAtRecipient: 0,
      },
    }
  }
  const keys = resolve(dir, 'publisher-keys')
  const { privateKey } = await keygen(resolve(dir, 'recipient-keys/local'))
  let authority = await publishEdition(resolve(dir, 'edition-0'), keys, 0)
  return {
    authority,
    recipientKey: privateKey,
    async next(stage) {
      authority = await publishEdition(resolve(dir, 'edition-' + stage), keys, stage, authority)
      return authority
    },
  }
}

export async function editionReview(installation, planner, owner, whileStopped, initial, url, series) {
  const policyFile = resolve(installation, 'policy.json')
  const workerFile = resolve(installation, 'worker/policy.json')
  const worker = await readFile(workerFile)
  const original = await read(policyFile)
  let sources = original.sources
  const designs = [await read(resolve(installation, files[0]))]
  const preserved = []
  let blockedRetarget = false
  let latePublications = 0
  let activeUnchanged = 0
  const recovery = {}

  async function command(name, args, role) {
    const script = fileURLToPath(
      new URL('../examples/project-directory/' + name + '.mjs', import.meta.url),
    )
    const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
    const env = { PATH, SystemRoot, TEMP, TMP, TMPDIR }
    if (role) env.ORGKIT_TOKEN = process.env['ORGKIT_' + role]
    const { stdout } = await promisify(execFile)(process.execPath, [script, ...args], {
      env,
      timeout: 120000,
      windowsHide: true,
    })
    return JSON.parse(stdout)
  }
  const cli = (role, action, ...args) => command('adopt', [action, new URL(url).port, ...args], role)
  const recover = (role, action, ...args) =>
    command('recover', [action, new URL(url).port, ...args], role)

  function releases(index) {
    const parent = '1.' + index + '.0'
    const project = '1.' + (index + 1) + '.0'
    return [
      ['local/teams', parent],
      ['organisations/' + label, parent],
      ['departments/' + label, parent],
      ['forge/' + label, project],
      ['forge/desk-gitea-issues-matrix', project],
    ]
  }

  function verifyLock(lock, index) {
    const retained = { ...lock.selections }
    for (const [name, version] of releases(index)) {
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

  async function active(index, revision = index === 0 ? 1 : index + 2) {
    const workspace = await planner('workspace')
    assert(!workspace.paused)
    assert.equal(workspace.revision, revision)
    assert.deepEqual(workspace.root, designs[index])
    assert.deepEqual(workspace.inputs, {})
    // The catalog can expand without changing the deployed root or its lock.
    const catalog = new Map(
      workspace.packages.map(({ manifest, sha256, signer }) => [
        manifest.name + '@' + manifest.version,
        { sha256, signer },
      ]),
    )
    assert.equal(catalog.size, 8 + 5 * designs.length)
    for (const stage of [0, 1, 2]) {
      for (const [name, version] of releases(stage)) {
        const ref = name + '@' + version
        const ns = name.split('/')[0]
        if (stage >= designs.length) assert(!catalog.has(ref))
        else
          assert.deepEqual(catalog.get(ref), {
            sha256: sources[ns].snapshot[ref],
            signer: original.sources[ns].fingerprint,
          })
      }
    }
    verifyLock(workspace.lock, index)
    return workspace.lock
  }

  async function refresh(index, before, job) {
    const candidate = resolve(installation, files[index])
    await assert.rejects(readFile(candidate), { code: 'ENOENT' })
    const { policy, sha256 } = await series.next(index)
    if (!series.received) latePublications++
    const args = [installation, String(index), policy, sha256]
    const preview = await command('refresh', args)
    assert.equal(preview.installed, false)
    assert.match(preview.review, /^[a-f0-9]{64}$/)
    await assert.rejects(readFile(candidate), { code: 'ENOENT' })
    assert.deepEqual(await active(index - 1), before)
    const installed = await command('refresh', [
      ...args,
      '--review',
      preview.review,
      '--recipient-key',
      series.recipientKey,
    ])
    assert.equal(installed.installed, true)
    assert.equal(installed.review, preview.review)
    assert.equal(installed.sha256, preview.sha256)
    assert.equal(sha(await readFile(candidate)), preview.sha256)
    designs.push(await read(candidate))
    const updated = await read(policyFile)
    assert.deepEqual(updated.providers, original.providers)
    sources = updated.sources
    assert.deepEqual(await readFile(workerFile), worker)
    assert.deepEqual(await active(index - 1), before)
    assert.deepEqual(await owner('proposals'), [])
    assert.deepEqual(
      (await owner('deliveries')).filter((item) => item.status === 'waiting'),
      [job],
    )
    activeUnchanged++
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

  async function reviewDeployment(index, update) {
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
    return proposal
  }

  async function deploy(index, revision, update) {
    const proposal = await reviewDeployment(index, update)
    const { review } = proposal
    const result = update
      ? await cli('OPERATOR', 'apply', review, proposal.blueprintSha256, proposal.approval)
      : await owner('apply', { review })
    assert.equal(result.revision, revision)
    if (update) {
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
    await refresh(index, before, job)
    const proposal = await reviewDeployment(index, true)
    const recovered = await recoverDeployment({
      dir: dirname(installation),
      owner,
      planner,
      whileStopped,
      recover,
      proposal,
      job,
      resume: index === 2,
    })
    Object.assign(recovery, recovered.evidence)
    let result = recovered.result
    if (index === 1) {
      assert.deepEqual(await active(0, 2), before)
      // Restoring revision one consumed the interrupted proposal. Start a
      // fresh review before adopting the ticket exports as revision three.
      result = await deploy(index, 3, true)
    } else assert.deepEqual(await active(2, 4), proposal.lock)
    const { outputs, lock } = result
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
    const { outputs, lock } = await deploy(2, 5, false)
    assert.deepEqual(lock, before)
    for (const id of ['billing', 'stock']) {
      assert.equal(outputs['tickets-' + id].opened, 1)
      assert.equal(outputs['notices-' + id].messages, 1)
    }
    assert.deepEqual(await read(resolve(installation, files[0])), designs[0])
    return {
      nestedUpdates: preserved.length,
      preserved,
      blockedRetarget,
      latePublications,
      activeUnchanged,
      ...recovery,
      ...series.received,
    }
  }
  return { advance, finish }
}
