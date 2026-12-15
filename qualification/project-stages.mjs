// SPDX-License-Identifier: MIT
// Only the disposable loopback accounts created by qualification/projects.py.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { read, sha, write } from '../core/io.js'
import { launchOffice } from '../tests/office-stack.js'
import { preflightReaders } from './project-destinations.mjs'
import { adoptStages } from './stage-handoff.mjs'
import { witnessSettings } from './stage-policy.mjs'

let phase = 'fixture'
const hex = /^[a-f0-9]{64}$/
const fingerprint = (key) => sha(key.export({ type: 'spki', format: 'der' }))
const create = (file, bytes) => writeFile(file, bytes, { flag: 'wx', mode: 0o600 })

// Keep the reader process separate from the live Hub and worker credentials.
function audit(command, args, refuse = false, policy) {
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const entry = resolve(process.env.ORGKIT_AUDIT_ENTRY || 'examples/portfolio-audit/audit.mjs')
  const result = spawnSync(process.execPath, [entry, command, ...args], {
    env: { PATH, SystemRoot, TEMP, TMP, TMPDIR, ...policy },
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  })
  assert(!result.error)
  assert.equal(result.status, refuse ? 1 : 0)
  if (refuse) {
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /Portfolio audit failed\./)
    if (typeof refuse === 'string') assert.equal(result.stderr.trim(), refuse)
    else if (policy)
      assert.match(result.stderr, /check the local witness policy and approved signer fingerprints/)
    return
  }
  return JSON.parse(result.stdout)
}

function counts(result, revision) {
  assert.equal(result.revision, revision)
  assert.equal(result.teams, revision)
  assert.equal(result.pairs, revision === 1 ? 0 : 2)
  assert.equal(result.waiting, revision === 1 ? 1 : 0)
  assert.equal(result.rejected, 1)
}

// Check the identities recorded by the controller when it created the
// repositories and rooms, before trusting any delivery or receipt.
async function checkFixture(file) {
  const { teams } = await read(file('portfolio.json'))
  const targets = await read(file('targets.json'))
  const access = await read(file('access.json'))
  assert.deepEqual(
    teams.map((t) => [t.id, t.project]),
    [
      ['billing', 'Billing'],
      ['stock', 'Stock'],
    ],
  )
  assert.equal(targets.teams.length, 2)
  assert.equal(access.teams.length, 2)
  for (const [i, { id, project, gitea, commitStatus, matrix }] of teams.entries()) {
    const user = 'orgkitstage' + id
    const url = new URL(gitea.url)
    assert.equal(gitea.url, 'http://127.0.0.1:' + url.port + '/api/v1/repos/' + user + '/' + id + '/')
    assert.match(
      matrix.url,
      /^http:\/\/127\.0\.0\.1:\d+\/_matrix\/client\/v3\/rooms\/%21[\w.-]+(?:%3Alocalhost)?\/$/,
    )
    assert.equal(gitea.credentialFile, id + '-gitea.secret')
    assert.equal(matrix.credentialFile, id + '-matrix.secret')
    const rule = { creator: user, context: 'orgkit/verify' }
    assert.deepEqual(commitStatus, { ...rule, credentialFile: id + '-ci.secret' })
    const { repositoryId } = targets.teams[i].gitea
    assert(Number.isSafeInteger(repositoryId) && repositoryId > 0)
    assert.deepEqual(targets.teams[i], {
      id,
      project,
      commitStatus: rule,
      gitea: { url: gitea.url, repositoryId, author: user },
      matrix: { url: matrix.url, sender: '@' + user + ':localhost' },
    })
    assert.deepEqual(access.teams[i], {
      id,
      gitea: { url: gitea.url, credentialFile: id + '-audit.secret' },
      matrix: { url: matrix.url, credentialFile: id + '-observer.secret' },
    })
  }
  assert.notEqual(targets.teams[0].gitea.repositoryId, targets.teams[1].gitea.repositoryId)
  return targets.teams
}

