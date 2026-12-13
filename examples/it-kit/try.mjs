import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Point only at a trusted, unpacked OrgKit source release with dependencies installed.
// No provider URLs, tokens or user projects are accepted as input.
const source = (name) => resolve(process.argv[2] || '.', name)
const load = (name) => import(pathToFileURL(source(name)).href)
const { projects } = await load('examples/projects/setup.mjs')
const { launchOffice } = await load('tests/office-stack.js')
const { generate } = await load('core/openapi.js')
const { keygen, publish, executionPin } = await load('core/registry.js')
const { bundle, install } = await load('core/ecosystem.js')
const { read, write } = await load('core/io.js')
const kit = (name) => read(new URL(name + '.json', import.meta.url))
const spec = (name) => source('examples/openapi/' + name + '.json')
const services = { gitea: '/api/v1/version', nextcloud: '/status.php' }
const versions = { gitea: 'demo-git-1', nextcloud: 'demo-cloud-1' }
let cloudOffline = false
const endpoint = createServer((req, res) => {
  if (req.method !== 'GET' || req.headers.authorization) return res.writeHead(403).end()
  if (cloudOffline && req.url === services.nextcloud) return res.writeHead(503).end()
  res.setHeader('content-type', 'application/json')
  if (req.url === services.gitea) return res.end(JSON.stringify({ version: versions.gitea }))
  if (req.url === services.nextcloud)
    return res.end(JSON.stringify({ versionstring: versions.nextcloud }))
  res.writeHead(404).end()
})

async function setup(dir) {
  const stack = await projects(dir)
  const file = (name) => resolve(dir, name)
  const store = (ns) => file('publisher/registries/' + ns)
  const key = (ns) => file('publisher/keys/' + ns + '.key')
  const policyFile = file('publisher/policy.json')
  const policy = await read(policyFile)
  const operator = await read(file('policy.json'))
  const registry = await read(file('registry.json'))
  const hub = await read(file('hub.json'))
  // Retain only the project namespace and its three grants from the larger demo.
  for (const p of [operator, policy]) {
    p.sources = { forge: p.sources.forge }
    p.providers = Object.fromEntries(
      Object.entries(p.providers).filter(([id]) => id.startsWith('forge/')),
    )
    assert.equal(Object.keys(p.providers).length, 3)
  }
  registry.namespaces = { forge: registry.namespaces.forge }
  async function expose(ns) {
    const publicKey = 'keys/' + ns + '.pub'
    policy.sources[ns] = { location: 'registries/' + ns, publicKey }
    operator.sources[ns] = { ...operator.sources.forge, publicKey: 'publisher/' + publicKey }
    // The test launcher assigns a dynamic registry port before starting the Hub.
    registry.namespaces[ns] = { publicKey: 'publisher/' + publicKey, readTokenEnv: 'ORGKIT_READER' }
    await write(policyFile, policy)
  }
  for (const name of ['inventory', 'readers', 'operations']) await keygen(file('publisher/keys/' + name))
  await publish(await read(spec('version')), store('inventory'), key('inventory'))
  await expose('inventory')
  const provenance = file('build.json')
  await write(provenance, {
    entry: 'entry.mjs',
    source: 'https://github.com/JanWein/OrgKit',
    revision: 'local-example',
    builder: 'isolated IT exercise',
    license: 'MIT',
  })
  for (const [service, path] of Object.entries(services)) {
    const dir = file('generated-' + service)
    const result = await generate(spec(service), await read(spec(service + '-mapping')), dir, policyFile)
    assert.equal(result.contract, 'inventory/version@1.0.0')
    assert.deepEqual(result.credentials, [])
    assert.equal(result.path, path)
    await publish(await read(resolve(dir, 'component.json')), store('readers'), key('readers'))
    await bundle(
      'readers/' + service + '-code',
      '1.0.0',
      resolve(dir, 'build'),
      store('readers'),
      key('readers'),
      undefined,
      provenance,
    )
  }
  await expose('readers')
  for (const [service, path] of Object.entries(services)) {
    const name = 'readers/' + service
    const args = [policyFile, name + '@1.0.0', name + '-code@1.0.0', file('stage-' + service)]
    const trial = await install(...args)
    assert.deepEqual(
      trial.files.map(([f]) => f),
      ['entry.mjs', 'operation.json'],
    )
    assert.deepEqual(trial.secrets, [])
    const { grant } = await install(...args, trial.review)
    const destination = 'http://127.0.0.1:' + endpoint.address().port + path
    policy.providers[name] = { ...grant, destination }
    const { endpoint: worker, tokenEnv } = Object.values(operator.providers)[0]
    const { packages, releases, sha256, actions, flows } = grant
    operator.providers[name] = {
      runner: 'remote',
      endpoint: worker,
      tokenEnv,
      destination,
      packages,
      releases,
      sha256,
      actions,
      flows,
      workerPin: executionPin(policy.providers[name]),
    }
    await write(policyFile, policy)
  }
  await publish(await kit('tools'), store('operations'), key('operations'))
  await expose('operations')
  hub.projects = { enterprise: hub.projects.enterprise }
  for (const account of Object.values(hub.identities)) {
    const { enterprise } = account.projects
    if (enterprise.actions)
      enterprise.actions = enterprise.actions.filter((a) => !a.startsWith('office.'))
    account.projects = { enterprise }
  }
  await write(file('enterprise.json'), await kit('engineering'))
  await write(file('hub.json'), hub)
  await write(file('registry.json'), registry)
  await write(file('policy.json'), operator)
  return stack
}

