// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { bindConnection } from '../core/connections.js'
import { executeLocal } from '../core/execute.js'
import { read, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { allowRoutes } from '../core/workflows.js'
import { activate } from '../examples/project-directory/activate.mjs'
import { organisationWriter } from '../examples/projects/status/bundle.mjs'
import { scratch } from './support.js'

const source = (name) => new URL('../examples/projects/' + name, import.meta.url)
const id = 'projects/web/imported/imported/desk/tracker'
const other = 'projects/mobile/imported/imported/desk/tracker'
const rule = {
  project: 'Site',
  destination: 'https://code.example.org/api/v1/repos/team/web/',
  context: 'ci/web',
  creator: 'builder',
}

test('only the reviewed portfolio writer can supply the nested organisation worker', async () => {
  const portfolio = await readFile(source('checked-issues.mjs'))
  assert.throws(() => organisationWriter(Buffer.concat([portfolio, Buffer.from(' ')])), /Review/)
  const writer = organisationWriter(portfolio).toString('utf8')
  const boundary = "const file = 'project.sqlite'"
  const original = portfolio.toString('utf8')
  assert.ok(writer.includes(boundary))
  assert.equal(writer.slice(writer.indexOf(boundary)), original.slice(original.indexOf(boundary)))
})

test('twelve imported projects retain separate inputs, connections and approval routes', async (t) => {
  const base = await scratch(t)
  const dir = resolve(base, 'organisation')
  const file = resolve(base, 'connections.json')
  const teams = []
  for (let i = 0; i < 12; i++) {
    const id = i === 0 ? 'a'.repeat(48) : 'group-' + i
    for (const role of ['reader', 'writer', 'chat'])
      await writeFile(resolve(base, id + '-' + role), 'synthetic', { mode: 0o600 })
    teams.push({
      id,
      project: 'Site-' + i,
      gitea: {
        url: 'https://code.example.org/api/v1/repos/acme/' + id + '/',
        credentialFile: id + '-writer',
      },
      commitStatus: { context: 'ci/' + id, creator: 'builder', credentialFile: id + '-reader' },
      matrix: {
        url: 'https://chat.example.org/_matrix/client/v3/rooms/%21' + id + '%3Achat.example.org/',
        credentialFile: id + '-chat',
      },
    })
  }
  await write(file, { teams })
  await activate(dir, file, 4344)
  const catalog = await openCatalog(resolve(dir, 'registry/policy.json'))
  const worker = await openCatalog(resolve(dir, 'worker/policy.json'))
  const hub = await read(resolve(dir, 'policy.json'))
  const { portfolio } = (await read(resolve(dir, 'hub.json'))).projects
  assert.equal(portfolio.protectDeliveries, true)
  assert.deepEqual(Object.keys(hub.sources).sort(), ['departments', 'forge', 'local', 'organisations'])
  assert.deepEqual(Object.keys(worker.policy.sources), ['forge'])
  // Compose offline with the verified local releases and the worker's own
  // relative paths. Compare each actual connection to the Hub's opaque pin.
  const local = {
    ...catalog,
    base: worker.base,
    policy: { ...catalog.policy, providers: worker.policy.providers },
  }
  const plan = await compose(local, await read(resolve(dir, portfolio.root)))
  assert.equal(plan.steps.length, 48)
  assert.equal(Object.keys(plan.lock.connections).length, 48)
  assert.equal(plan.workflows.length, 24)
  assert.equal(Object.keys(portfolio.routes).length, 24)
  assert.ok(Object.values(portfolio.routes).every((mode) => mode === 'review'))
  allowRoutes(plan.workflows, portfolio.routes)
  for (const step of plan.steps) {
    const { id, provider } = step
    const team = teams.find((item) => id.startsWith('projects/' + item.id + '/imported/imported/'))
    assert.ok(team)
    if (provider === 'forge/gitea') assert.equal(step.inputs.project, team.project)
    const grant = bindConnection(dir, hub.providers[provider], provider, step.package, id)
    assert.equal(grant.connection, step.connection)
    const chat = provider === 'forge/matrix'
    assert.equal(grant.destination, chat ? team.matrix.url : team.gitea.url)
    const account = chat
      ? team.matrix
      : provider === 'forge/gitea-issues'
        ? team.gitea
        : team.commitStatus
    const binding = worker.policy.providers[provider].connections[id]
    assert.equal(binding.secretFiles.TOKEN, resolve(base, account.credentialFile))
  }
})

test('the issue worker checks every full organisation path and the exact destination', async (t) => {
  const dir = await scratch(t)
  await mkdir(resolve(dir, 'status'))
  for (const name of ['provider.mjs', 'organisation-rule.mjs'])
    await copyFile(source('status/' + name), resolve(dir, 'status', name))
  await copyFile(new URL('../sdk/provider.mjs', import.meta.url), resolve(dir, 'sdk.mjs'))
  const file = resolve(dir, 'checked-issues.mjs')
  await writeFile(file, organisationWriter(await readFile(source('checked-issues.mjs'))))
  const configure = (rules) => write(resolve(dir, 'rule.json'), { rules })
  // Destroy runs the same policy guard as dispatch without using a token,
  // opening a database or making a request to an upstream service.
  const verify = (resource) =>
    executeLocal(
      { file, destination: rule.destination, runner: 'node' },
      {
        apiVersion: 'orgkit/provider-v1',
        op: 'destroy',
        id: resource,
        package: 'forge/gitea-issues',
        version: '1.0.0',
      },
      dir,
    )
  await configure({
    [id]: rule,
    [other]: {
      ...rule,
      project: 'Mobile',
      destination: 'https://code.example.org/api/v1/repos/team/mobile/',
    },
  })
  assert.deepEqual(await verify(id), { ok: true })
  await assert.rejects(verify(other), /Provider operation failed/)
  for (const invalid of [
    'projects/web/desk/tracker',
    'projects/web/imported/desk/tracker',
    'extra/' + id,
    'projects/constructor/imported/imported/desk/tracker',
  ]) {
    // Even a matching rule must not enable an unsupported path.
    await configure({ [id]: rule, [invalid]: rule })
    await assert.rejects(verify(invalid), /Provider operation failed/)
    await assert.rejects(verify(id), /Provider operation failed/)
  }
})
