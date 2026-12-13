import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { scratch } from './support.js'

const git = 'forge/git'
const nested = 'group/repo'
const head = 'forge/revision@1.0.0'
const group = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'forge/group',
  version: '1.0.0',
  title: 'Group',
  nodes: { repo: { use: git + '@1.0.0' } },
  provides: { head },
  exports: { head: 'repo.head' },
}
const root = {
  ...group,
  name: 'local/project',
  nodes: { ...group.nodes, group: { use: 'forge/group@1.0.0' } },
  provides: { first: head, second: head },
  exports: { first: 'group.head', second: 'repo.head' },
}
const current = (engine, id) => engine.invoke(id, 'head', 'current', {})
const publicOnly = (value) =>
  assert.doesNotMatch(JSON.stringify(value), /private-|ORGKIT_PRIVATE|REPOSITORY/)
const reject = (promise, pattern = /connection/i) =>
  assert.rejects(promise, (error) => {
    publicOnly(error.message)
    assert.match(error.message, pattern)
    return true
  })

// Each synthetic repository lives under scratch. Do not inherit a developer's Git settings.
function checkout(dir, title) {
  const run = (...args) =>
    execFileSync('git', args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    }).trim()
  run('init', '--initial-branch=main', dir)
  run(
    '-C',
    dir,
    '-c',
    'user.name=OrgKit Demo',
    '-c',
    'user.email=demo@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    title,
  )
  return run('-C', dir, 'rev-parse', 'HEAD')
}

async function fixture(t) {
  const base = await scratch(t)
  const location = resolve(base, 'registry')
  const { publicKey, privateKey } = await keygen(resolve(base, 'forge'))
  const release = (manifest) => publish(manifest, location, privateKey)
  const component = await read('examples/projects/catalog/git.json')
  await release(await read('examples/projects/catalog/revision.json'))
  await release(component)
  await release(group)
  const file = resolve('examples/projects/provider.mjs')
  const first = resolve(base, 'private-alpha')
  const second = resolve(base, 'private-beta')
  const path = resolve(base, 'private-source.path')
  await writeFile(path, first)
  const env = 'ORGKIT_PRIVATE_' + randomBytes(8).toString('hex')
  process.env[env] = second
  t.after(() => {
    delete process.env[env]
  })
  const grant = {
    runner: 'node',
    file,
    sha256: sha(await readFile(file)),
    packages: [git],
    actions: ['forge/revision#current'],
    readOnly: ['forge/revision#current'],
    connections: {
      [nested]: { package: git, secretFiles: { REPOSITORY: path } },
      repo: { package: git, secrets: { REPOSITORY: env } },
    },
  }
  const state = resolve(base, 'state')
  async function load(providers = { [git]: grant }) {
    const policy = resolve(base, 'policy.json')
    await write(policy, { sources: { forge: { location, publicKey } }, providers })
    const catalog = await openCatalog(policy)
    return { catalog, engine: runtime(catalog, state) }
  }
  return { first, second, path, env, state, grant, load, release, component }
}

test('full IDs isolate nested Git checkouts, persist only pins and support rotation at the same path', async (t) => {
  const { first, second, path, env, state, load } = await fixture(t)
  const a = checkout(first, 'private-first')
  const b = checkout(second, 'private-second')
  const { catalog, engine } = await load()
  const plan = await compose(catalog, root)
  const pins = plan.lock.connections
  assert.deepEqual(Object.keys(pins).sort(), [nested, 'repo'])
  assert.notEqual(pins.repo, pins[nested])
  for (const step of plan.steps) {
    assert.match(step.connection, /^[a-f0-9]{64}$/)
    assert.equal(step.connection, pins[step.id])
  }
  const preview = await engine.plan(plan)
  publicOnly(preview)
  const result = await engine.apply(plan, { review: preview.review })
  assert.equal(result.outputs.first.commit, a)
  assert.equal(result.outputs.second.commit, b)
  assert.equal((await current(engine, 'group')).commit, a)
  assert.equal((await current(engine, 'repo')).commit, b)
  const saved = await read(resolve(state, 'state.json'))
  publicOnly(saved)
  for (const resource of saved.resources) assert.equal(resource.connection, pins[resource.id])

  const { review } = await engine.plan(plan)
  await writeFile(path, second)
  process.env[env] = first
  const rotated = await load()
  const locked = await compose(rotated.catalog, root, {}, plan.lock)
  const updated = await rotated.engine.apply(locked, { review })
  assert.equal(updated.outputs.first.commit, b)
  assert.equal(updated.outputs.second.commit, a)
  assert.ok((await rotated.engine.status()).every((row) => row.healthy))
  await unlink(path)
  const status = await rotated.engine.status()
  publicOnly(status)
  assert.equal(status.find((row) => row.id === nested).healthy, false)
  assert.equal((await current(rotated.engine, 'repo')).commit, a)
  await writeFile(path, first)
  delete process.env[env]
  await reject(compose(rotated.catalog, root), /secret|connection/i)
  process.env[env] = second
  await rotated.engine.destroy()
  assert.deepEqual(await rotated.engine.status(), [])
})

