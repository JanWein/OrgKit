// Run only with the disposable loopback services from qualification/projects.py
// or tests/project-destinations.test.js. Never approve deliveries to external hosts.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { read, sha, write } from '../core/io.js'
import { projectPortfolio } from '../examples/projects/portfolio.mjs'
import { portfolioRelease } from '../examples/projects/portfolio-release.mjs'
import { launchOffice } from '../tests/office-stack.js'
import { beginEditions, editionReview } from './edition-review.mjs'

let phase = 'fixture'
// Run the standalone reader without any Hub, worker or registry credentials.
function audit(command, args, refuse = false) {
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const result = spawnSync(
    process.execPath,
    [resolve(process.env.ORGKIT_AUDIT_ENTRY || 'examples/portfolio-audit/audit.mjs'), command, ...args],
    {
      env: { PATH, SystemRoot, TEMP, TMP, TMPDIR },
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
    },
  )
  assert(!result.error && result.status !== null)
  if (refuse) {
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Portfolio audit failed\./)
    if (typeof refuse === 'string') assert.equal(result.stderr.trim(), refuse)
    assert.equal(result.stdout, '')
    return
  }
  assert.equal(result.status, 0)
  const report = JSON.parse(result.stdout)
  if (command === 'check-readers') return report
  assert.equal(report.teams, 2)
  if (command !== 'prepare') assert.equal(report.pairs, 2)
  if (command !== 'verify' && command !== 'verify-as') assert.match(report.sha256, /^[a-f0-9]{64}$/)
  return report
}

// Shared by the two real-service trials. Only the disposable reader copies
// change. The original controller, worker and legacy credentials stay intact.
export async function preflightReaders(dir, teams, run) {
  const file = (name) => resolve(dir, 'readers', name)
  const config = file('readers.json')
  const bytes = await readFile(config)
  const document = JSON.parse(bytes)
  const expected = teams.map(({ id, gitea, matrix, commitStatus }, index) => {
    const login = commitStatus.creator + 'observer'
    const { userId } = document.teams[index].gitea
    assert(Number.isSafeInteger(userId) && userId > 0)
    return {
      id,
      gitea: { url: gitea.url, credentialFile: id + '-audit.secret', login, userId },
      matrix: {
        url: matrix.url,
        credentialFile: id + '-observer.secret',
        userId: '@' + login + ':localhost',
      },
    }
  })
  assert.deepEqual(document, { apiVersion: 'orgkit/portfolio-readers-v1', teams: expected })
  const pinned = [config, sha(bytes)]
  const readers = { gitea: 2, matrix: 2 }
  const targets = resolve(dir, 'targets.json')
  assert.deepEqual(run('check-readers', [targets, ...pinned]), { readers })

  async function rotate(readerTrial, verify, partial) {
    const initial = verify(pinned)
    assert.deepEqual(initial.readers, readers)
    const billing = expected[0]
    assert.equal(billing.id, 'billing')
    const renewed = {}
    const writerRejected = {}
    for (const service of ['gitea', 'matrix']) {
      const current = file(billing[service].credentialFile)
      const next = resolve(dir, 'billing-renewed-' + service + '.secret')
      assert(!(await readFile(current)).equals(await readFile(next)))
      try {
        await copyFile(resolve(dir, 'billing-' + service + '.secret'), current)
        // The working writer can actually read the approved evidence. Only
        // the additional identity requirement should refuse the same files.
        const { readers: _, ...legacy } = initial
        assert.deepEqual(verify([file('access.json')]), legacy)
        const label = service === 'gitea' ? 'Gitea' : 'Matrix'
        verify(pinned, 'Portfolio audit failed. Please confirm the ' + label + ' reader account.')
        writerRejected[service] = true
      } finally {
        await copyFile(next, current)
      }
      assert.deepEqual(verify(pinned), initial)
      renewed[service] = 1
    }
    console.log(
      JSON.stringify({ readerTrial, readers, renewed, writerRejected, afterTeardown: true, partial }),
    )
  }
  return { pinned, rotate }
}

