import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { client } from '../core/client.js'
import { request } from '../core/http.js'
import { hub } from '../core/hub.js'
import { digest, read, sha, write } from '../core/io.js'
import { executionPin, keygen, publish } from '../core/registry.js'
import { validatePolicy } from '../core/schema.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

const name = 'forge/git'
const contract = 'forge/revision@1.0.0'
const current = { port: 'head', action: 'current', input: {} }
const blueprint = { apiVersion: 'orgkit/v1', kind: 'Blueprint', version: '1.0.0', title: 'Repositories' }

function checkout(dir, message) {
  const git = (...args) =>
    execFileSync('git', args, {
      windowsHide: true,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    })
  git('init', '--quiet', '--initial-branch=main', dir)
  git(
    '-C',
    dir,
    '-c',
    'user.name=OrgKit',
    '-c',
    'user.email=test@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    message,
  )
  return git('-C', dir, 'rev-parse', 'HEAD').trim()
}

async function setup(t) {
  const variables = [],
    servers = []
  t.after(async () => {
    for (const server of servers.reverse()) await new Promise((done) => server.close(done))
    for (const key of variables) delete process.env[key]
  })
  const base = await scratch(t)
  const path = (file) => resolve(base, file)
  const variable = (value = randomBytes(32).toString('hex')) => {
    const key = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
    variables.push(key)
    process.env[key] = value
    return key
  }
  const url = (server) => {
    servers.push(server)
    return 'http://127.0.0.1:' + server.address().port
  }
  const left = checkout(path('checkout-a'), 'Left')
  const right = checkout(path('checkout-b'), 'Right')
  assert.notEqual(left, right)
  await writeFile(path('repository.secret'), path('checkout-a'))
  const { publicKey, privateKey } = await keygen(path('forge'))
  const location = path('registry')
  const release = (manifest) => publish(manifest, location, privateKey)
  const revision = await release(await read('examples/projects/catalog/revision.json'))
  const git = await release(await read('examples/projects/catalog/git.json'))
  const file = resolve('examples/projects/provider.mjs')
  const actions = ['forge/revision#current']
  const common = {
    sha256: sha(await readFile(file)),
    packages: [name],
    releases: [git.sha256],
    actions,
    readOnly: actions,
  }
  const local = {
    ...common,
    runner: 'node',
    file,
    connections: {
      'left/repo': { package: name, secretFiles: { REPOSITORY: path('repository.secret') } },
      'right/repo': { package: name, secrets: { REPOSITORY: variable(path('checkout-b')) } },
    },
  }
  const policy = (grant) => ({
    sources: { forge: { location, publicKey } },
    providers: { [name]: grant },
  })
  const team = { policy: path('team.json'), tokenEnv: variable() }
  const other = { policy: path('other.json'), tokenEnv: variable() }
  const save = (grant) => write(team.policy, policy(grant))
  await save(local)
  await write(
    other.policy,
    policy({ ...local, connections: { 'left/repo': local.connections['right/repo'] } }),
  )
  const pins = () => {
    const out = execFileSync(
      process.execPath,
      ['bin/orgkit.js', 'connection-pins', '--policy', team.policy],
      {
        windowsHide: true,
        encoding: 'utf8',
      },
    )
    assert.doesNotMatch(out, /REPOSITORY|ORGKIT_TEST_|repository\.secret|checkout-[ab]/)
    const result = JSON.parse(out)
    const { workerPin, connections } = result.providers[name]
    assert.equal(workerPin, executionPin(local))
    const expected = {}
    for (const id of Object.keys(local.connections)) {
      const { pin } = connections[id]
      assert.match(pin, /^[a-f0-9]{64}$/)
      expected[id] = { package: name, pin }
    }
    assert.deepEqual(result, { providers: { [name]: { workerPin, connections: expected } } })
    assert.notEqual(connections['left/repo'].pin, connections['right/repo'].pin)
    return result.providers[name]
  }
  await write(path('worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { team, other },
  })
  const endpoint = url(await worker(path('worker.json'))) + '/v1/execute'
  const remote = { ...common, runner: 'remote', endpoint, tokenEnv: team.tokenEnv, ...pins() }
  const message = {
    instance: randomUUID(),
    provider: name,
    sha256: common.sha256,
    packageDigest: git.sha256,
    contracts: { [contract]: revision.sha256 },
  }
  const send = (body, identity = team) => request(endpoint, process.env[identity.tokenEnv], body)
  return {
    path,
    variable,
    url,
    left,
    right,
    release,
    policy,
    local,
    remote,
    save,
    pins,
    message,
    send,
    other,
  }
}

