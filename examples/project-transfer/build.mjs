// Generate a fresh controlled fixture with disposable keys using only the public CLI.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

assert.equal(process.argv.length, 3, 'Pass a new directory for the public fixture')
const output = resolve(process.argv[2])
const asset = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const work = await mkdtemp(resolve(tmpdir(), 'orgkit-transfer-publisher-'))
const cli = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, [asset('../bin/orgkit.js'), ...args], {
      cwd: work,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
    }),
  )
const save = (path, data) =>
  writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const adapter = (ns, name, file) =>
  cli('adapter', ns + '/' + name, '1.0.0', asset(file), ns, '--key', ns + '.key')

try {
  const sources = {},
    trust = {},
    keys = {}
  for (const ns of ['forge', 'lab']) {
    const { publicKey } = cli('keygen', ns)
    keys[ns] = publicKey
    const { fingerprint } = cli('fingerprint', publicKey)
    sources[ns] = { publicKey, fingerprint, location: ns }
    trust[ns] = { publicKey, fingerprint, location: 'unavailable/' + ns }
  }
  for (const file of [
    'catalog/revision',
    'catalog/queue',
    'catalog/channel',
    'catalog/git',
    'catalog/tickets',
    'catalog/channel-log',
    'status/commit-status',
    'blueprints/triage',
  ])
    cli('publish', asset('projects/' + file + '.json'), 'forge', '--key', 'forge.key')
  cli('publish', asset('project-lab/component.json'), 'lab', '--key', 'lab.key')
  adapter('forge', 'project-adapter', 'projects/provider.mjs')
  adapter('lab', 'check-adapter', 'project-lab/adapter.mjs')

  // prepare checks locally reviewed code and permissions without running it.
  // This planning policy and its paths never leave the publisher workspace.
  const providers = {}
  for (const [name, actions] of [
    ['forge/git', []],
    ['forge/tickets', ['forge/queue#open']],
    ['forge/channel-log', ['forge/channel#post']],
    ['lab/local-check', []],
  ]) {
    const file = asset(name.startsWith('forge/') ? 'projects/provider.mjs' : 'project-lab/adapter.mjs')
    providers[name] = { file, ...cli('hash', file), packages: [name], runner: 'node', actions }
  }
  await save(resolve(work, 'plan.json'), { sources, providers })
  const { review } = cli(
    'prepare',
    asset('project-lab/blueprint.json'),
    '--policy',
    'plan.json',
    '--save',
    'release.json',
  )
  cli('publish', 'release.json', 'lab', '--key', 'lab.key', '--review', review)
  const args = [
    'pack-blueprint',
    'lab/review@1.0.0',
    'review.json',
    '--policy',
    'plan.json',
    '--adapter',
    'lab/check-adapter@1.0.0',
    '--adapter',
    'forge/project-adapter@1.0.0',
  ]
  const preview = cli(...args)
  assert.equal(preview.releases.length, 12)
  const result = cli(...args, '--review', preview.review)
  assert.equal(result.sha256, preview.sha256)
  await mkdir(output)
  for (const file of ['review.json', ...Object.values(keys)])
    await copyFile(resolve(work, file), resolve(output, file))
  await copyFile(asset('project-lab/company.json'), resolve(output, 'company.json'))
  await save(resolve(output, 'trust.json'), { sources: trust, providers: {} })
  await save(resolve(output, 'keys.json'), keys)
  await writeFile(resolve(output, 'SHA256.txt'), result.sha256 + '\n', { flag: 'wx' })
  console.log(
    JSON.stringify({ root: result.root, sha256: result.sha256, releases: result.releases.length }),
  )
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
