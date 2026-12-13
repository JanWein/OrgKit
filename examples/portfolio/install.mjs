// SPDX-License-Identifier: MIT
// Install the local example through the public OrgKit CLI.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

const reviewHash = '7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8'
const trustHash = 'd077584fc2eb884c24c23c7c5cf6290478008627bab186ae65fc5ed342d417e5'
const forgeHash = '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead'
const reportHash = '99903cec51b7df190597ba00caa88e608ef6c5fc1f3d4a73b0e6e90f8bfd7d6d'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const save = (path, data) =>
  writeFile(path, Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })

// Keep the signed project and approval rules independent of editable design templates.
// Preserve the original German manifest text for compatibility with the 1.12.0 workshop.
const project = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'werkstatt/projekt',
  version: '1.0.0',
  title: 'IT-Projekt',
  description:
    'Die Git-Revision durchläuft eine Commit-Prüfung. Ticket und Teamnachricht brauchen jeweils eine eigene Freigabe.',
  icon: 'layers',
  nodes: {
    repo: { use: 'forge/git@1.0.0', inputs: { project: { $input: 'kennung' } } },
    check: { use: 'werkstatt/bericht@1.0.0', bindings: { head: 'repo.head' } },
    desk: { use: 'forge/triage@1.0.0', bindings: { head: 'repo.head' } },
  },
  provides: {
    head: 'forge/revision@1.0.0',
    queue: 'forge/queue@1.0.0',
    channel: 'forge/channel@1.0.0',
    result: 'forge/commit-status@1.0.0',
  },
  exports: { head: 'repo.head', queue: 'desk.queue', channel: 'desk.channel', result: 'check.result' },
  workflows: {
    review: { on: 'check.result.passed', invoke: 'desk.queue.open', approval: true, attempts: 1 },
    notify: { on: 'desk.queue.created', invoke: 'desk.channel.post', approval: true, attempts: 1 },
  },
  inputs: {
    type: 'object',
    properties: { kennung: { type: 'string', minLength: 1, maxLength: 48, title: 'Projektkennung' } },
    required: ['kennung'],
    additionalProperties: false,
  },
}

export function blueprints(teams) {
  const values = (fn) => Object.fromEntries(teams.map((team) => [team.id, fn(team)]))
  const base = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    version: '1.0.0',
    icon: 'layers',
    provides: values(() => 'forge/commit-status@1.0.0'),
  }
  return [
    project,
    {
      ...base,
      name: 'werkstatt/portfolio',
      title: 'Projektportfolio',
      nodes: values(({ project }) => ({ use: 'werkstatt/projekt@1.0.0', inputs: { kennung: project } })),
      exports: values(({ id }) => id + '.result'),
    },
    {
      ...base,
      name: 'werkstatt/betrieb',
      title: 'IT und Projektarbeit',
      nodes: { produkte: { use: 'werkstatt/portfolio@1.0.0' } },
      exports: values(({ id }) => 'produkte.' + id),
    },
  ]
}

