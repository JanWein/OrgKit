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
import { checkInstallation } from '../examples/portfolio-audit/installation.mjs'
import { projectPortfolio } from '../examples/projects/portfolio.mjs'
import { launchOffice } from './office-stack.js'
import { scratch } from './support.js'

// Generate a real revision with the public project setup and a local worker.
// The auditor gets no service credentials, even when examining the worker.
async function fixture(t) {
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
  const teams = [
    {
      id: 'web',
      project: 'Site',
      gitea: { url: origin + '/api/v1/repos/demo/web/', credentialFile: 'writer' },
      commitStatus: { context: 'ci/web', creator: 'ci', credentialFile: 'reader' },
      matrix: { url: origin + '/_matrix/client/v3/rooms/%21web%3Achat.test/', credentialFile: 'chat' },
    },
  ]
  const files = ['writer', 'reader', 'chat'].map((name) => resolve(folder, name))
  const config = resolve(folder, 'connections.json')
  let lock, resources, workflows, routes, proposal
  try {
    for (const file of files) await writeFile(file, 'synthetic'.repeat(5), { mode: 0o600 })
    await write(config, { teams })
    const { api, close, whileStopped } = await launchOffice(base, config, projectPortfolio)
    try {
      const planner = api('planner', 'portfolio')
      const { root } = await planner('workspace')
      const plan = await planner('plan', { root, propose: true })
      const { review } = plan
      workflows = plan.workflows
      proposal = (await api('operator', 'portfolio')('proposals'))[0]
      await api('operator', 'portfolio')('apply', { review })
      lock = (await planner('workspace')).lock
      await whileStopped(async () => {
        const storage = resolve(base, 'control/project-portfolio')
        resources = (await read(resolve(storage, 'state.json'))).resources
        const db = new DatabaseSync(resolve(storage, 'events.sqlite'), { readOnly: true })
        try {
          routes = db.prepare('SELECT * FROM workflow_routes').all()
        } finally {
          db.close()
        }
      })
    } finally {
      await close()
    }
  } finally {
    await new Promise((done) => server.close(done))
  }
  for (const file of files) await unlink(file)
  return { base, teams, lock, resources, trusted, workflows, routes, proposal }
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

  async function change(path, update, reason) {
    const file = resolve(base, path)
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
  await change(
    'catalog/registries/forge/index.json',
    (d) => (d.packages[0].signature = d.packages[1].signature),
    /catalog/,
  )
  const component = evidence.lock.selections['forge/gitea@1.0.0'].sha256
  await change(
    'catalog/registries/forge/' + component + '.json',
    (d) => (d.provider = 'forge/other'),
    /catalog/,
  )
  await change(
    'worker/check/rule.json',
    (d) => (d.rules['projects/web/check'].context = 'different'),
    /adapter files or rules/,
  )
  await change(
    'worker/policy.json',
    (d) =>
      (d.providers['forge/matrix'].connections['projects/web/desk/team'].secretFiles.TOKEN += 'other'),
    /connection/,
  )
  await change(
    'policy.json',
    (d) => (d.providers['forge/gitea-status'].workerPin = '0'.repeat(64)),
    /provider grant/,
  )
  await change(
    'worker.json',
    (d) => (d.clients.portfolio.policy = 'different'),
    /provider configuration/,
  )
  await change('worker.json', (d) => (d.port = 0), /provider configuration/)
  await change('registry.json', (d) => (d.storage = 'other'), /provider configuration/)
  await change(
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
