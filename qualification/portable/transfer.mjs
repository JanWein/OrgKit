import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

if (process.argv.length !== 3) {
  console.error('Usage: node qualification/portable/transfer.mjs PATH_TO_RUNTIME')
  process.exit(2)
}

const cli = resolve(process.argv[2], 'bin/orgkit.js')
const temp = await mkdtemp(join(tmpdir(), 'orgkit transfer-'))
const sender = join(temp, 'publishers')
const recipient = join(temp, 'recipient')
const archive = join(recipient, 'triage.json')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: temp,
  TEMP: temp,
  TMP: temp,
  TMPDIR: temp,
  GIT_CONFIG_NOSYSTEM: '1',
}
const execute = promisify(execFile)
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const save = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n')
const clean = (path) => rm(path, { recursive: true, force: true, maxRetries: 5 })
let step = 'setup'

async function run(cwd, command, ...args) {
  step = command
  const git = command === 'git'
  const { stdout } = await execute(
    git ? 'git' : process.execPath,
    git ? args : [cli, command, ...args],
    { cwd, env, windowsHide: true, timeout: 60000 },
  )
  return git ? stdout.trim() : JSON.parse(stdout)
}

const send = (...args) => run(sender, ...args)
const receive = (...args) => run(recipient, ...args)
const component = 'tools/fixture@1.0.0'
const adapter = 'tools/local@1.0.0'
const project = 'projects/triage@1.0.0'

async function repository(folder) {
  await run(folder, 'git', 'init', '--quiet', '--template=')
  await run(folder, 'git', 'add', '.')
  assert.match(await run(folder, 'git', 'write-tree'), /^[a-f0-9]{40,64}$/)
}

// Each operator reviews the staged executable against the original generated source.
async function install(folder, policy, expected) {
  const args = ['install', component, adapter, 'stage', '--policy', policy]
  const preview = await run(folder, ...args)
  assert.deepEqual(await readFile(join(folder, 'stage/code/adapter.mjs')), expected)
  const { output, grant } = await run(folder, ...args, '--review', preview.review)
  assert.deepEqual(grant.packages, ['tools/fixture'])
  assert.deepEqual(grant.actions, [])
  return output
}

async function publish() {
  const sources = {}
  const approved = {}
  async function release(ns, file, review) {
    await repository(join(sender, ns))
    await send('keygen', ns)
    const location = 'registries/' + ns
    const publicKey = ns + '.pub'
    const sign = [location, '--key', ns + '.key']
    await send('publish', ns + '/' + file, ...sign, ...(review ? ['--review', review] : []))
    if (ns === 'tools') await send('adapter', 'tools/local', '1.0.0', 'tools/adapter.mjs', ...sign)
    sources[ns] = { publicKey, location }
    await save(join(sender, 'exporter.json'), { sources, providers: {} })
    // Model prior enrollment through a separate channel. Those registries will be unavailable.
    await copyFile(join(sender, publicKey), join(recipient, publicKey))
    approved[ns] = { publicKey, location: 'unavailable/' + ns }
  }

  await send('starter', 'capability', 'contracts/ticket-summary', 'contracts')
  const path = join(sender, 'contracts/capability.json')
  const contract = await read(path)
  contract.schema = {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'summary'],
    properties: { id: { type: 'string', minLength: 1 }, summary: { type: 'string', minLength: 1 } },
  }
  await save(path, contract)
  await release('contracts', 'capability.json')

  const from = (ref) => ['--policy', 'exporter.json', '--from', ref]
  await send('starter', 'component', 'tools/fixture', 'tools', ...from('contracts/ticket-summary@1.0.0'))
  await release('tools', 'component.json')
  const expected = await readFile(join(sender, 'tools/adapter.mjs'))
  await send('starter', 'blueprint', 'projects/triage', 'projects', ...from(component))
  const policy = await install(sender, 'exporter.json', expected)
  await save(join(sender, 'input.json'), { value: { id: 'IT-1', summary: 'Test fixture' } })
  const prepared = await send(
    'prepare',
    'projects/blueprint.json',
    '--policy',
    policy,
    '--input',
    'input.json',
    '--save',
    'projects/release.json',
  )
  assert.equal(prepared.dependencies, 2)
  await release('projects', 'release.json', prepared.review)
  await save(join(recipient, 'recipient.json'), { sources: approved, providers: {} })

  const pack = ['pack-blueprint', project, archive, '--policy', 'exporter.json', '--adapter', adapter]
  const preview = await send(...pack)
  assert.equal(preview.root, project)
  await assert.rejects(stat(archive), { code: 'ENOENT' })
  const { sha256 } = await send(...pack, '--review', preview.review)
  assert.equal(sha256, preview.sha256)
  const bytes = await readFile(archive)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256)
  await clean(sender)
  return { expected, sha256 }
}

async function consume({ expected, sha256 }) {
  const unpack = ['unpack-blueprint', archive, 'local', '--policy', 'recipient.json', '--sha256', sha256]
  const preview = await receive(...unpack)
  assert.equal(preview.root, project)
  const local = join(recipient, 'local')
  await assert.rejects(stat(local), { code: 'ENOENT' })
  await receive(...unpack, '--review', preview.review)
  const policy = join(local, 'policy.json')
  const imported = await read(policy)
  assert.deepEqual(imported.providers, {})
  assert.deepEqual(Object.keys(imported.sources).sort(), ['contracts', 'projects', 'tools'])
  for (const { location, publicKey } of Object.values(imported.sources)) {
    for (const path of [location, publicKey]) assert.ok(resolve(local, path).startsWith(local + sep))
  }

  await receive('starter', 'blueprint', 'team/work', 'team', '--from', project, '--policy', policy)
  const file = join(recipient, 'team/blueprint.json')
  const root = await read(file)
  const primary = { id: 'IT-17', summary: 'Review merge request' }
  const followup = { id: 'IT-18', summary: 'Prepare release notes' }
  root.nodes.followup = { use: project, inputs: { value: followup } }
  root.provides.followup = root.provides.value
  root.exports.followup = 'followup.value'
  await save(file, root)
  await repository(join(recipient, 'team'))
  await save(join(recipient, 'input.json'), { value: primary })
  const input = ['--input', 'input.json']
  await assert.rejects(
    receive('plan', file, ...input, '--policy', policy),
    (err) => err.code === 1 && /Provider denied/.test(err.stderr),
  )
  const active = ['--policy', await install(recipient, policy, expected)]
  await receive('lock', file, 'team.lock.json', ...input, ...active)
  const locked = [file, ...input, ...active, '--locked', 'team.lock.json']
  const plan = await receive('plan', ...locked)
  assert.deepEqual(
    plan.changes.map((c) => c.operation),
    ['create', 'create'],
  )
  const result = await receive('apply', ...locked, '--review', plan.review)
  assert.deepEqual(result.outputs, { value: primary, followup })
  const status = await receive('status', ...active)
  assert.deepEqual(
    status.map((r) => r.healthy),
    [true, true],
  )
  await receive('destroy', '--yes', ...active)
  assert.deepEqual(await receive('status', ...active), [])
}

try {
  await mkdir(sender)
  await mkdir(recipient)
  await consume(await publish())
  console.log(JSON.stringify({ passed: true, project, publishers: 3, tickets: 2, remaining: 0 }))
} catch (error) {
  const line = error.stack?.match(/transfer\.mjs:(\d+):/)?.[1]
  console.error('Transfer failed during ' + step + (line ? ' at line ' + line : ''))
  process.exitCode = 1
} finally {
  await clean(temp)
}
