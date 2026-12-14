// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { digest, read, write } from '../core/io.js'
import { trusted, checkHub, ledgerEvidence } from '../examples/portfolio-audit/capture.mjs'
import { prepare, checkTeams } from '../examples/portfolio-audit/review.mjs'
import { parseJSON } from '../examples/portfolio-audit/files.mjs'
import { ledger } from '../core/ledger.js'
import { publish } from '../core/registry.js'
import { checkInstallation } from '../examples/portfolio-audit/installation.mjs'
import { projectPortfolio } from '../examples/projects/portfolio.mjs'
import { stagedPortfolio } from '../examples/projects/staged-portfolio.mjs'
import { launchOffice } from './office-stack.js'
import { scratch } from './support.js'

// Generate a real revision with the public project setup and a local worker.
// The auditor gets no service credentials, even when examining the worker.
async function fixture(t, staged = false) {
  const folder = await scratch(t)
  const base = resolve(folder, 'portfolio')
  const server = createServer((req, res) => {
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (req.url.endsWith('/m.room.encryption'))
      return res.writeHead(404).end('{"errcode":"M_NOT_FOUND"}')
    if (req.url.endsWith('/m.room.create')) return res.end('{}')
    if (req.url.endsWith('/commits?limit=1&page=1'))
      return res.end(JSON.stringify([{ sha: 'a'.repeat(40) }]))
    if (req.url.endsWith('/issues?limit=1&type=issues')) return res.end('[]')
    res.end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const team = (id, project) => ({
    id,
    project,
    gitea: { url: origin + '/api/v1/repos/demo/' + id + '/', credentialFile: id + '-writer' },
    commitStatus: { context: 'ci/' + id, creator: 'ci', credentialFile: id + '-reader' },
    matrix: {
      url: origin + '/_matrix/client/v3/rooms/%21' + id + '%3Achat.test/',
      credentialFile: id + '-chat',
    },
  })
  const teams = [team('web', 'Site')]
  if (staged) teams.unshift(team('mobile', 'Mobile'))
  const files = teams.flatMap((item) =>
    [item.gitea, item.commitStatus, item.matrix].map((role) => resolve(folder, role.credentialFile)),
  )
  const config = resolve(folder, 'connections.json')
  let targets, evidence
  try {
    for (const file of files) await writeFile(file, 'synthetic'.repeat(5), { mode: 0o600 })
    await write(config, { teams })
    async function setup(directory, file) {
      if (!staged) return projectPortfolio(directory, file)
      const stack = await stagedPortfolio(directory, file, ['web'])
      targets = stack.targets
      return stack
    }
    const { api, close, whileStopped } = await launchOffice(base, config, setup)
    try {
      const planner = api('planner', 'portfolio')
      const operator = api('operator', 'portfolio')
      async function deploy(root) {
        const { review, workflows } = await planner('plan', { root, propose: true })
        const [proposal] = await operator('proposals')
        await operator('apply', { review })
        const { lock } = await planner('workspace')
        return whileStopped(async () => {
          const storage = resolve(base, 'control/project-portfolio')
          const { resources } = await read(resolve(storage, 'state.json'))
          const db = new DatabaseSync(resolve(storage, 'events.sqlite'), { readOnly: true })
          try {
            const routes = db.prepare('SELECT * FROM workflow_routes').all()
            return { base, teams, lock, resources, trusted, workflows, routes, proposal }
          } finally {
            db.close()
          }
        })
      }
      evidence = await deploy((await planner('workspace')).root)
      if (staged) {
        const approved = teams.map(({ id, project, gitea, matrix, commitStatus }, index) => ({
          id,
          project,
          gitea: { url: gitea.url, repositoryId: 12 + index, author: id + '-writer' },
          matrix: { url: matrix.url, sender: '@' + id + ':chat.test' },
          commitStatus: { context: commitStatus.context, creator: commitStatus.creator },
        }))
        const rollout = { ...targets, teams: approved }
        const initial = {
          ...evidence,
          teams: approved.filter((team) => targets.initial.includes(team.id)),
          rollout: { ...rollout, version: '0.9.0' },
        }
        const next = await deploy(await read(resolve(base, 'next-company.json')))
        const full = { ...next, teams: approved, rollout: { ...rollout, version: '1.0.0' } }
        evidence = { initial, full }
      }
    } finally {
      await close()
    }
  } finally {
    await new Promise((done) => server.close(done))
  }
  for (const file of files) await unlink(file)
  return evidence
}

test('review binds the original proposal and all roles before accepting the stored deployment', async (t) => {
  const {
    base,
    teams: [team],
    proposal,
  } = await fixture(t)
  const targets = {
    teams: [
      {
        id: team.id,
        project: team.project,
        gitea: { url: team.gitea.url, repositoryId: 12, author: 'writer' },
        matrix: { url: team.matrix.url, sender: '@writer:chat.test' },
        commitStatus: { context: 'ci/web', creator: 'ci' },
      },
    ],
  }
  const review = prepare([proposal], targets)
  assert.deepEqual(prepare(proposal, targets), review)
  assert(!JSON.stringify(review).includes(proposal.review))
  assert.throws(() => prepare([proposal, proposal], targets))
  for (const change of [
    (p) => (p.actor = 'operator'),
    (p) => (p.expires = 0),
    (p) => (p.workflows[0].approval = false),
    (p) => (p.changes[0].destination = team.matrix.url),
    (p) => (p.lock.selections['forge/gitea@1.0.0'] = null),
    (p) => (p.lock.providers['forge/gitea-issues'] = '1'.repeat(64)),
    (p) => (p.lock.root = '0'.repeat(64)),
  ]) {
    const altered = structuredClone(proposal)
    change(altered)
    assert.throws(() => prepare(altered, targets))
  }
  const hub = await read(resolve(base, 'hub.json'))
  checkHub(hub, proposal.workflows, targets.teams)
  hub.identities.agent.projects.portfolio.permissions.push('deploy')
  assert.throws(() => checkHub(hub, proposal.workflows, targets.teams))

  const path = resolve(base, 'control/control.sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const { desired } = ledgerEvidence(db, review)
    assert.throws(() => ledgerEvidence(db, { ...review, proposal: '0'.repeat(64) }))
    for (const actor of ['operator', 'planner']) {
      const file = resolve(base, 'local-' + actor + '.sqlite')
      const log = ledger(file)
      log.audit('portfolio', 'planner', 'propose', 'succeeded', 0, proposal.review)
      log.audit('portfolio', 'planner', 'apply', 'denied')
      for (const result of ['started', 'succeeded'])
        log.audit('portfolio', actor, 'apply', result, 0, 'planner@' + proposal.review)
      log.save('portfolio', 'operator', desired)
      log.close()
      const sample = new DatabaseSync(file)
      try {
        if (actor === 'planner') assert.throws(() => ledgerEvidence(sample, review))
        else {
          assert.equal(ledgerEvidence(sample, review).chain.rows, 4)
          sample.exec("UPDATE audit SET actor='other' WHERE n=2")
          assert.throws(() => ledgerEvidence(sample, review))
        }
      } finally {
        sample.close()
      }
    }
  } finally {
    db.close()
  }
})

test('audit JSON rejects duplicate keys, and Matrix room IDs retain their case', () => {
  assert.throws(() => parseJSON('{"url":"a","\\u0075rl":"a"}'))
  assert.throws(() => parseJSON(Buffer.from([34, 255, 34])))
  const team = (id, room) => ({
    id,
    project: id,
    gitea: { url: 'https://demo.test/api/v1/repos/acme/' + id + '/', repositoryId: 1, author: 'writer' },
    matrix: {
      url: 'https://demo.test/_matrix/client/v3/rooms/' + room + '/',
      sender: '@sender:demo.test',
    },
    commitStatus: { context: 'test', creator: 'ci' },
  })
  const web = team('web', '%21test%3Achat.test')
  checkTeams([web, team('mobile', '!Test:chat.test')])
  assert.throws(() => checkTeams([web, team('mobile', '!test:CHAT.test')]))
})

async function change(evidence, path, update, reason) {
  const file = resolve(evidence.base, path)
  const bytes = await readFile(file)
  try {
    const value = JSON.parse(bytes)
    update(value)
    await write(file, value)
    await assert.rejects(checkInstallation(evidence), reason)
  } finally {
    await writeFile(file, bytes)
  }
}

test('a staged portfolio verifies both signed roots and keeps one active workload map per revision', async (t) => {
  const { initial, full } = await fixture(t, true)
  const first = await checkInstallation(initial)
  const second = await checkInstallation(full)
  assert.equal(first.size, 4)
  assert.equal(second.size, 8)
  for (const [id, workload] of first) {
    assert.match(id, /^projects\/web\//)
    assert.equal(second.get(id), workload)
  }
  for (const item of [initial, full]) {
    const { version, versions } = item.rollout
    assert.equal(Object.keys(item.lock.selections).length, 11)
    assert.deepEqual(item.lock.selections['forge/live-portfolio@' + version], {
      version,
      sha256: versions[version],
    })
    // Neither stage may be mistaken for an ordinary one-release installation.
    await assert.rejects(checkInstallation({ ...item, rollout: undefined }), /catalog/)
    for (const release of ['0.9.0', '1.0.0']) {
      const rollout = structuredClone(item.rollout)
      rollout.versions[release] = '0'.repeat(64)
      await assert.rejects(checkInstallation({ ...item, rollout }), /catalog/)
    }
  }
  assert.deepEqual(
    full.routes.filter((r) => r.name.startsWith('projects/web/')),
    initial.routes,
  )
  assert.equal(full.proposal.changes.filter((c) => c.operation === 'check').length, 4)
  assert.equal(full.proposal.changes.filter((c) => c.operation === 'create').length, 4)

  async function reject(update, reason) {
    const next = structuredClone(initial)
    // Model an independently supplied list of currently active destinations.
    next.teams = structuredClone(initial.teams)
    update(next)
    await assert.rejects(checkInstallation(next), reason)
  }
  await reject((d) => (d.rollout.publisher = '0'.repeat(64)), /catalog/)
  await reject((d) => (d.rollout.version = '1.0.0'), /catalog/)
  await reject((d) => (d.rollout.initial = ['mobile']), /catalog/)
  await reject((d) => d.rollout.initial.push('web'), /catalog/)
  await reject((d) => (d.teams[0].gitea.repositoryId += 1), /catalog/)
  await reject((d) => (d.teams[0].matrix.sender = '@other:chat.test'), /catalog/)
  await reject((d) => (d.rollout.teams[0].project = 'Other'), /catalog/)
  await reject((d) => d.rollout.teams.reverse(), /adapter files or rules/)
  await reject((d) => (d.rollout.teams[0].commitStatus.creator = 'other'), /adapter files or rules/)
  await reject((d) => (d.resources[1].aliases[0].port = 'mobile'), /deployed resource/)
  await reject((d) => (d.routes[0].binding = d.routes[1].binding), /workflow bindings/)
  await reject((d) => (d.routes = d.workflows = undefined), /workflow bindings/)
  await reject((d) => (d.lock.connections = full.lock.connections), /provider configuration/)
  await reject((d) => (d.resources = full.resources), /provider configuration/)
  await reject((d) => Object.assign(d.lock.selections, full.lock.selections), /catalog/)

  // The inactive root, its CI rules and its reserved connections are checked
  // already at the first deployment, even without any active Mobile resource.
  await change(
    initial,
    'catalog/policy.json',
    (d) => {
      delete d.sources.forge.snapshot['forge/live-portfolio@1.0.0']
    },
    /catalog/,
  )
  await change(
    initial,
    'catalog/registries/forge/index.json',
    (d) => {
      const entry = d.packages.find((p) => p.name === 'forge/live-portfolio' && p.version === '1.0.0')
      entry.signature = d.packages.find((p) => p.version === '0.9.0').signature
    },
    /catalog/,
  )
  await change(
    initial,
    'worker/issues/rule.json',
    (d) => {
      d.rules['projects/mobile/desk/tracker'].project = 'Other'
    },
    /adapter files or rules/,
  )
  await change(
    initial,
    'policy.json',
    (d) => {
      d.providers['forge/matrix'].connections['projects/mobile/desk/team'].pin = '0'.repeat(64)
    },
    /connection/,
  )
  await change(
    initial,
    'worker/policy.json',
    (d) => {
      d.providers['forge/gitea'].connections['projects/mobile/repo'].secretFiles.TOKEN += '.other'
    },
    /connection/,
  )
  await change(
    initial,
    'policy.json',
    (d) => {
      d.providers['forge/gitea'].connections['projects/extra/repo'] = {}
    },
    /provider grant/,
  )
  await change(
    initial,
    'worker/policy.json',
    (d) => {
      d.providers['forge/matrix'].actions.push('forge/queue#open')
    },
    /provider grant/,
  )
  assert.deepEqual(await checkInstallation(initial), first)

  // Even valid publisher signatures and matching pins cannot switch the
  // teams behind the two status exports on the proposed expansion.
  const { base, rollout } = initial
  const registry = resolve(base, 'catalog/registries/forge')
  const index = await read(resolve(registry, 'index.json'))
  const prior = rollout.versions['1.0.0']
  const replacement = await read(resolve(registry, prior + '.json'))
  replacement.exports = { web: 'mobile.result', mobile: 'web.result' }
  const signed = await publish(
    replacement,
    resolve(base, 'alternate'),
    resolve(base, 'catalog/forge.key'),
  )
  rollout.versions['1.0.0'] = signed.sha256
  index.packages = index.packages.map((entry) => (entry.sha256 === prior ? signed : entry))
  await write(resolve(registry, signed.sha256 + '.json'), replacement)
  await write(resolve(registry, 'index.json'), index)
  for (const file of ['catalog/policy.json', 'policy.json', 'worker/policy.json']) {
    const policy = await read(resolve(base, file))
    policy.sources.forge.snapshot['forge/live-portfolio@1.0.0'] = signed.sha256
    await write(resolve(base, file), policy)
  }
  await assert.rejects(checkInstallation(initial), /catalog/)
})

test('a stopped portfolio matches the approved lock, deployed steps, worker files and bindings', async (t) => {
  const evidence = await fixture(t)
  const { base, resources } = evidence
  const mappings = await checkInstallation(evidence)
  assert.equal(mappings.size, 4)
  for (const row of resources)
    assert.equal(
      mappings.get(row.id),
      digest(['portfolio', row.remote.instance, row.provider, row.package, row.id]),
    )

  async function reject(update, reason) {
    const next = structuredClone(evidence)
    update(next)
    await assert.rejects(checkInstallation(next), reason)
  }
  await reject((d) => (d.teams[0].project = 'Other'), /catalog/)
  await reject((d) => (d.teams[0].commitStatus.creator = 'other'), /adapter files or rules/)
  await reject((d) => (d.teams[0].matrix.url += 'other/'), /connection/)
  await reject((d) => (d.trusted['projects.mjs'] = '0'.repeat(64)), /adapter files or rules/)
  await reject((d) => (d.lock.providers['forge/gitea'] = '0'.repeat(64)), /provider grant/)
  await reject((d) => (d.lock.connections['projects/web/check'] = '0'.repeat(64)), /connection/)
  await reject((d) => (d.resources[0].revision = '0'.repeat(64)), /deployed resource/)
  await reject((d) => (d.resources[1].remote.bindings = {}), /deployed resource/)
  await reject((d) => d.resources.push(d.resources[0]), /provider configuration/)
  await reject((d) => (d.resources[2].phase = 'pending'), /deployed resource/)
  await reject((d) => (d.routes[0].binding = d.routes[1].binding), /workflow bindings/)
  await reject((d) => d.routes.pop(), /workflow bindings/)
  await reject((d) => (d.workflows[0].invoke = 'projects/web/desk.channel.post'), /workflow bindings/)

  const tamper = (path, update, reason) => change(evidence, path, update, reason)
  await tamper(
    'catalog/registries/forge/index.json',
    (d) => (d.packages[0].signature = d.packages[1].signature),
    /catalog/,
  )
  const component = evidence.lock.selections['forge/gitea@1.0.0'].sha256
  await tamper(
    'catalog/registries/forge/' + component + '.json',
    (d) => (d.provider = 'forge/other'),
    /catalog/,
  )
  await tamper(
    'worker/check/rule.json',
    (d) => (d.rules['projects/web/check'].context = 'different'),
    /adapter files or rules/,
  )
  await tamper(
    'worker/policy.json',
    (d) =>
      (d.providers['forge/matrix'].connections['projects/web/desk/team'].secretFiles.TOKEN += 'other'),
    /connection/,
  )
  await tamper(
    'policy.json',
    (d) => (d.providers['forge/gitea-status'].workerPin = '0'.repeat(64)),
    /provider grant/,
  )
  await tamper(
    'worker.json',
    (d) => (d.clients.portfolio.policy = 'different'),
    /provider configuration/,
  )
  await tamper('worker.json', (d) => (d.port = 0), /provider configuration/)
  await tamper('registry.json', (d) => (d.storage = 'other'), /provider configuration/)
  await tamper(
    'workloads/.orgkit-component-' + mappings.get('projects/web/desk/tracker') + '.json',
    (d) => (d.connection = '0'.repeat(64)),
    /worker binding/,
  )
  const extra = resolve(base, 'worker/issues/extra.mjs')
  await writeFile(extra, 'throw Error()')
  await assert.rejects(checkInstallation(evidence), /adapter files or rules/)
  await unlink(extra)
  assert.deepEqual(await checkInstallation(evidence), mappings)
  await writeFile(resolve(base, 'worker/issues/sdk.mjs'), 'throw Error()')
  await assert.rejects(checkInstallation(evidence), /adapter files or rules/)
})
