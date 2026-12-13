// Assemble only the bundled examples. All keys, projects and registrations live in the session.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { registry } from '../../core/distribution.js'
import { install, profile, trust } from '../../core/ecosystem.js'
import { hub } from '../../core/hub.js'
import { read, write } from '../../core/io.js'
import { executionPin } from '../../core/registry.js'
import { worker } from '../../core/worker.js'
import { projects } from '../projects/setup.mjs'

const asset = (path) => new URL(path, import.meta.url)
const services = { gitea: '/api/v1/version', nextcloud: '/status.php' }

function versions(req, res) {
  if (req.method !== 'GET' || req.headers.authorization) return res.writeHead(403).end()
  res.setHeader('content-type', 'application/json')
  if (req.url === services.gitea) return res.end('{"version":"example-git"}')
  if (req.url === services.nextcloud) return res.end('{"versionstring":"example-cloud"}')
  res.writeHead(404).end()
}

async function catalog(session, file, endpoint) {
  const operator = await read(file('policy.json'))
  const policyFile = file('publisher/policy.json')
  const indexes = {}
  const expires = new Date(Date.now() + 86400000).toISOString()
  for (const [namespace, { location }] of Object.entries(operator.sources)) {
    const details = file(namespace + '-details.json')
    await write(details, {
      namespace,
      location,
      expires,
      owner: 'OrgKit demo · ' + namespace,
      license: 'MIT',
      source: 'https://github.com/JanWein/OrgKit',
    })
    const listing = file(namespace + '-listing.json')
    await write(
      listing,
      await profile(policyFile, details, file('publisher/keys/' + namespace + '.key'), true),
    )
    indexes[namespace] = { file: listing }
  }

  // Rebuild the three sample mirrors with fresh, disposable keys. The advertised
  // address is metadata only. Discovery and execution use local files.
  const mirrors = file('mirrors')
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [fileURLToPath(asset('../public-catalog/build.mjs')), mirrors, 'https://demo.invalid', expires],
    {
      windowsHide: true,
      cwd: session,
      env: { SystemRoot: process.env.SystemRoot, TMPDIR: session, TEMP: session, TMP: session },
    },
  )
  const { fingerprints } = JSON.parse(stdout)
  let policy = policyFile
  for (const ns of ['inventory', 'operations', 'readers']) {
    const listing = resolve(mirrors, ns, 'listing.json')
    const next = file('publisher/policy-' + ns + '.json')
    await trust(listing, fingerprints[ns], next, policy, undefined, false, true)
    const source = (await read(next)).sources[ns]
    operator.sources[ns] = { ...source, publicKey: 'publisher/' + source.publicKey }
    indexes[ns] = { file: listing }
    policy = next
  }

  const sdk = await readFile(asset('../../sdk/openapi.mjs'))
  for (const [service, path] of Object.entries(services)) {
    const name = 'readers/' + service
    const stage = file('stage-' + service)
    const args = [policy, name + '@1.0.0', name + '-code@1.0.0', stage]
    const preview = await install(...args)
    assert.deepEqual(
      preview.files.map(([file]) => file),
      ['entry.mjs', 'operation.json'],
    )
    assert.deepEqual(await readFile(resolve(stage, 'code/entry.mjs')), sdk)
    const operation = await read(resolve(stage, 'code/operation.json'))
    assert.equal(operation.path, path)
    assert.equal(operation.bearer, false)
    const { output, grant } = await install(...args, preview.review)
    policy = output
    const local = await read(policy)
    const destination = endpoint + path
    local.providers[name].destination = destination
    const { endpoint: executor, tokenEnv } = operator.providers['forge/git']
    const { packages, releases, sha256, actions, flows, origin } = grant
    operator.providers[name] = {
      runner: 'remote',
      endpoint: executor,
      tokenEnv,
      packages,
      releases,
      sha256,
      actions,
      flows,
      origin,
      destination,
      workerPin: executionPin(local.providers[name]),
    }
    await write(policy, local)
  }
  await write(policyFile, await read(policy))
  await write(file('policy.json'), operator)
  await write(file('indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes })
}

export async function launch(session, port, servers) {
  const stack = await projects(resolve(session, 'hub'), undefined, port)
  const file = (path) => resolve(stack.base, path)
  const fixture = createServer(versions)
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  servers.push(fixture)
  await catalog(session, file, 'http://127.0.0.1:' + fixture.address().port)

  const config = await read(file('hub.json'))
  config.projects.it = { ...config.projects.enterprise, root: 'it.json' }
  for (const project of Object.values(config.projects)) project.indexes = 'indexes.json'
  for (const account of Object.values(config.identities)) {
    const scope = structuredClone(account.projects.enterprise)
    if (scope.actions) scope.actions = scope.actions.filter((a) => !a.startsWith('office.'))
    account.projects.it = scope
  }
  await write(file('it.json'), await read(asset('engineering.json')))
  await write(file('hub.json'), config)
  for (const name of stack.variables) process.env[name] = randomBytes(32).toString('base64url')
  for (const [start, name] of [
    [registry, 'registry'],
    [worker, 'worker'],
    [hub, 'hub'],
  ]) {
    const server = await start(file(name + '.json'))
    servers.push(server)
    assert.equal(server.address().address, '127.0.0.1')
  }
  return 'http://127.0.0.1:' + port
}
