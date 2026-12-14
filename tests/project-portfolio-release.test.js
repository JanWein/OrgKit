import assert from 'node:assert/strict'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { read, sha, write } from '../core/io.js'
import { packBlueprint } from '../core/transfer.js'
import { executionPin, openCatalog, publish } from '../core/registry.js'
import { designBlueprint } from '../core/closure.js'
import { treeDigest } from '../core/artifacts.js'
import { projectPortfolio } from '../examples/projects/portfolio.mjs'
import { portfolioRelease } from '../examples/projects/portfolio-release.mjs'
import { scratch } from './support.js'

const exec = promisify(execFile)
const script = resolve('examples/projects/portfolio.mjs')
const cli = async (...args) =>
  JSON.parse((await exec(process.execPath, [script, ...args], { windowsHide: true })).stdout)
const different = (s) => (s[0] === 'a' ? 'b' : 'a') + s.slice(1)
test('the signed transfer and Portfolio 1.0 retain their reviewed project adapter', async () => {
  const adapter = await readFile(resolve('examples/projects/provider.mjs'))
  assert.equal(sha(adapter), '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead')
})
const projects = [
  { id: 'support', project: 'Support_v1.2' },
  { id: 'web', project: 'Shop-22' },
]
async function files(dir, teams = projects) {
  await mkdir(dir, { mode: 0o700 })
  const config = resolve(dir, 'private.json')
  const rows = []
  for (const entry of teams) {
    const { id } = entry
    const token = async (name) => {
      const file = id + '-' + name + '.secret'
      await writeFile(resolve(dir, file), randomBytes(40).toString('hex'), { flag: 'wx', mode: 0o600 })
      return file
    }
    const host = dir.split(/[\\/]/).at(-1)
    rows.push({
      ...entry,
      gitea: {
        url: 'https://' + host + '.example.org/api/v1/repos/ops/' + id + '/',
        credentialFile: await token('git'),
      },
      matrix: {
        url: 'https://' + host + '.example.org/_matrix/client/v3/rooms/%21' + id + '%3Aexample.org/',
        credentialFile: await token('chat'),
      },
      commitStatus: {
        context: 'ci/' + id,
        creator: 'builder-' + host,
        credentialFile: await token('status'),
      },
    })
  }
  await write(config, { teams: rows })
  return config
}

test('the CLI exchanges only the signed public design, with separate receiver destinations and credentials', async (t) => {
  const base = await scratch(t)
  const issuer = resolve(base, 'issued'),
    receiver = resolve(base, 'received')
  const local = await files(resolve(base, 'author'))
  const target = await files(resolve(base, 'recipient'), [...projects].reverse())
  const issued = await cli('init', issuer, local, '--port', '4544')
  assert.equal(issued.deployed, false)
  const out = resolve(issuer, 'Outbox')
  assert.deepEqual((await readdir(out)).sort(), ['SHA256.txt', 'blueprint.json', 'forge.pub'])
  const bytes = await readFile(resolve(out, 'blueprint.json'))
  const archive = JSON.parse(bytes)
  assert.equal(sha(bytes), issued.sha256)
  assert.equal(archive.records.length, 11)
  assert.deepEqual(archive.adapters, [])
  const texts = archive.records.map((r) => Buffer.from(r.bytes, 'base64').toString('utf8')).join('\n')
  assert.doesNotMatch(texts, /\.secret|builder-author|author\.example\.org|ci\/support|ci\/web/)
  const installed = await cli(
    'adopt',
    receiver,
    target,
    '--from',
    out,
    '--publisher',
    issued.publisher,
    '--sha256',
    issued.sha256,
  )
  assert.deepEqual(installed, { ...issued, port: 4344 })
  assert.deepEqual(await readFile(resolve(receiver, 'Outbox/blueprint.json')), bytes)
  assert(!existsSync(resolve(receiver, 'catalog/forge.key')))
  assert(existsSync(resolve(issuer, 'catalog/forge.key')))
  const hub = await read(resolve(receiver, 'policy.json'))
  assert.doesNotMatch(JSON.stringify(hub), /secretFiles|\.secret|author\.example\.org/)
  const worker = await read(resolve(receiver, 'worker/policy.json'))
  const rules = await read(resolve(receiver, 'worker/check/rule.json'))
  const writer = worker.providers['forge/gitea-issues']
  const folder = resolve(receiver, 'worker/issues')
  const guarded = await read(resolve(folder, 'rule.json'))
  assert.equal(writer.file, 'issues/checked-issues.mjs')
  assert.equal(writer.inventoryRoot, 'issues')
  assert.equal(writer.inventory, await treeDigest(folder))
  assert.equal(hub.providers['forge/gitea-issues'].workerPin, executionPin(writer))
  for (const { id, project } of projects) {
    const key = 'projects/' + id
    const def = hub.providers['forge/gitea-issues'].connections[key + '/desk/tracker']
    assert.equal(def.destination, 'https://recipient.example.org/api/v1/repos/ops/' + id + '/')
    assert.match(def.pin, /^[0-9a-f]{64}$/)
    assert.equal(
      worker.providers['forge/gitea'].connections[key + '/repo'].secretFiles.TOKEN,
      resolve(base, 'recipient', id + '-status.secret'),
    )
    assert.equal(rules.rules[key + '/check'].creator, 'builder-recipient')
    assert.deepEqual(guarded.rules[key + '/desk/tracker'], {
      ...rules.rules[key + '/check'],
      project,
      destination: def.destination,
    })
  }
  guarded.rules['projects/web/desk/tracker'].creator = 'unreviewed'
  await write(resolve(folder, 'rule.json'), guarded)
  assert.notEqual(writer.inventory, await treeDigest(folder))
})

