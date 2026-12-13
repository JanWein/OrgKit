import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

if (process.argv.length !== 3) {
  console.error('Usage: node qualification/portable/verify.mjs PATH_TO_RUNTIME')
  process.exit(2)
}

const runtime = resolve(process.argv[2])
const cli = join(runtime, 'bin', 'orgkit.js')
const temp = await mkdtemp(join(tmpdir(), 'orgkit portable-'))
const author = join(temp, 'author')
const consumer = join(temp, 'consumer')
const sdk = join(consumer, 'node_modules', 'orgkit')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: temp,
  TEMP: temp,
  TMP: temp,
  TMPDIR: temp,
}
const execute = promisify(execFile)
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const write = (path, data) => writeFile(path, JSON.stringify(data))
const clean = (path) => rm(path, { recursive: true, force: true, maxRetries: 5 })
let step = 'setup'

async function run(cwd, command, ...args) {
  step = command
  const { stdout } = await execute(process.execPath, [cli, command, ...args], {
    cwd,
    env,
    windowsHide: true,
    timeout: 60000,
  })
  return JSON.parse(stdout)
}

const publish = (...args) => run(author, ...args)
const use = (...args) => run(consumer, ...args)
const denied = (command, reason) =>
  assert.rejects(command, (err) => err.code === 1 && reason.test(err.stderr))

// This adapter is written by the test publisher and uses the public SDK export.
// Its complete source is also the consumer's independent review fixture.
const adapter = `import { runProvider } from 'orgkit/provider'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
await runProvider({
  apply({ inputs }) {
    writeFileSync('message.txt', inputs.message)
    return { outputs: { value: inputs.message } }
  },
  status() { return { healthy: existsSync('message.txt') } },
  destroy() { rmSync('message.txt', { force: true }) }
})
`
const name = 'acme/notice'
const nextMessage = 'Updated release'
const root = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'local/project',
  title: 'project',
  version: '1.0.0',
  nodes: { source: { use: 'acme/notice-suite@1.0.0' } },
  provides: { value: 'acme/notice-value@1.0.0' },
  exports: { value: 'source.value' },
}

async function produce(location) {
  await run(temp, 'create', name, author)
  const { fingerprint } = await publish('fingerprint', 'keys/acme.pub')
  const sign = ['registries/acme', '--key', 'keys/acme.key']
  await writeFile(join(author, 'adapter.mjs'), adapter)
  await publish('adapter', 'acme/code', '1.0.0', 'adapter.mjs', ...sign)
  await write(join(author, 'details.json'), {
    namespace: 'acme',
    owner: 'Portable test',
    license: 'MIT',
    source: location,
    location,
    expires: new Date(Date.now() + 86400000).toISOString(),
  })
  async function mirror(folder, count) {
    const policy = ['--policy', 'policy.json']
    const listing = await publish(
      'profile',
      'details.json',
      ...policy,
      '--key',
      'keys/acme.key',
      '--detailed',
    )
    await write(join(author, 'listing.json'), listing)
    const args = ['mirror', 'listing.json', join(consumer, folder), ...policy]
    const preview = await publish(...args)
    assert.equal(preview.fingerprint, fingerprint)
    assert.equal(preview.adapters, 1)
    assert.equal(preview.releases.length, count)
    assert.equal((await publish(...args, '--review', preview.review)).exported, true)
  }
  await mirror('initial', 4)
  const component = await read(join(author, 'component.json'))
  component.version = '1.1.0'
  component.inputs.properties.message.default = nextMessage
  await write(join(author, 'component.json'), component)
  await publish('publish', 'component.json', ...sign)
  await mirror('upgrade', 5)
  await clean(author)
  return fingerprint
}