test('Hub uses the CLI pins for two nested copies of the same signed Git component', async (t) => {
  const { path, variable, url, left, right, release, policy, local, remote, save } = await setup(t)
  await release({
    ...blueprint,
    name: 'forge/repository',
    nodes: { repo: { use: name + '@1.0.0' } },
    provides: { head: contract },
    exports: { head: 'repo.head' },
  })
  const repo = { use: 'forge/repository@1.0.0' }
  const root = {
    ...blueprint,
    name: 'workspace/projects',
    nodes: { left: repo, right: repo },
    provides: { left: contract, right: contract },
    exports: { left: 'left.head', right: 'right.head' },
  }
  const { secretFiles } = local.connections['left/repo']
  const { secrets } = local.connections['right/repo']
  for (const aliases of [{ secretFiles }, { secrets }])
    assert.throws(() => validatePolicy(policy({ ...local, ...aliases })), /Operator policy/)
  const missing = structuredClone(remote)
  delete missing.workerPin
  assert.throws(() => validatePolicy(policy(missing)), /Operator policy/)
  const incomplete = structuredClone(remote)
  delete incomplete.connections['left/repo'].pin
  assert.throws(() => validatePolicy(policy(incomplete)), /Operator policy/)
  const project = { root: path('root.json'), policy: path('hub-policy.json') }
  await write(project.root, root)
  await write(project.policy, policy(remote))
  const owner = {
    tokenEnv: variable(),
    projects: {
      demo: {
        permissions: ['catalog', 'plan', 'deploy', 'status', 'destroy'],
        actions: ['left/repo.head.current', 'right/repo.head.current'],
      },
    },
  }
  await write(path('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects: { demo: project },
    identities: { owner },
  })
  const api = client(url(await hub(path('hub.json'))), 'demo', owner.tokenEnv)
  const { review } = await api('plan', { root })
  const { outputs } = await api('apply', { review })
  assert.equal(outputs.left.commit, left)
  assert.equal(outputs.right.commit, right)
  const checkActive = async () => {
    for (const id of ['left', 'right']) {
      const { output } = await api('invoke', { id: id + '/repo', ...current })
      assert.deepEqual(output, outputs[id])
    }
  }
  await checkActive()
  assert.deepEqual(
    (await api('status')).map((item) => item.healthy),
    [true, true],
  )
  const changed = structuredClone(remote)
  changed.connections['left/repo'].pin = remote.connections['right/repo'].pin
  await write(project.policy, policy(changed))
  await assert.rejects(api('invoke', { id: 'left/repo', ...current }), /Connection changed/)
  await write(project.policy, policy(remote))
  // Destroy runs in reverse order. A stale left pin must stop it before right is removed.
  const reviewed = await api('plan', { destroy: true })
  const moved = structuredClone(local)
  moved.connections['left/repo'] = local.connections['right/repo']
  await save(moved)
  await assert.rejects(api('apply', { review: reviewed.review, confirm: 'demo' }), /Deployment changed/)
  // Reviewing an already degraded deployment still cannot bypass the worker preflight.
  const degraded = await api('plan', { destroy: true })
  await assert.rejects(
    api('apply', { review: degraded.review, confirm: 'demo' }),
    /left\/repo check-destroy: .*Worker connection mismatch/,
  )
  await save(local)
  await checkActive()
  const destroy = await api('plan', { destroy: true })
  assert.equal((await api('apply', { review: destroy.review, confirm: 'demo' })).removed.length, 2)
})