async function trial() {
  const file = (name) => resolve(process.argv[2], name)
  const base = file('installation')
  const teams = await checkFixture(file)
  const [billing, stock] = teams
  phase = 'check observer identities before deployment'
  const observers = await preflightReaders(resolve(process.argv[2]), teams, audit)
  phase = 'adopt two signed releases without the issuer key'
  let handoffSource
  const { api, apply, close, whileStopped } = await launchOffice(
    base,
    file('portfolio.json'),
    async (dir, settings) => {
      const stack = await adoptStages(dir, settings, teams, ['billing'])
      handoffSource = stack.handoffSource
      return stack
    },
  )
  const controller = createInterface({ input: process.stdin, terminal: false })
  const signals = controller[Symbol.asyncIterator]()
  async function signal(name, data, reply) {
    phase = 'controller ' + name
    await write(file(name + '.json'), data)
    assert.deepEqual(await signals.next(), { value: reply, done: false })
  }
  try {
    const project = 'portfolio'
    const owner = api('operator', project)
    const planner = api('planner', project)
    const agent = api('agent', project)
    const get = async (team, port, action = 'recent') =>
      (await agent('invoke', { id: 'projects/' + team.id, port, action, input: {} })).output
    const pins = await read(resolve(base, 'staged-targets.json'))
    assert.deepEqual(pins.initial, ['billing'])
    assert.deepEqual(Object.keys(pins.versions).sort(), ['0.9.0', '1.0.0'])
    assert.equal(
      pins.publisher,
      fingerprint(createPublicKey(await readFile(resolve(base, 'catalog/forge.pub')))),
    )
    for (const [version, digest] of Object.entries(pins.versions)) {
      assert.match(digest, hex)
      const bytes = await readFile(resolve(base, 'catalog/registries/forge', digest + '.json'))
      assert.equal(sha(bytes), digest)
      const child = JSON.parse(bytes)
      assert.equal(child.name, 'forge/live-portfolio')
      assert.equal(child.version, version)
      assert.deepEqual(
        Object.keys(child.nodes).sort(),
        version === '0.9.0' ? ['billing'] : ['billing', 'stock'],
      )
    }
    const targets = file('approved-targets.json')
    await write(targets, { ...pins, teams })

    async function deploy(revision, previous = []) {
      const initial = revision === 1
      phase = 'review stage ' + revision
      const name = initial ? 'company.json' : 'next-company.json'
      const root = await read(resolve(base, name))
      const version = initial ? '0.9.0' : '1.0.0'
      const ref = 'forge/live-portfolio@' + version
      assert.equal(root.nodes.projects.use, ref)
      const plan = await planner('plan', { root, propose: true })
      assert(plan.dualControl)
      const [proposal] = await owner('proposals')
      assert.equal(proposal.review, plan.review)
      assert.equal(proposal.revision, revision - 1)
      assert.equal(proposal.lock.selections[ref].sha256, pins.versions[version])
      assert.deepEqual(proposal.changes, plan.changes)
      assert.equal(plan.changes.length, revision * 4)
      assert.equal(proposal.deliveryImpact, undefined)
      for (const team of teams.slice(0, revision)) {
        for (const suffix of ['repo', 'check', 'desk/tracker', 'desk/team']) {
          const id = 'projects/' + team.id + '/' + suffix
          const change = plan.changes.find((row) => row.id === id)
          assert.equal(change.destination, suffix === 'desk/team' ? team.matrix.url : team.gitea.url)
          assert.equal(change.operation, !initial && team === billing ? 'check' : 'create')
        }
      }
      const proposed = file('proposal-' + revision + '.json')
      const review = file('review-' + revision + '.json')
      await write(proposed, proposal)
      if (!initial) {
        phase = 'reject changed room for new team'
        const changed = await read(targets)
        changed.teams[1].matrix.url = stock.matrix.url.replace(
          /rooms\/[^/]+\/$/,
          'rooms/%21other%3Alocalhost/',
        )
        assert.notEqual(changed.teams[1].matrix.url, stock.matrix.url)
        await write(file('other-room.json'), changed)
        audit('plan-stage', [proposed, file('other-room.json'), review, ...previous], true)
      }
      phase = 'approve stage ' + revision
      const result = audit('plan-stage', [proposed, targets, review, ...previous])
      assert.equal(result.revision, revision)
      assert.equal(result.teams, revision)
      assert.equal(result.sha256, sha(await readFile(review)))
      phase = 'apply stage ' + revision
      await assert.rejects(planner('apply', { review: plan.review }))
      const applied = await owner('apply', { review: plan.review })
      assert.equal(applied.revision, revision)
      assert.equal(applied.resources.length, revision * 4)
      if (!initial) await copyFile(resolve(base, name), resolve(base, 'company.json'))
      return { revision, review, digest: result.sha256, previous, outputs: applied.outputs }
    }

    async function capture({ revision, review, digest, previous }) {
      phase = 'stopped checkpoint ' + revision
      const path = file('checkpoint-' + revision + '.json')
      const report = await whileStopped(async () => {
        const result = audit('capture-stage', [base, review, digest, path, ...previous])
        counts(result, revision)
        const bytes = await readFile(path)
        assert.equal(sha(bytes), result.sha256)
        assert.doesNotMatch(bytes.toString(), /\.secret|secretFiles|credentialFile/)
        const { privateKey, publicKey } = generateKeyPairSync('ed25519')
        const pem = file('checkpoint-' + revision + '.pub')
        const signature = file('checkpoint-' + revision + '.sig')
        await create(pem, publicKey.export({ type: 'spki', format: 'pem' }))
        await create(signature, sign(null, bytes, privateKey))
        return [path, result.sha256, pem, fingerprint(publicKey), signature]
      })
      const args = [...report, file('access.json'), digest, ...previous]
      return { report, args }
    }

    async function waiting(team, name, commit) {
      phase = team.id + ' ' + name
      const jobs = (await owner('deliveries')).filter((j) => j.status === 'waiting')
      assert.equal(jobs.length, 1)
      const [job] = jobs
      const prefix = 'projects/' + team.id
      const ticket = name === 'review'
      assert.equal(job.name, prefix + '/' + name)
      assert.equal(job.target, prefix + '/desk.' + (ticket ? 'queue.open' : 'channel.post'))
      assert.equal(job.destination, ticket ? team.gitea.url : team.matrix.url)
      assert.equal(job.attempts, 0)
      assert.equal(job.obsolete, false)
      assert.equal(job.input.commit, commit)
      assert.equal(job.input.project, team.project)
      assert.deepEqual(await get(team, 'channel'), [])
      assert.deepEqual(
        await get(team, 'queue'),
        ticket ? [] : [{ project: team.project, commit, number: 1 }],
      )
      assert.deepEqual(await owner('dispatch', {}), [])
      return job
    }
    async function approve({ id }) {
      const decision = { id, decision: 'approve' }
      await assert.rejects(agent('decide', decision))
      await owner('decide', decision)
      assert.deepEqual(await owner('dispatch', {}), [{ id, status: 'done' }])
      await owner('reconcile', {})
    }
    async function notice(team, job) {
      const rows = await get(team, 'channel')
      assert.equal(rows.length, 1)
      assert.equal(rows[0].text, job.input.text)
      assert.match(rows[0].reference, /^\$/)
      return rows[0].reference
    }

    const first = await deploy(1)
    assert.equal(first.outputs.billing.state, 'success')
    assert.equal(first.outputs.stock, undefined)
    const rejected = await waiting(billing, 'review', first.outputs.billing.commit)
    await owner('decide', { id: rejected.id, decision: 'reject' })
    assert.deepEqual(await owner('dispatch', {}), [])
    const [closed] = await owner('deliveries')
    assert.equal(closed.status, 'rejected')
    assert.equal(closed.attempts, 0)
    await signal('billing-rejected', { id: rejected.id, commit: rejected.input.commit }, 'billing-next')

    phase = 'reconcile new Billing commit'
    await owner('reconcile', {})
    const current = await get(billing, 'result', 'current')
    assert.equal(current.state, 'success')
    assert.notEqual(current.commit, rejected.input.commit)
    const ticket = await waiting(billing, 'review', current.commit)
    assert.notEqual(ticket.id, rejected.id)
    await approve(ticket)
    const pending = await waiting(billing, 'notify', current.commit)
    const original = await owner('deliveries')
    assert.equal(original.length, 3)
    const prior = await capture(first)
    phase = 'verify initial checkpoint'
    counts(audit('verify-stage', prior.args), 1)
    phase = 'verify the completed ticket without a waiting Matrix notice'
    const partial = audit('verify-stage-as', [...prior.report, ...observers.pinned, first.digest])
    counts(partial, 1)
    assert.deepEqual(partial.readers, { gitea: 1, matrix: 0 })
    assert.deepEqual(await owner('deliveries'), original)
    await signal('billing-waiting', { id: ticket.id, commit: current.commit }, 'upgrade')

    const second = await deploy(2, prior.report)
    assert.equal(second.outputs.billing.commit, current.commit)
    assert.equal(second.outputs.stock.state, 'pending')
    const { revisions } = await owner('history')
    assert.deepEqual(
      revisions.map((r) => [r.n, r.actor]),
      [
        [2, 'operator'],
        [1, 'operator'],
      ],
    )
    assert.notEqual(revisions[0].fingerprint, revisions[1].fingerprint)
    assert.deepEqual(await owner('deliveries'), original)
    assert.deepEqual(await waiting(billing, 'notify', current.commit), pending)
    await approve(pending)
    const reference = await notice(billing, pending)
    for (const port of ['queue', 'channel']) assert.deepEqual(await get(stock, port), [])
    const { commit } = second.outputs.stock
    await signal('stock-pending', { commit, reference }, 'stock-ready')
    await owner('reconcile', {})
    assert.equal((await get(stock, 'result', 'current')).state, 'success')
    const next = await waiting(stock, 'review', commit)
    await approve(next)
    const post = await waiting(stock, 'notify', commit)
    await approve(post)
    const delivered = { id: next.id, reference: await notice(stock, post) }
    assert.equal(await notice(billing, pending), reference)
    assert.deepEqual(await owner('dispatch', {}), [])
    const jobs = await owner('deliveries')
    assert.equal(jobs.length, 5)
    assert.deepEqual(
      jobs.filter((j) => j.status === 'rejected'),
      [closed],
    )
    assert.equal(jobs.filter((j) => j.status === 'done' && j.attempts === 1).length, 4)

    const final = await capture(second)
    phase = 'disconnect after checkpoint'
    assert.deepEqual(await owner('deliveries'), jobs)
    assert.equal((await apply(project)).removed.length, 8)
    phase = 'reject edited checkpoint and substituted prior key'
    const changed = file('changed.json')
    await create(changed, Buffer.concat([await readFile(final.report[0]), Buffer.from(' ')]))
    audit('verify-stage', [changed, ...final.args.slice(1)], true)
    assert.notEqual(prior.report[3], final.report[3])
    const wrong = [...prior.report]
    wrong[2] = final.report[2]
    audit('verify-stage', [...final.args.slice(0, -5), ...wrong], true)
    phase = 'reject stale first-stage review'
    assert.notEqual(first.digest, second.digest)
    audit('verify-stage', [...final.report, file('access.json'), first.digest, ...prior.report], true)
    phase = 'require both independently approved examiners'
    const firstKey = prior.report[3]
    const secondKey = final.report[3]
    const allowed = await witnessSettings(file('approved.json'), [firstKey, secondKey])
    const withdrawn = await witnessSettings(file('withdrawn.json'), [secondKey], [firstKey])
    audit('verify-stage', final.args, true, withdrawn)
    phase = 'observer readback after teardown'
    counts(audit('verify-stage', final.args, false, allowed), 2)
    phase = 'enforce witness approval with pinned observer accounts'
    const readerArgs = (reader) => [...final.report, ...reader, second.digest, ...prior.report]
    audit('verify-stage-as', readerArgs(observers.pinned), true, withdrawn)
    phase = 'recheck signed stages across reader token renewal'
    await observers.rotate(
      'verify-stage-as',
      (reader, refuse) => {
        const command = reader.length === 2 ? 'verify-stage-as' : 'verify-stage'
        const result = audit(command, readerArgs(reader), refuse, allowed)
        if (!refuse) counts(result, 2)
        return result
      },
      partial.readers,
    )
    await write(file('stock-delivered.json'), delivered)
    console.log(
      JSON.stringify({
        revisions: 2,
        publicHandoff: true,
        handoffSource,
        changedRoomBlocked: true,
        staleReviewBlocked: true,
        teams: 2,
        pairs: 2,
        rejected: 1,
        preservedWaiting: 1,
        changedCheckpointBlocked: true,
        substitutedKeyBlocked: true,
        revokedPriorBlocked: true,
        verifiedAfterTeardown: true,
      }),
    )
  } finally {
    controller.close()
    await close()
  }
}

try {
  await trial()
} catch (error) {
  const line = error.stack?.match(/project-(?:stages|destinations)\.mjs:(\d+):/)?.[1]
  console.error('Staged portfolio trial failed at ' + phase + (line ? ' (line ' + line + ')' : ''))
  process.exitCode = 1
}