async function run({ api, apply }) {
  const owner = api('operator', 'enterprise')
  const planner = api('planner', 'enterprise')
  const agent = api('agent', 'enterprise')
  const { root, sources, canSelectOutputs } = await owner('workspace')
  assert.equal(sources.length, 4)
  // The optional planning field is supported on the development branch after 1.2.0.
  if (canSelectOutputs) {
    const request = await kit('requirements')
    const result = await planner('recommend', request)
    assert.equal(result.valid, 1)
    assert.deepEqual(result.solutions[0].root.exports, { gitea: 'n1.gitea', nextcloud: 'n1.nextcloud' })
    assert.equal(result.solutions[0].resources.length, 2)
    assert.deepEqual(await owner('proposals'), [])
  }
  const { manifest } = await planner('prepare', { root })
  const model = await owner('model', { root: manifest })
  assert.equal(model.systems.length, 5)
  assert.equal(model.workflows.filter((w) => w.approval).length, 2)
  const result = await apply('enterprise', manifest)
  const { commit } = result.outputs.head
  assert.match(commit, /^[0-9a-f]{40,64}$/)
  for (const [name, version] of Object.entries(versions))
    assert.deepEqual(result.outputs[name], { version })
  const recent = async (port) =>
    (await agent('invoke', { id: 'engineering', port, action: 'recent', input: {} })).output
  for (const [name, port] of [
    ['review', 'queue'],
    ['notify', 'channel'],
  ]) {
    const waiting = (await owner('deliveries')).filter((j) => j.status === 'waiting')
    assert.equal(waiting.length, 1)
    const [job] = waiting
    assert.equal(job.name, 'engineering/' + name)
    assert.equal(job.input.commit, commit)
    assert.deepEqual(await recent(port), [])
    const approval = { id: job.id, decision: 'approve' }
    await assert.rejects(agent('decide', approval), /403/)
    assert.deepEqual(await owner('dispatch', {}), [])
    await owner('decide', approval)
    assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
    await owner('reconcile', {})
  }
  // Distinguish a failed source from a failed deployment. The existing grant
  // remains in place and the two earlier approvals cannot be replayed.
  cloudOffline = true
  const failed = (await owner('status')).filter((s) => !s.healthy).map((s) => s.id)
  assert.deepEqual(failed, ['inventory/cloud'])
  const before = versions.nextcloud
  versions.nextcloud = 'demo-cloud-2'
  cloudOffline = false
  const recovered = await apply('enterprise', manifest)
  assert.deepEqual(recovered.outputs.nextcloud, { version: versions.nextcloud })
  assert.deepEqual(recovered.outputs.gitea, result.outputs.gitea)
  assert.deepEqual(recovered.outputs.head, result.outputs.head)
  assert.deepEqual(await owner('dispatch', {}), [])
  assert.equal((await owner('deliveries')).length, 2)
  assert.deepEqual(await recent('queue'), [{ ...result.outputs.head, number: 1 }])
  const messages = await recent('channel')
  assert.equal(messages.length, 1)
  assert.equal(messages[0].text, 'project-demo · Review ticket #1 opened for commit ' + commit + '.')
  assert.equal((await owner('status')).filter((s) => s.healthy).length, 5)
  const removed = (await apply('enterprise')).removed.length
  assert.equal(removed, 5)
  return {
    local: true,
    sourceSelectionTested: Boolean(canSelectOutputs),
    simulatedServiceVersions: versions,
    recovery: { failed, before, after: recovered.outputs.nextcloud.version },
    systems: model.systems.length,
    sources: sources.length,
    approvals: 2,
    tickets: 1,
    teamLog: messages[0].text,
    removed,
  }
}

const dir = await mkdtemp(resolve(tmpdir(), 'orgkit-it-'))
try {
  endpoint.listen(0, '127.0.0.1')
  await once(endpoint, 'listening')
  const stack = await launchOffice(resolve(dir, 'lab'), undefined, setup)
  try {
    console.log(JSON.stringify(await run(stack), null, 2))
  } finally {
    await stack.close()
  }
} finally {
  await new Promise((done) => endpoint.close(done))
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
