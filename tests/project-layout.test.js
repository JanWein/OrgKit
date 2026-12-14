// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { authorize } from '../core/compose.js'
import { read, sha, write } from '../core/io.js'
import { executionPin, openCatalog } from '../core/registry.js'
import { projects } from '../examples/projects/setup.mjs'
import { scratch } from './support.js'

const checkout = 'private-checkout'
const gitea = {
  url: 'https://private-git.example.org/api/v1/repos/org/repo/',
  credentialFile: 'private-git.secret',
}
const commitStatus = {
  context: 'private-check',
  creator: 'private-ci',
  credentialFile: 'private-ci.secret',
}
const matrix = {
  url: 'https://private-chat.example.org/_matrix/client/v3/rooms/%21room%3Aexample.org/',
  credentialFile: 'private-chat.secret',
}

async function fixture(t) {
  const base = await scratch(t)
  const dir = resolve(base, 'stack')
  const file = resolve(base, 'connections.json')
  await mkdir(resolve(base, checkout))
  for (const service of [gitea, commitStatus, matrix]) {
    await writeFile(resolve(base, service.credentialFile), 'private-test-token', { mode: 0o600 })
  }
  async function configure(options) {
    await write(file, options)
    await projects(dir, file)
  }
  return { base, dir, configure }
}

test('invalid project options fail before stack creation', async (t) => {
  const { dir, configure } = await fixture(t)
  for (const connection of [gitea, matrix]) {
    const url = connection.url.replace('.org/', '.org/' + 'x'.repeat(500) + '/')
    const entry = { ...connection, url }
    const options = connection === gitea ? { gitea: entry } : { checkout, matrix: entry }
    await assert.rejects(configure(options), /512/)
    await assert.rejects(stat(dir), { code: 'ENOENT' })
  }
  for (const options of [
    { ordered: true },
    { ordered: true, gitea },
    { ordered: true, checkout, commitStatus },
    { ordered: 'false', checkout },
    { ordered: 1, checkout },
    { ordered: null, checkout },
    { layout: 'both', checkout },
    { layout: ['engineering'], checkout },
    { layout: null, checkout },
  ]) {
    await assert.rejects(configure(options), /ordered|checkout|layout|commit status/i)
    await assert.rejects(stat(dir), { code: 'ENOENT' })
  }
})

test('checked projects reject ambiguous repository names before provisioning', async (t) => {
  const { dir, configure } = await fixture(t)
  for (const name of ['repo%2Fname', 'repo%5Cname', 'repo%00name', 'repo%XY']) {
    const url = gitea.url.replace('/repo/', '/' + name + '/')
    await assert.rejects(configure({ gitea: { ...gitea, url }, commitStatus }), /repository URL/)
    await assert.rejects(stat(dir), { code: 'ENOENT' })
  }
})

async function install(t, options, expected) {
  const { base, dir, configure } = await fixture(t)
  await configure(options)
  const workerFile = resolve(dir, 'publisher/policy.json')
  const { packages } = await openCatalog(workerFile)
  const { providers: worker } = await read(workerFile)
  const { providers: hub } = await read(resolve(dir, 'policy.json'))
  const config = await read(resolve(dir, 'hub.json'))
  assert.deepEqual(Object.keys(worker).sort(), expected)
  assert.deepEqual(Object.keys(hub).sort(), expected)
  for (const name of expected) {
    const reader = name === 'forge/git-cursor'
    const grant = worker[name]
    assert.equal(hub[name].workerPin, executionPin(grant))
    assert.equal(hub[name].secretFiles, undefined)
    for (const policy of [worker, hub]) {
      assert.deepEqual(policy[name].checkpointSources, reader ? [name] : undefined)
      assert.deepEqual(policy[name].durableApply, [name])
      assert.deepEqual(policy[name].releases, [packages.get(name + '@1.0.0').sha256])
    }
  }
  for (const { manifest } of packages.values()) {
    assert.doesNotMatch(JSON.stringify(manifest), /private-|checkout\.path|orgkit-test-/)
  }
  const root = (id) => read(resolve(dir, config.projects[id].root))
  return { base, dir, config, root, packages, worker }
}