test('worker verifies the connection and execution pin on the wire and preserves the first binding', async (t) => {
  const { path, message, local, remote, save, pins, send, other, left, right } = await setup(t)
  const id = 'left/repo'
  const binding = path(
    'remote/.orgkit-component-' + digest(['team', message.instance, name, name, id]) + '.json',
  )
  const wire = ({ workerPin, connections }) => {
    const connection = connections[id].pin
    return {
      ...message,
      connection,
      workerPin: digest(['orgkit/worker-connection-v1', workerPin, connection]),
    }
  }
  const bound = wire(remote)
  const call = (header, op, params = {}) => ({
    ...header,
    request: { apiVersion: 'orgkit/provider-v1', package: name, version: '1.0.0', id, op, ...params },
  })
  const apply = (header, overrides) =>
    call(header, 'apply', { inputs: { project: 'demo' }, dependencies: {}, ...overrides })
  for (const change of [
    { connection: undefined },
    { connection: remote.connections['right/repo'].pin },
    { workerPin: undefined },
    { workerPin: remote.workerPin },
    { workerPin: digest('stale') },
  ])
    await assert.rejects(
      send(apply({ ...bound, ...change })),
      /Worker (connection|execution pin) mismatch/,
    )
  await assert.rejects(send(apply(bound, { id: 'other/repo' })), /Connection denied/)
  await assert.rejects(send(apply(bound, { id: 'right/repo' })), /Worker connection mismatch/)
  await assert.rejects(send(apply(bound), other), /Worker connection mismatch/)
  await assert.rejects(send(apply({ ...bound, workerClient: 'other' })), /403/)
  await assert.rejects(read(binding), { code: 'ENOENT' })
  assert.equal((await send(apply(bound))).outputs.head.commit, left)
  const original = await read(binding)
  assert.deepEqual(original, {
    version: '1.0.0',
    packageDigest: message.packageDigest,
    connection: bound.connection,
  })
  const checkDenied = async (header) => {
    for (const op of ['status', 'invoke', 'check-destroy', 'destroy'])
      await assert.rejects(
        send(call(header, op, op === 'invoke' ? current : {})),
        /Worker connection binding mismatch/,
      )
  }
  // A freshly issued pin can authorize a different instance, never retarget this one.
  const changed = structuredClone(local)
  changed.connections[id] = { package: name, paths: { REPOSITORY: 'checkout-b' } }
  await save(changed)
  const replacement = wire(pins())
  assert.notEqual(replacement.connection, bound.connection)
  assert.equal(
    replacement.connection,
    digest(['orgkit/connection-v1', name, name, id, [], [], [['REPOSITORY', path('checkout-b')]]]),
  )
  await assert.rejects(send(apply(bound)), /Worker connection mismatch/)
  await assert.rejects(send(apply(replacement)), /Worker connection binding mismatch/)
  await checkDenied(replacement)
  assert.deepEqual(await read(binding), original)
  assert.equal(
    (await send(apply({ ...replacement, instance: randomUUID() }))).outputs.head.commit,
    right,
  )
  // Legacy calls continue to work on their own instance. Neither mapping may adopt the other.
  const legacy = { ...local, secretFiles: local.connections[id].secretFiles }
  delete legacy.connections
  await save(legacy)
  await assert.rejects(send(apply(message)), /Worker connection binding mismatch/)
  const instance = randomUUID()
  const old = { ...message, instance }
  assert.equal((await send(apply(old))).outputs.head.commit, left)
  assert.equal((await send(call(old, 'status'))).healthy, true)
  // This project passes input validation but the adapter itself rejects the space.
  const invalid = { inputs: { project: 'invalid project' } }
  await assert.rejects(send(apply(old, invalid)), /Check repository, delivery history/)
  await save(local)
  await assert.rejects(send(apply({ ...bound, instance })), /Worker connection binding mismatch/)
  assert.equal((await send(call(bound, 'invoke', current))).output.commit, left)
  await assert.rejects(send(apply(bound, invalid)), { message: 'Service HTTP 400: Provider failed' })
  await rename(binding, binding + '.missing')
  await checkDenied(bound)
  await assert.rejects(read(binding), { code: 'ENOENT' })
})