async function trial() {
  const nested = process.argv[3] === '--organisation'
  const checkReaders = process.argv[3] === '--check-readers'
  const published = nested && process.argv[4] === '--published-layers'
  assert.equal(process.argv.length, published ? 5 : nested || checkReaders ? 4 : 3)
  const account = published ? 'orgkitlayers' : nested ? 'orgkitdept' : 'orgkit'
  const path = ({ id }) => 'projects/' + id + (nested ? '/imported/imported' : '')
  const dir = resolve(process.argv[2])
  const file = resolve(dir, 'portfolio.json')
  const { teams } = await read(file)
  assert.deepEqual(
    teams.map((t) => [t.id, t.project]),
    [
      ['billing', 'Billing'],
      ['stock', 'Stock'],
    ],
  )
  for (const { id, gitea, commitStatus, matrix } of teams) {
    assert.equal(new URL(gitea.url).origin, 'http://127.0.0.1:' + new URL(gitea.url).port)
    assert.equal(new URL(gitea.url).pathname, '/api/v1/repos/' + account + id + '/' + id + '/')
    assert.match(
      matrix.url,
      /^http:\/\/127\.0\.0\.1:\d+\/_matrix\/client\/v3\/rooms\/%21[\w.-]+(?:%3Alocalhost)?\/$/,
    )
    assert.equal(gitea.credentialFile, id + '-gitea.secret')
    assert.equal(matrix.credentialFile, id + '-matrix.secret')
    assert.deepEqual(commitStatus, {
      creator: account + id,
      context: 'orgkit/verify',
      credentialFile: id + '-ci.secret',
    })
  }
  phase = 'check observer identities before deployment'
  const observers = checkReaders && (await preflightReaders(dir, teams, audit))
  const installation = resolve(dir, 'recipient')
  if (published) phase = 'verify public publisher artifacts'
  const series = nested && (await beginEditions(dir, published))
  async function install(base, settings) {
    if (nested) {
      phase = 'activate the signed organisation'
      const { activate } = await import('../examples/project-directory/activate.mjs')
      return activate(base, settings, 4344, series.authority, { recipientKey: series.recipientKey })
    }
    phase = 'issuer'
    const { archive, sha256, publisher, source } = await portfolioRelease(
      resolve(dir, 'issuer'),
      teams.map(({ id, project }) => ({ id, project })),
    )
    phase = 'adoption'
    const transfer = { archive, sha256, publisher, publicKey: source.publicKey }
    const stack = await projectPortfolio(base, settings, 4344, transfer)
    assert.deepEqual(await readFile(resolve(base, 'Outbox/blueprint.json')), await readFile(archive))
    return stack
  }
  const { api, url, close, apply, whileStopped } = await launchOffice(installation, file, install)
  const policyFile = resolve(installation, 'policy.json')
  // Only the external controller changes Gitea. Each signal follows a committed status.
  const controller = createInterface({ input: process.stdin, terminal: false })
  const signals = controller[Symbol.asyncIterator]()
  async function checkpoint(name, data, reply) {
    await write(resolve(dir, name + '.json'), data)
    assert.deepEqual(await signals.next(), { value: reply, done: false })
  }
  try {
    const project = 'portfolio'
    const owner = api('operator', project),
      planner = api('planner', project),
      agent = api('agent', project)
    const get = async (team, port, action = 'recent') =>
      (await agent('invoke', { id: path(team), port, action, input: {} })).output
    const [first, second] = teams
    phase = 'deployment preview'
    const { root, dualControl } = await planner('workspace')
    assert(dualControl)
    if (!nested) assert.equal(root.nodes.projects.use, 'forge/live-portfolio@1.0.0')
    const plan = await planner('plan', { root, propose: true })
    const [proposal] = await owner('proposals')
    assert.deepEqual(proposal.changes, plan.changes)
    assert.equal(plan.changes.length, 8)
    for (const team of teams) {
      for (const leaf of ['repo', 'check', 'desk/tracker', 'desk/team']) {
        const step = plan.changes.find((c) => c.id === path(team) + '/' + leaf)
        assert.equal(step.destination, leaf === 'desk/team' ? team.matrix.url : team.gitea.url)
      }
    }
    assert.doesNotMatch(JSON.stringify(proposal), /\.secret|secretFiles|TOKEN|credentialFile/)
    phase = 'record the reviewed destinations'
    const proposed = resolve(dir, 'proposal.json')
    const review = resolve(dir, 'review.json')
    const receipt = resolve(dir, 'receipt.json')
    const access = resolve(dir, 'access.json')
    // Portfolio Audit binds the original resource paths and worker programs.
    // The nested exercise checks actual issue and event IDs with service observers.
    let prepared
    if (!nested) {
      await write(proposed, proposal)
      prepared = audit('prepare', [proposed, resolve(dir, 'targets.json'), review])
      assert.equal(sha(await readFile(review)), prepared.sha256)
    }
    await assert.rejects(planner('apply', { review: plan.review }))
    phase = 'deployment'
    const result = await owner('apply', { review: plan.review })
    assert.equal(result.resources.length, 8)
    const commits = {}
    for (const team of teams) {
      const {
        id,
        project,
        commitStatus: { context, creator },
      } = team
      const { commit } = result.outputs[id]
      assert.match(commit, /^[a-f0-9]{40}$/)
      commits[id] = commit
      assert.deepEqual(await get(team, 'head', 'current'), { project, commit })
      assert.deepEqual(result.outputs[id], {
        project,
        commit,
        context,
        creator,
        state: team === first ? 'success' : 'pending',
      })
      for (const port of ['queue', 'channel']) assert.deepEqual(await get(team, port), [])
    }
    assert.notEqual(commits.billing, commits.stock)
    const editions =
      nested && (await editionReview(installation, planner, owner, whileStopped, proposal, url, series))
    async function deliver(team) {
      const prefix = path(team),
        commit = commits[team.id]
      const head = { project: team.project, commit }
      for (const [name, target, destination] of [
        ['review', 'queue.open', team.gitea.url],
        ['notify', 'channel.post', team.matrix.url],
      ]) {
        phase = team.id + ' ' + name
        const waiting = (await owner('deliveries')).filter((j) => j.status === 'waiting')
        assert.equal(waiting.length, 1)
        const [job] = waiting
        assert.equal(job.name, prefix + '/' + name)
        assert.equal(job.destination, destination)
        assert.equal(job.target, prefix + '/desk.' + target)
        if (name === 'review') assert.deepEqual(job.input, head)
        else {
          assert.deepEqual(await get(team, 'queue'), [{ ...head, number: 1 }])
          assert.equal(
            job.input.text,
            team.project + ' · Review ticket #1 opened for commit ' + commit + '.',
          )
        }
        assert.deepEqual(await get(team, 'channel'), [])
        assert.deepEqual(await owner('dispatch', {}), [])
        const approved = { id: job.id, decision: 'approve' }
        await assert.rejects(agent('decide', approved))
        if (editions && team === first) {
          phase = 'update organisation during ' + name + ' review'
          await editions.advance(job)
        }
        // The plan must identify the original repository or room, even though
        // destroy has no desired graph. Only the operator can see queue data.
        let retirement
        if (team === first) {
          phase = 'review ' + name + ' before teardown'
          retirement = await planner('plan', { destroy: true, propose: true })
          assert(!Object.hasOwn(retirement, 'deliveryImpact'))
          const [proposal] = await owner('proposals')
          assert.equal(proposal.review, retirement.review)
          assert.deepEqual(proposal.deliveryImpact, [
            {
              name: job.name,
              target: job.target,
              destination,
              change: 'removed',
              counts: { waiting: 1 },
              attempted: 0,
            },
          ])
          if (nested) {
            assert.equal(proposal.protectDeliveries, true)
            await assert.rejects(
              owner('apply', { review: retirement.review, confirm: project }),
              /Resolve or reject outstanding deliveries/,
            )
          }
        }
        await owner('decide', approved)
        if (retirement) {
          phase = 'block stale teardown after ' + name + ' approval'
          const { review } = retirement
          await assert.rejects(owner('apply', { review, confirm: project }), /Deliveries changed/)
          await owner('reject', { review })
          const [pending] = await owner('deliveries')
          assert.equal(pending.id, job.id)
          assert.equal(pending.status, 'pending')
          assert.equal(pending.obsolete, false)
        }
        if (team === first && name === 'review') {
          phase = 'refuse a failed check after approval'
          const review = { commit, id: job.id }
          await checkpoint('billing-approved', review, 'billing-failure')
          // No reconciliation has refreshed the monitor. The writer must query Gitea.
          assert.equal((await get(team, 'result', 'current')).state, 'success')
          assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'failed' }])
          const failed = await owner('deliveries')
          assert.equal(failed.length, 1)
          assert.equal(failed[0].id, job.id)
          assert.equal(failed[0].attempts, 1)
          assert.equal(failed[0].status, 'failed')
          for (const project of teams)
            for (const port of ['queue', 'channel']) assert.deepEqual(await get(project, port), [])
          phase = 'retry the same approved ticket after CI recovery'
          await checkpoint('billing-blocked', review, 'billing-recovered')
          assert.deepEqual(await owner('dispatch', {}), [])
          const retry = { id: job.id, decision: 'retry' }
          await assert.rejects(agent('decide', retry))
          await owner('decide', retry)
        }
        if (team === first && name === 'notify') {
          phase = 'refuse a room change after approval'
          const policy = await read(policyFile)
          const changed = structuredClone(policy)
          changed.providers['forge/matrix'].connections[prefix + '/desk/team'].destination =
            second.matrix.url
          await write(policyFile, changed)
          try {
            await assert.rejects(owner('reconcile', {}), /lock|connection/i)
            assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'failed' }])
            await assert.rejects(owner('decide', { id: job.id, decision: 'retry' }), /lock|connection/i)
          } finally {
            await write(policyFile, policy)
          }
          assert.deepEqual(await get(team, 'channel'), [])
          assert.deepEqual(await owner('dispatch', {}), [])
          await owner('decide', { id: job.id, decision: 'retry' })
        }
        phase = 'dispatch ' + team.id + ' ' + name
        assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
        if (team === first && name === 'review') {
          const [delivered] = await owner('deliveries')
          assert.equal(delivered.id, job.id)
          assert.equal(delivered.attempts, 2)
        }
        await owner('reconcile', {})
      }
      const notices = await get(team, 'channel')
      assert.equal(notices.length, 1)
      assert(notices[0].text.includes(commit))
    }
    await deliver(first)
    phase = 'verify isolation'
    assert.equal((await get(second, 'result', 'current')).state, 'pending')
    for (const port of ['queue', 'channel']) assert.deepEqual(await get(second, port), [])
    await checkpoint('first-project', commits, 'success')
    await owner('reconcile', {})
    assert.equal((await get(second, 'result', 'current')).state, 'success')
    await deliver(second)
    if (editions) {
      phase = 'confirm final organisation counters'
      await write(resolve(dir, 'organisation-updates.json'), await editions.finish())
    }
    phase = 'readback and teardown'
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 4)
    assert(jobs.every((j) => j.status === 'done'))
    assert.deepEqual(await owner('dispatch', {}), [])
    const status = await owner('status')
    assert.equal(status.length, 8)
    assert(status.every((r) => r.healthy))
    if (nested) {
      phase = 'verify nested deliveries after restart'
      await whileStopped(async () => {})
      assert.deepEqual(await owner('deliveries'), jobs)
      const records = {}
      for (const team of teams) {
        const commit = commits[team.id]
        const job = jobs.find((entry) => entry.name === path(team) + '/review')
        assert.deepEqual(await get(team, 'queue'), [{ project: team.project, commit, number: 1 }])
        const notices = await get(team, 'channel')
        assert.equal(notices.length, 1)
        assert.match(notices[0].reference, /^\$/)
        records[team.id] = { id: job.id, reference: notices[0].reference }
      }
      phase = 'disconnect nested organisation'
      assert.equal((await apply(project)).removed.length, 8)
      await write(resolve(dir, 'organisation-receipts.json'), records)
      return
    }
    const args = [installation, review, prepared.sha256]
    const captured = await whileStopped(async () => {
      phase = 'reject changed worker code'
      const adapter = resolve(installation, 'worker/issues/checked-issues.mjs')
      const original = await readFile(adapter)
      try {
        await writeFile(adapter, Buffer.concat([original, Buffer.from('\n')]))
        audit('capture', [...args, receipt], true)
      } finally {
        await writeFile(adapter, original)
      }
      phase = 'capture stopped worker receipts'
      const proof = audit('capture', [...args, receipt])
      const bytes = await readFile(receipt)
      assert.equal(sha(bytes), proof.sha256)
      assert.doesNotMatch(bytes.toString(), /\.secret|secretFiles|TOKEN|credentialFile/)
      phase = 'restart'
      return proof
    })
    phase = 'refuse a live installation'
    audit('capture', [...args, resolve(dir, 'live-receipt.json')], true)
    phase = 'disconnect after restart'
    assert.deepEqual(await owner('deliveries'), jobs)
    assert.equal((await apply(project)).removed.length, 8)
    phase = 'refuse changed evidence before remote reads'
    const changed = resolve(dir, 'changed.json')
    await writeFile(changed, Buffer.concat([await readFile(receipt), Buffer.from(' ')]))
    audit('verify', [changed, captured.sha256, access, prepared.sha256], true)
    phase = 'refuse a different review digest'
    assert.notEqual(captured.sha256, prepared.sha256)
    audit('verify', [receipt, captured.sha256, access, captured.sha256], true)
    phase = 'check retained remote records after teardown'
    const verified = audit('verify', [receipt, captured.sha256, access, prepared.sha256])
    if (observers) {
      phase = 'recheck retained records across reader token renewal'
      await observers.rotate('verify-as', (reader, refuse) =>
        audit(
          reader.length === 2 ? 'verify-as' : 'verify',
          [receipt, captured.sha256, ...reader, prepared.sha256],
          refuse,
        ),
      )
    }
    console.log(
      JSON.stringify({
        projects: 2,
        connections: 8,
        approvals: 4,
        regressedCheckBlocked: true,
        sameTicketRetried: true,
        staleTeardownsBlocked: 2,
        roomChangeBlocked: true,
        identicalTransfer: true,
        auditedPairs: verified.pairs,
        liveCaptureBlocked: true,
        changedAdapterBlocked: true,
        editedReceiptBlocked: true,
        wrongReviewBlocked: true,
      }),
    )
  } finally {
    controller.close()
    await close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await trial()
  } catch (error) {
    // Avoid logging service responses, tokens, private paths or commit IDs.
    const line = error.stack?.match(
      /(?:project-destinations|edition-review|edition-failure|layer-inbox)\.mjs:\d+:/,
    )?.[0]
    console.error(
      'Project destination trial failed at ' + phase + (line ? ' (' + line.slice(0, -1) + ')' : ''),
    )
    process.exitCode = 1
  }
}