test('a replaced or missing binding cannot reuse a review, retarget a resource or bypass teardown checks', async (t) => {
  const { first, second, path, state, grant, load } = await fixture(t)
  const a = checkout(first, 'private-first')
  const b = checkout(second, 'private-second')
  const original = await load()
  const plan = await compose(original.catalog, root)
  const { review } = await original.engine.plan(plan)
  const alternate = path + '.new'
  await writeFile(alternate, first)
  const changed = structuredClone(grant)
  changed.connections[nested].secretFiles.REPOSITORY = alternate
  const edited = await load({ [git]: changed })
  const replacement = await compose(edited.catalog, root)
  assert.notEqual(replacement.lock.connections[nested], plan.lock.connections[nested])
  assert.equal(replacement.lock.connections.repo, plan.lock.connections.repo)
  await reject(compose(edited.catalog, root, {}, plan.lock), /lock|connection/i)
  await reject(edited.engine.apply(replacement, { review }), /changed|review/i)
  await reject(edited.engine.apply(plan, { review }))
  assert.deepEqual(await original.engine.status(), [])
  await original.engine.apply(plan, { review })
  const file = resolve(state, 'state.json')
  const before = await readFile(file)
  const missing = structuredClone(grant)
  delete missing.connections[nested]
  const revoked = await load({ [git]: missing })
  await reject(compose(revoked.catalog, root), /Connection denied/)
  const renamed = structuredClone(grant)
  renamed.connections[nested].secretFiles = { REPOSITORY_ALT: path }
  const alias = await load({ [git]: renamed })
  const aliasPlan = await compose(alias.catalog, root)
  assert.notEqual(aliasPlan.lock.connections[nested], plan.lock.connections[nested])
  await reject(alias.engine.apply(aliasPlan))
  for (const { engine } of [edited, revoked, alias]) {
    await reject(engine.plan(replacement))
    await reject(engine.apply(replacement))
    await reject(current(engine, 'group'))
    await reject(engine.destroy())
    const status = await engine.status()
    publicOnly(status)
    assert.equal(status.find((row) => row.id === nested).healthy, false)
    assert.equal(status.find((row) => row.id === 'repo').healthy, true)
    assert.equal((await current(engine, 'repo')).commit, b)
    assert.deepEqual(await readFile(file), before)
  }
  assert.equal((await current(original.engine, 'group')).commit, a)
  const legacy = { ...grant, secrets: grant.connections.repo.secrets }
  delete legacy.connections
  const shared = await load({ [git]: legacy })
  const old = await compose(shared.catalog, root)
  assert.equal(old.lock.connections, undefined)
  assert.ok(old.steps.every((step) => !Object.hasOwn(step, 'connection')))
  await reject(shared.engine.apply(old))
  await reject(shared.engine.destroy())
  await reject(current(shared.engine, 'repo'))
  const moved = structuredClone(root)
  moved.nodes.renamed = moved.nodes.repo
  delete moved.nodes.repo
  moved.exports.second = 'renamed.head'
  moved.moves = { renamed: 'repo' }
  grant.connections.renamed = grant.connections.repo
  const next = await load()
  const move = await compose(next.catalog, moved)
  assert.notEqual(move.lock.connections.renamed, plan.lock.connections.repo)
  await reject(next.engine.plan(move))
  await reject(next.engine.apply(move, { review }))
  assert.deepEqual(await readFile(file), before)
})

test('a connection is specific to the provider and package even with identical secret references', async (t) => {
  const { component, release, grant, load } = await fixture(t)
  const alternate = 'forge/alternative'
  const fork = 'forge/fork'
  await release({ ...component, version: '1.0.1' })
  await release({ ...component, version: '1.1.0', provider: alternate })
  await release({ ...component, name: fork })
  grant.packages.push(fork)
  const providers = { [git]: grant, [alternate]: grant }
  const { catalog } = await load(providers)
  const pin = async (source, use) => {
    const plan = await compose(source, { ...group, nodes: { repo: { use } } })
    return plan.lock.connections.repo
  }
  const original = await pin(catalog, git + '@1.0.0')
  assert.equal(await pin(catalog, git + '@1.0.1'), original)
  assert.notEqual(await pin(catalog, git + '@1.1.0'), original)
  await reject(pin(catalog, fork + '@1.0.0'), /Connection denied/)
  grant.connections.repo.package = fork
  const replacement = await load(providers)
  assert.notEqual(await pin(replacement.catalog, fork + '@1.0.0'), original)
  await reject(pin(replacement.catalog, git + '@1.0.0'), /Connection denied/)
})