async function deploy(policy, fingerprint, upgrade = false) {
  const version = upgrade ? '1.1.0' : '1.0.0'
  const args = ['install', name + '@' + version, 'acme/code@1.0.0', version, '--policy', policy]
  if (upgrade) args.push('--replace')
  const proposal = await use(...args)
  assert.equal(proposal.adapterSigner, fingerprint)
  assert.equal(proposal.componentSigner, fingerprint)
  const staged = join(consumer, version, 'code', 'adapter.mjs')
  assert.equal(await readFile(staged, 'utf8'), adapter)
  args.push('--review', proposal.review)
  if (!upgrade) {
    await writeFile(staged, adapter + '// modified')
    await denied(use(...args), /Review or installed bytes changed/)
    await writeFile(staged, adapter)
  }
  const { output, grant } = await use(...args)
  assert.deepEqual(grant.packages, [name])
  assert.deepEqual(grant.actions, [])
  const lockFile = version + '.lock.json'
  const lock = await use('lock', 'root.json', lockFile, '--policy', output)
  assert.equal(lock.selections[name + '@^1.0.0'].version, version)
  const locked = ['root.json', '--locked', lockFile, '--policy', output]
  const plan = await use('plan', ...locked)
  assert.deepEqual(
    plan.changes.map((c) => c.operation),
    [upgrade ? 'update' : 'create'],
  )
  const result = await use('apply', ...locked, '--review', plan.review)
  assert.equal(result.outputs.value, upgrade ? nextMessage : 'Hello from acme')
  const status = await use('status', '--policy', output)
  assert.equal(status.length, 1)
  assert.equal(status[0].healthy, true)
  assert.equal(status[0].version, version)
  return output
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

async function studio(policy) {
  step = 'studio'
  const reservation = createServer()
  const port = await listen(reservation)
  await new Promise((done) => reservation.close(done))
  const base = 'http://127.0.0.1:' + port
  const child = spawn(
    process.execPath,
    [cli, 'studio', 'root.json', '--policy', policy, '--port', String(port)],
    {
      env,
      cwd: consumer,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  const closed = once(child, 'close')
  async function get(path, type) {
    const response = await fetch(base + path, { redirect: 'error', signal: AbortSignal.timeout(10000) })
    assert.equal(response.status, 200)
    assert.ok(response.headers.get('content-type').startsWith(type))
    return response.text()
  }
  try {
    const ready = once(child.stdout, 'data', { signal: AbortSignal.timeout(30000) })
    const [message] = await Promise.race([ready, closed])
    assert.ok(String(message).includes(base))
    const html = await get('/', 'text/html')
    assert.match(html, /<title>OrgKit Studio<\/title>/)
    for (const [extension, type] of [
      ['js', 'text/javascript'],
      ['css', 'text/css'],
    ]) {
      const path = html.match(new RegExp('"(\/assets\/[\\w.-]+\\.' + extension + ')"'))[1]
      const body = await get(path, type)
      assert.ok(body.length > 0 && body === (await readFile(join(runtime, 'dist', path), 'utf8')))
    }
    const workspace = JSON.parse(await get('/api/workspace', 'application/json'))
    assert.deepEqual(workspace.root, root)
    assert.deepEqual(workspace.sources, ['acme'])
  } finally {
    child.kill()
    await closed
  }
}

async function consume(fingerprint) {
  const trust = (identity) => use('trust', 'initial/listing.json', identity, 'trusted.json', '--mirror')
  await denied(trust('0'.repeat(64)), /Verify publisher fingerprint/)
  assert.equal((await trust(fingerprint)).providerGrantsAdded, 0)
  const { manifest } = await use(
    'starter',
    'blueprint',
    'local/project',
    'composition',
    '--from',
    'acme/notice-suite@1.0.0',
    '--policy',
    'trusted.json',
  )
  const generated = await read(manifest)
  assert.deepEqual(generated, root)
  await write(join(consumer, 'root.json'), generated)
  await denied(use('plan', 'root.json', '--policy', 'trusted.json'), /Provider denied/)
  const first = await deploy('trusted.json', fingerprint)
  const update = [
    'update-snapshot',
    'upgrade/listing.json',
    'updated.json',
    '--policy',
    first,
    '--mirror',
  ]
  const preview = await use(...update)
  assert.deepEqual(
    preview.additions.map((m) => m.name + '@' + m.version),
    [name + '@1.1.0'],
  )
  assert.equal((await use(...update, '--review', preview.review)).providerGrantsAdded, 0)
  const previous = await use(
    'plan',
    'root.json',
    '--locked',
    '1.0.0.lock.json',
    '--policy',
    'updated.json',
  )
  assert.equal(previous.changes[0].operation, 'check')
  await denied(use('plan', 'root.json', '--policy', 'updated.json'), /Component release denied/)
  const policy = await deploy('updated.json', fingerprint, true)
  await studio(policy)
  await use('destroy', '--policy', policy, '--yes')
  assert.deepEqual(await use('status', '--policy', policy), [])
}

// If the offline consumer ever calls the advertised registry, fail the run.
let requests = 0
const registry = createServer((_, res) => {
  requests++
  res.writeHead(503).end()
})
try {
  await mkdir(join(consumer, 'node_modules'), { recursive: true })
  const fingerprint = await produce('http://127.0.0.1:' + (await listen(registry)) + '/acme')
  step = 'SDK link'
  await symlink(runtime, sdk, process.platform === 'win32' ? 'junction' : 'dir')
  try {
    await consume(fingerprint)
  } finally {
    await unlink(sdk)
  }
  assert.equal(requests, 0)
  console.log(
    JSON.stringify({
      passed: true,
      node: process.version,
      platform: process.platform,
      component: name,
      versions: ['1.0.0', '1.1.0'],
      registryRequests: requests,
      studio: true,
    }),
  )
} catch (error) {
  // Keep subprocess arguments, signing material and raw command output out of reports.
  const line = error.stack?.match(/verify\.mjs:(\d+):/)?.[1]
  console.error('Portable qualification failed during ' + step + (line ? ' at line ' + line : ''))
  process.exitCode = 1
} finally {
  registry.close()
  await clean(temp)
}
