import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { compose } from '../core/compose.js'
import { connectionPins } from '../core/connections.js'
import { listen, request } from '../core/http.js'
import { digest, read, sha, write } from '../core/io.js'
import { executionPin, keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { validatePolicy } from '../core/schema.js'
import { worker } from '../core/worker.js'
import { scratch } from './support.js'

const name = 'forge/gitea'
const contract = 'forge/revision@1.0.0'
const randomKey = () => randomBytes(32).toString('hex')
const scoped = ({ pin, destination }) => digest(['orgkit/connection-destination-v1', pin, destination])

test('one signed Gitea adapter serves two worker destinations without mixing credentials', async (t) => {
  const servers = []
  const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
  process.env[tokenEnv] = randomKey()
  t.after(async () => {
    for (const server of servers.reverse()) await new Promise((done) => server.close(done))
    delete process.env[tokenEnv]
  })
  const base = await scratch(t)
  const path = (file) => resolve(base, file)
  function url(server) {
    servers.push(server)
    return 'http://127.0.0.1:' + server.address().port
  }

  const keys = { alpha: randomKey(), beta: randomKey() }
  const calls = []
  const connections = {}
  const expected = {}
  for (const id of Object.keys(keys)) {
    const route = '/api/v1/repos/acme/' + id + '/'
    const server = await listen({}, (req, res, send) => {
      const valid =
        req.method === 'GET' &&
        req.url === route + 'commits?limit=1&page=1' &&
        req.headers.authorization === 'token ' + keys[id]
      // Keep only the routing result in assertion failure output.
      calls.push(valid ? id : 'denied')
      if (!valid) return send(403, { error: 'Denied' })
      send(200, [{ sha: sha(id) }])
    })
    const destination = url(server) + route
    const file = path(id + '.credential')
    await writeFile(file, keys[id], { mode: 0o600 })
    connections[id] = { package: name, destination, secretFiles: { TOKEN: file } }
    const pin = digest(['orgkit/connection-v1', name, name, id, [], [['TOKEN', file]], []])
    expected[id] = { package: name, pin, destination }
  }
  function publicOnly(...values) {
    const text = JSON.stringify(values)
    for (const secret of [...Object.values(keys), process.env[tokenEnv], '.credential', 'secretFiles'])
      assert(!text.includes(secret), 'Worker credential or reference exposed')
  }

  const { publicKey, privateKey } = await keygen(path('forge'))
  const location = path('registry')
  const release = async (id) =>
    publish(await read('examples/projects/catalog/' + id + '.json'), location, privateKey)
  const revision = await release('revision')
  const component = await release('gitea')
  const file = resolve('examples/projects/provider.mjs')
  const shared = { sha256: sha(await readFile(file)), packages: [name], releases: [component.sha256] }
  const local = { ...shared, runner: 'node', file, connections }
  const policy = (grant) => ({
    sources: { forge: { publicKey, location } },
    providers: { [name]: grant },
  })
  const published = connectionPins(base, policy(local))
  publicOnly(published)
  const workerPin = executionPin(local)
  assert.deepEqual(published, { providers: { [name]: { workerPin, connections: expected } } })
  const team = { policy: path('local.json'), tokenEnv }
  await write(team.policy, policy(local))
  await write(path('worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    storage: 'remote',
    clients: { team },
  })
  const endpoint = url(await worker(path('worker.json'))) + '/v1/execute'
  const remote = { ...shared, runner: 'remote', endpoint, tokenEnv, ...published.providers[name] }
  for (const grant of [local, remote]) {
    validatePolicy(policy(grant))
    assert.throws(() => validatePolicy(policy({ ...grant, destination: expected.alpha.destination })))
  }
  await write(path('remote.json'), policy(remote))
  const repo = { use: name + '@1.0.0' }
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/projects',
    title: 'Two forges',
    version: '1.0.0',
    nodes: { alpha: repo, beta: repo },
    provides: { alpha: contract, beta: contract },
    exports: { alpha: 'alpha.head', beta: 'beta.head' },
  }
  const plan = await compose(await openCatalog(path('remote.json')), root)
  const alpha = scoped(expected.alpha)
  const beta = scoped(expected.beta)
  assert.equal(plan.lock.providers[name], executionPin(remote))
  assert.deepEqual(plan.lock.connections, { alpha, beta })
  const catalog = await openCatalog(path('remote.json'), plan.lock)
  const engine = runtime(catalog, path('deploy'))
  const result = await engine.apply(await compose(catalog, root, {}, plan.lock))
  const state = await read(path('deploy/state.json'))
  publicOnly(plan, result, state)
  assert.equal(result.outputs.alpha.commit, sha('alpha'))
  assert.equal(result.outputs.beta.commit, sha('beta'))
  assert.deepEqual(calls.splice(0).sort(), ['alpha', 'beta'])

  // Use the actual instance to check that a valid new URL and digest cannot rebind it.
  const { instance } = state.resources.find((r) => r.id === 'alpha').remote
  const header = (connection) => ({
    connection,
    workerPin: digest(['orgkit/worker-connection-v1', workerPin, connection]),
  })
  const message = {
    instance,
    provider: name,
    sha256: shared.sha256,
    packageDigest: component.sha256,
    contracts: { [contract]: revision.sha256 },
    request: {
      apiVersion: 'orgkit/provider-v1',
      package: name,
      version: '1.0.0',
      id: 'alpha',
      op: 'apply',
      inputs: { project: 'project-demo' },
      dependencies: {},
    },
    destination: expected.alpha.destination,
    ...header(alpha),
  }
  async function denied(change, reason) {
    await assert.rejects(
      request(endpoint, process.env[tokenEnv], { ...message, ...change }),
      (error) => {
        publicOnly(error.message)
        assert.match(error.message, reason)
        return true
      },
    )
    assert.deepEqual(calls, [])
  }
  const destination = expected.beta.destination
  const mirror = catalog.policy.providers[name].connections.alpha
  mirror.destination = destination
  await assert.rejects(engine.plan(await compose(catalog, root)), /Connection changed for alpha/)
  mirror.destination = expected.alpha.destination
  assert.deepEqual(calls, [])
  const verified = await request(endpoint, process.env[tokenEnv], message)
  publicOnly(verified)
  assert.equal(verified.outputs.head.commit, sha('alpha'))
  assert.deepEqual(calls.splice(0), ['alpha'])
  await denied({ destination: undefined }, /Worker destination mismatch/)
  await denied({ destination }, /Worker destination mismatch/)
  await denied(header(beta), /Worker connection mismatch/)
  await denied(header(expected.alpha.pin), /Worker connection mismatch/)
  await denied({ workerPin: header(beta).workerPin }, /Worker execution pin mismatch/)

  // Only the URL changes. The worker must refuse the old URL and a fresh pin for the existing resource.
  const changed = structuredClone(local)
  changed.connections.alpha.destination = destination
  const updated = connectionPins(base, policy(changed)).providers[name]
  publicOnly(updated)
  assert.deepEqual(updated, {
    workerPin,
    connections: { alpha: { ...expected.alpha, destination }, beta: expected.beta },
  })
  await write(team.policy, policy(changed))
  await denied({}, /Worker destination mismatch/)
  await denied({ destination }, /Worker connection mismatch/)
  await denied(
    { destination, ...header(scoped(updated.connections.alpha)) },
    /Worker connection binding mismatch/,
  )
  const status = await engine.status()
  publicOnly(status)
  assert.equal(status.find((r) => r.id === 'alpha').healthy, false)
  assert.equal(status.find((r) => r.id === 'beta').healthy, true)
  assert.deepEqual(calls.splice(0), ['beta'])
  await assert.rejects(engine.destroy(), /Worker destination mismatch/)
  await write(team.policy, policy(local))
  assert((await engine.status()).every((r) => r.healthy))
  assert.deepEqual(calls.splice(0).sort(), ['alpha', 'beta'])
  assert.equal((await engine.destroy()).length, 2)
})