test('only the pinned Git reader has checkpoint access in an ordered Matrix project', async (t) => {
  const options = { ordered: true, checkout, matrix }
  const { base, dir, config, root, worker, packages } = await install(t, options, [
    'forge/git-cursor',
    'forge/matrix',
    'forge/tickets',
  ])
  assert.deepEqual(Object.keys(config.projects), ['project'])
  assert.equal(config.projects.project.protectDeliveries, true)
  const project = await root('project')
  const signed = packages.get('forge/project-git-cursor-matrix@1.0.0').manifest
  assert.deepEqual(signed, { ...project, name: signed.name })
  const { nodes } = project
  assert.equal(nodes.repo.use, 'forge/git-cursor@1.0.0')
  assert.equal(nodes.team.use, 'forge/matrix@1.0.0')
  const reader = worker['forge/git-cursor']
  const source = new URL('../examples/git-cursor/provider.mjs', import.meta.url)
  assert.equal(reader.sha256, sha(await readFile(source)))
  assert.equal(reader.sha256, sha(await readFile(resolve(dir, 'publisher', reader.file))))
  const location = resolve(dir, 'publisher', reader.secretFiles.REPOSITORY)
  assert.equal(await readFile(location, 'utf8'), resolve(base, checkout))
  assert.equal(worker['forge/matrix'].secretFiles.TOKEN, resolve(base, matrix.credentialFile))
})

test('nested Gitea and Matrix route ticket approval exclusively through the CI result', async (t) => {
  const options = { layout: 'engineering', gitea, commitStatus, matrix }
  const { base, dir, config, root, packages, worker } = await install(t, options, [
    'forge/gitea',
    'forge/gitea-issues',
    'forge/gitea-status',
    'forge/matrix',
  ])
  assert.deepEqual(Object.keys(config.projects), ['engineering'])
  assert.equal(config.projects.engineering.protectDeliveries, true)
  assert.deepEqual(config.projects.engineering.routes, {
    'check.result.passed->desk.queue.open': 'review',
    'desk.queue.created->desk.channel.post': 'review',
  })
  const project = await root('engineering')
  assert.deepEqual(packages.get(project.name + '@' + project.version).manifest, project)
  const { nodes, workflows } = project
  assert.equal(nodes.repo.use, 'forge/gitea@1.0.0')
  assert.equal(nodes.check.use, 'forge/gitea-status@1.0.0')
  assert.equal(workflows.review.on, 'check.result.passed')
  assert.ok(workflows.review.approval && workflows.notify.approval)
  const desk = packages.get(nodes.desk.use).manifest
  assert.equal(desk.nodes.tracker.use, 'forge/gitea-issues@1.0.0')
  assert.equal(desk.nodes.team.use, 'forge/matrix@1.0.0')
  const reader = worker['forge/gitea-status']
  assert.equal(reader.secretFiles.TOKEN, resolve(base, commitStatus.credentialFile))
  assert.equal(worker['forge/gitea'].secretFiles.TOKEN, reader.secretFiles.TOKEN)
  const writer = worker['forge/gitea-issues']
  assert.equal(writer.secretFiles.TOKEN, resolve(base, gitea.credentialFile))
  assert.equal(writer.file, 'issues/checked-issues.mjs')
  assert.equal(writer.inventoryRoot, 'issues')
  assert.notEqual(writer.inventory, reader.inventory)
  assert.deepEqual(await read(resolve(dir, 'publisher/issues/rule.json')), {
    id: 'desk/tracker',
    destination: gitea.url,
    context: commitStatus.context,
    creator: commitStatus.creator,
  })
  const assembled = await readFile(resolve(dir, 'publisher', writer.file), 'utf8')
  const portfolio = await readFile(
    new URL('../examples/projects/checked-issues.mjs', import.meta.url),
    'utf8',
  )
  const boundary = "const file = 'project.sqlite'"
  assert.ok(assembled.includes(boundary))
  assert.equal(
    assembled.slice(assembled.indexOf(boundary)),
    portfolio.slice(portfolio.indexOf(boundary)),
  )
  assert.doesNotMatch(assembled, /private-/)
  const catalog = await openCatalog(resolve(dir, 'publisher/policy.json'))
  const verify = () => authorize(catalog, 'forge/gitea-issues', 'forge/gitea-issues', 'desk/tracker')
  await verify()
  const rule = resolve(dir, 'publisher/issues/rule.json')
  await write(rule, { ...(await read(rule)), creator: 'another-ci' })
  await assert.rejects(verify(), /Provider inventory changed/)
})

test('legacy checkout still provisions both views using the current Git tip', async (t) => {
  const components = ['forge/channel-log', 'forge/git', 'forge/tickets']
  const { config, root } = await install(t, { checkout }, components)
  assert.deepEqual(Object.keys(config.projects).sort(), ['engineering', 'project'])
  for (const id of Object.keys(config.projects)) {
    assert.equal((await root(id)).nodes.repo.use, 'forge/git@1.0.0')
  }
  const explicit = await install(t, { checkout, layout: 'project', ordered: false }, components)
  assert.deepEqual(Object.keys(explicit.config.projects), ['project'])
})