test('a twelve-project installation resolves 48 resources with matching worker and Hub bindings', async (t) => {
  const base = await scratch(t)
  const many = Array.from({ length: 12 }, (_, i) => ({ id: 'group-' + i, project: 'Group-' + i }))
  const config = await files(resolve(base, 'capacity'), many)
  const dir = resolve(base, 'large')
  await projectPortfolio(dir, config)
  const catalog = await openCatalog(resolve(dir, 'catalog/policy.json'))
  const { resources, workflows } = designBlueprint(catalog, {
    root: await read(resolve(dir, 'company.json')),
  })
  assert.equal(resources.length, 48)
  assert.equal(workflows.length, 24)
  const worker = await read(resolve(dir, 'worker/policy.json'))
  const hub = await read(resolve(dir, 'policy.json'))
  const ids = new Set()
  for (const [provider, grant] of Object.entries(hub.providers)) {
    for (const [id, entry] of Object.entries(grant.connections)) {
      assert.equal(entry.destination, worker.providers[provider].connections[id].destination)
      ids.add(id)
    }
  }
  assert.equal(ids.size, 48)
})

test('handoff rejects an unconfirmed key, mismatched digest, wrong project and signed changes to a workflow', async (t) => {
  const base = await scratch(t)
  const issuer = resolve(base, 'original')
  const { source, archive, publisher, sha256 } = await portfolioRelease(issuer, projects)
  const transfer = { publicKey: source.publicKey, archive, publisher, sha256 }
  const config = await files(resolve(base, 'receiver'))
  async function denied(name, changes, reason) {
    const dir = resolve(base, name)
    await assert.rejects(projectPortfolio(dir, config, 4344, { ...transfer, ...changes }), reason)
    for (const f of ['hub.json', 'worker', 'policy.json', 'Outbox']) assert(!existsSync(resolve(dir, f)))
  }
  await denied('key', { publisher: different(publisher) }, /publisher/)
  await denied('archive', { sha256: different(sha256) }, /digest/)
  await denied('directory', { archive: issuer }, /regular portfolio file/)
  await denied('private', { publicKey: resolve(issuer, 'forge.key') }, /public key/)
  await assert.rejects(
    portfolioRelease(resolve(base, 'wrong-team'), [{ id: 'web', project: 'Other' }], transfer),
    /team configuration/,
  )
  // A legitimate signer can author a different design. A valid signature alone
  // cannot authorize that design for the fixed operational template.
  const key = resolve(issuer, 'forge.key')
  const policy = resolve(issuer, 'policy.json')
  const other = resolve(base, 'different')
  const settings = await read(policy)
  delete settings.sources.forge.snapshot
  settings.sources.forge.location = other
  await write(policy, settings)
  const manifests = JSON.parse(await readFile(archive)).records.map((r) =>
    JSON.parse(Buffer.from(r.bytes, 'base64')),
  )
  const order = ['forge/live-desk', 'forge/checked-project', 'forge/live-portfolio']
  for (const m of manifests.filter((m) => m.kind !== 'Blueprint')) await publish(m, other, key)
  for (const name of order) {
    let m = manifests.find((m) => m.name === name)
    if (name !== 'forge/live-desk') {
      delete m.metadata['orgkit.dependencies']
      if (name === 'forge/checked-project') m.workflows.review.approval = false
      m = designBlueprint(await openCatalog(policy), { root: m }).manifest
    }
    await publish(m, other, key)
  }
  const args = [policy, 'forge/live-portfolio@1.0.0', resolve(base, 'modified.json')]
  const preview = await packBlueprint(...args)
  await packBlueprint(...args, [], preview.review)
  await denied('modified', { archive: args[2], sha256: preview.sha256 }, /Unexpected portfolio release/)
})