async function publish(base, run, teams, forge) {
  const componentBytes = await readFile(new URL('./check/component.json', import.meta.url))
  assert.equal(
    hash(componentBytes),
    '3be8fdaba8ff2b6b163c1f6c50b621f98a38c157682a99750462d9329eac2551',
    'The local check component has changed.',
  )
  const component = JSON.parse(componentBytes)
  const adapter = await readFile(new URL('./check/adapter.mjs', import.meta.url))
  assert.equal(hash(adapter), reportHash, 'The local check adapter has changed.')
  assert.equal(component.name, 'werkstatt/bericht')
  assert.equal(component.provider, component.name)
  assert.equal(component.version, '1.0.0')
  assert.deepEqual(component.requires, { head: 'forge/revision@1.0.0' })
  assert.deepEqual(component.provides, { result: 'forge/commit-status@1.0.0' })
  const location = 'registry-werkstatt'
  const registry = join(base, location)
  const policy = join(base, 'katalog.json')
  const temp = await mkdtemp(join(tmpdir(), 'orgkit-signing-'))
  const file = (name) => join(temp, name)
  try {
    const { publicKey, privateKey } = run('keygen', file('werkstatt'))
    const { fingerprint } = run('fingerprint', publicKey)
    await copyFile(publicKey, join(base, 'werkstatt.pub'), 1)
    const source = { location, publicKey: 'werkstatt.pub', fingerprint }
    const sources = { forge, werkstatt: source }
    const snapshot = {}
    function record(entry) {
      snapshot[entry.name + '@' + entry.version] = entry.sha256
    }
    await save(file('component.json'), component)
    await save(file('adapter.mjs'), adapter)
    record(run('publish', file('component.json'), registry, '--key', privateKey))
    record(
      run('adapter', 'werkstatt/pruefer', '1.0.0', file('adapter.mjs'), registry, '--key', privateKey),
    )
    await save(policy, { sources, providers: {} })
    let root
    for (const blueprint of blueprints(teams)) {
      const slug = blueprint.name.split('/')[1]
      const draft = file(slug + '.json')
      await save(draft, blueprint)
      root = join(base, slug + '.json')
      const design = run('design', draft, '--policy', policy, '--save', root)
      const count = blueprint === project ? 1 : teams.length
      assert.equal(design.scope, 'design')
      assert.equal(design.resources.length, 4 * count)
      assert.equal(design.workflows.length, 2 * count)
      assert(design.workflows.every((w) => w.approval === true))
      assert.equal(design.review, hash(await readFile(root)))
      const entry = run('publish', root, registry, '--key', privateKey, '--review', design.review)
      assert.equal(entry.sha256, design.review)
      record(entry)
    }
    assert.equal(Object.keys(snapshot).length, 5)
    source.snapshot = snapshot
    const pinned = join(base, 'pakete.json')
    await save(pinned, { sources, providers: {} })
    return { root, policy: pinned }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function authorize(
  base,
  run,
  teams,
  policy,
  { prefix = '', projects = 'forge/project-adapter@1.0.0', check = 'werkstatt/pruefer@1.0.0' } = {},
) {
  const permissions = {
    'forge/git': ['revision#current'],
    'forge/tickets': ['queue#recent', 'queue#open'],
    'forge/channel-log': ['channel#recent', 'channel#post'],
    'werkstatt/bericht': ['commit-status#current'],
  }
  for (const name of Object.keys(permissions)) {
    const report = name === 'werkstatt/bericht'
    const adapter = report ? check : projects
    const stage = join(base, 'adapter-' + name.split('/')[1])
    const args = ['install', name + '@1.0.0', adapter, stage, '--policy', policy]
    const plan = run(...args)
    assert.equal(plan.provider, name)
    assert.equal(plan.runner, 'node')
    const expected = report ? reportHash : forgeHash
    assert.deepEqual(plan.files, [['adapter.mjs', expected]])
    assert.equal(hash(await readFile(join(stage, 'code/adapter.mjs'))), expected)
    policy = run(...args, '--review', plan.review).output
  }
  const approved = await read(policy)
  assert.deepEqual(Object.keys(approved.providers).sort(), Object.keys(permissions).sort())
  for (const [name, grant] of Object.entries(approved.providers)) {
    const [readAction, writeAction] = permissions[name]
    grant.readOnly = ['forge/' + readAction]
    grant.actions = writeAction ? [...grant.readOnly, 'forge/' + writeAction] : grant.readOnly
    grant.durableApply = [name]
    if (name === 'forge/git' || name === 'werkstatt/bericht') {
      const git = name === 'forge/git'
      grant.connections = Object.fromEntries(
        teams.map(({ id, repository, report }) => [
          prefix + 'produkte/' + id + (git ? '/repo' : '/check'),
          { package: name, paths: git ? { REPOSITORY: repository } : { REPORT: report } },
        ]),
      )
    }
  }
  const output = join(base, 'betrieb-policy.json')
  await save(output, approved)
  return output
}

function validateTeams(teams) {
  assert(
    teams.length && new Set(teams.map((t) => t.id)).size === teams.length,
    'Use a distinct ID for each project.',
  )
  for (const { id, project, repository, report } of teams) {
    assert(
      /^[a-z][a-z0-9-]{0,47}$/.test(id) && !['constructor', 'prototype'].includes(id),
      'Invalid project ID.',
    )
    assert(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(project), 'Invalid project code.')
    assert(isAbsolute(repository) && isAbsolute(report), 'Absolute local paths required.')
  }
}

// Keep the verified import intact. The receiver signs only its own pinned adapter bytes.
export async function attach({ runtime, dir, run, teams }) {
  validateTeams(teams)
  const base = resolve(dir, 'installation')
  const { sources, providers } = await read(join(base, 'pakete.json'))
  assert.deepEqual(providers, {})
  assert.deepEqual(Object.keys(sources).sort(), ['forge', 'werkstatt'])
  for (const [ns, source] of Object.entries(sources)) {
    assert.equal(source.location, 'registry-' + ns)
    assert(source.snapshot)
  }
  const projects = await readFile(resolve(runtime, 'examples/projects/provider.mjs'))
  const check = await readFile(new URL('./check/adapter.mjs', import.meta.url))
  assert.equal(hash(projects), forgeHash, 'The project adapter has changed.')
  assert.equal(hash(check), reportHash, 'The local check adapter has changed.')
  const location = 'registry-local'
  const registry = join(base, location)
  const policy = join(base, 'adapters.json')
  await mkdir(registry, { mode: 0o700 })
  const temp = await mkdtemp(join(tmpdir(), 'orgkit-receiver-'))
  try {
    const { publicKey, privateKey } = run('keygen', join(temp, 'local'))
    const { fingerprint } = run('fingerprint', publicKey)
    await copyFile(publicKey, join(base, 'local.pub'), 1)
    const snapshot = {}
    for (const [slug, bytes] of Object.entries({ projects, check })) {
      const file = join(temp, slug + '.mjs')
      await save(file, bytes)
      const name = 'local/' + slug
      const entry = run('adapter', name, '1.0.0', file, registry, '--key', privateKey)
      assert.equal(entry.name, name)
      assert.equal(entry.version, '1.0.0')
      snapshot[name + '@1.0.0'] = entry.sha256
    }
    const local = { location, publicKey: 'local.pub', fingerprint, snapshot }
    await save(policy, { sources: { ...sources, local }, providers: {} })
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
  return authorize(base, run, teams, policy, {
    prefix: 'source/',
    projects: 'local/projects@1.0.0',
    check: 'local/check@1.0.0',
  })
}

export async function install({ runtime, dir, run, teams }) {
  validateTeams(teams)
  const base = resolve(dir, 'installation')
  const sample = (name) => resolve(runtime, 'examples/project-transfer/sample', name)
  assert.equal(hash(await readFile(sample('trust.json'))), trustHash)
  const args = [
    'unpack-blueprint',
    sample('review.json'),
    base,
    '--policy',
    sample('trust.json'),
    '--sha256',
    reviewHash,
  ]
  const preview = run(...args)
  assert.equal(preview.root, 'lab/review@1.0.0')
  assert.equal(preview.providerGrantsAdded, 0)
  const { output } = run(...args, '--review', preview.review)
  const incoming = await read(output)
  assert.deepEqual(incoming.providers, {})
  const { root, policy } = await publish(base, run, teams, incoming.sources.forge)
  return { root, policy: await authorize(base, run, teams, policy) }
}
