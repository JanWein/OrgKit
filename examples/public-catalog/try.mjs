import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { install, mirror, trust } from '../../core/ecosystem.js'
import { search } from '../../core/market.js'
import { generate } from '../../core/openapi.js'
import { openCatalog } from '../../core/registry.js'
import { read, write } from '../../core/io.js'
import { recommend } from '../../core/recommend.js'
import { compose } from '../../core/compose.js'
import { runtime } from '../../core/runtime.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const spec = (name) => resolve(here, '../openapi', name + '.json')
const names = ['inventory', 'readers', 'operations']
const endpoints = { gitea: '/api/v1/version', nextcloud: '/status.php' }

// Only contact the three locations in the trusted checkout on an explicit
// online run. Never give these sources an operator token or a deployment.
async function receive(folder, anchors, base, online) {
  const local = resolve(base, 'local-indexes.json')
  const indexes = resolve(folder, 'indexes.json')
  const config = await read(indexes)
  assert.deepEqual(Object.keys(config.indexes).sort(), [...names].sort())
  for (const name of names) {
    assert.deepEqual(Object.keys(config.indexes[name]), ['url'])
    const url = new URL(config.indexes[name].url)
    assert.equal(url.protocol, 'https:')
    assert.ok(url.pathname.endsWith('/' + name + '/listing.json'))
  }
  await write(local, {
    apiVersion: 'orgkit/indexes-v1',
    indexes: Object.fromEntries(names.map((ns) => [ns, { file: resolve(folder, ns, 'listing.json') }])),
  })
  const results = await search(online ? indexes : local)
  assert.deepEqual(results.errors, [])
  assert.equal(results.total, 6)
  assert.equal(results.matches.length, 6)
  const remote = resolve(base, 'download')
  await mkdir(remote)
  let policy
  for (const namespace of names) {
    const matches = results.matches.filter((m) => m.publisher.namespace === namespace)
    assert.equal(matches.length, namespace === 'readers' ? 4 : 1)
    const { listing, publisher } = matches[0]
    assert.ok(matches.every((m) => !m.conflictingKeys && !m.conflictingDigests && m.listing === listing))
    assert.equal(publisher.location + '/listing.json', config.indexes[namespace].url)
    assert.equal(publisher.fingerprint, anchors.fingerprints[namespace])
    const next = resolve(base, namespace + '.json')
    let envelope = resolve(folder, namespace, 'listing.json')
    if (online) {
      // The publisher key, listing digest and index addresses are anchored
      // in the reviewed checkout. Copies from the web do not bootstrap trust.
      const saved = resolve(remote, namespace + '.listing.json')
      await search(indexes, namespace, 0, { listing, file: saved })
      assert.deepEqual(await read(saved), await read(envelope))
      const limited = resolve(remote, namespace + '.json')
      await trust(saved, publisher.fingerprint, limited, undefined, undefined, true)
      const target = resolve(remote, namespace)
      const preview = await mirror(limited, saved, target)
      assert.equal(preview.releases.length, matches.length)
      await mirror(limited, saved, target, preview.review)
      envelope = resolve(target, 'listing.json')
    }
    await trust(envelope, publisher.fingerprint, next, policy, undefined, true, true)
    policy = next
  }
  const catalog = await openCatalog(policy)
  assert.deepEqual(catalog.policy.providers, {})
  assert.equal(catalog.packages.size, 6)
  assert.deepEqual(catalog.packages.get('inventory/version@1.0.0').manifest, await read(spec('version')))
  assert.deepEqual(
    catalog.packages.get('operations/tools@1.0.0').manifest,
    await read(resolve(here, '../it-kit/tools.json')),
  )
  return { policy, catalog }
}

// Only the exact public fixture code may run. Rebuild the operation and
// compare every staged byte to the reviewed local sources before approving.
async function approve(base, port, { policy, catalog }) {
  for (const [service, path] of Object.entries(endpoints)) {
    const generated = resolve(base, 'rebuilt-' + service)
    const mapping = await read(spec(service + '-mapping'))
    const descriptor = await generate(spec(service), mapping, generated, policy)
    assert.equal(descriptor.path, path)
    assert.deepEqual(descriptor.credentials, [])
    const component = descriptor.component + '@1.0.0'
    assert.deepEqual(
      catalog.packages.get(component).manifest,
      await read(resolve(generated, 'component.json')),
    )
    const stage = resolve(base, 'stage-' + service)
    const args = [policy, component, descriptor.adapter, stage]
    const preview = await install(...args)
    assert.equal(preview.runner, 'node')
    assert.deepEqual(
      preview.files.map(([name]) => name),
      ['entry.mjs', 'operation.json'],
    )
    for (const [name] of preview.files)
      assert.deepEqual(
        await readFile(resolve(stage, 'code', name)),
        await readFile(resolve(generated, 'build', name)),
      )
    const { output } = await install(...args, preview.review)
    const approved = await read(output)
    const grant = approved.providers[descriptor.component]
    assert.equal(grant.file, resolve(stage, 'code/entry.mjs'))
    grant.destination = 'http://127.0.0.1:' + port + path
    policy = resolve(base, 'local-' + service + '.json')
    await write(policy, approved)
  }
  return openCatalog(policy)
}

export async function tryCatalog(folder, anchors, online = false) {
  const base = await mkdtemp(resolve(tmpdir(), 'orgkit-catalog-'))
  const service = createServer((req, res) => {
    if (req.method !== 'GET' || req.headers.authorization) return res.writeHead(403).end()
    res.setHeader('content-type', 'application/json')
    if (req.url === endpoints.gitea) return res.end('{"version":"sample-git"}')
    if (req.url === endpoints.nextcloud) return res.end('{"versionstring":"sample-cloud"}')
    res.writeHead(404).end()
  })
  try {
    const sources = await receive(folder, anchors, base, online)
    const request = await read(resolve(here, '../it-kit/requirements.json'))
    request.allowedExecution = ['native']
    assert.equal((await recommend(sources.catalog, request)).valid, 0)
    service.listen(0, '127.0.0.1')
    await once(service, 'listening')
    const catalog = await approve(base, service.address().port, sources)
    const report = await recommend(catalog, request)
    assert.equal(report.valid, 1)
    const { root, lock } = report.solutions[0]
    const plan = await compose(catalog, root, {}, lock)
    assert.equal(plan.steps.length, 2)
    const engine = runtime(catalog, resolve(base, 'deployment'))
    const { outputs } = await engine.apply(plan)
    assert.deepEqual(outputs, {
      gitea: { version: 'sample-git' },
      nextcloud: { version: 'sample-cloud' },
    })
    assert.equal((await engine.status()).filter((s) => s.healthy).length, 2)
    assert.equal((await engine.destroy()).length, 2)
    return {
      source: online ? 'HTTPS' : 'local',
      publishers: names,
      underOneOperator: true,
      releases: catalog.packages.size,
      rebuiltAdapters: 2,
      fixtureOutputs: outputs,
      removed: 2,
    }
  } finally {
    if (service.listening) await new Promise((done) => service.close(done))
    await rm(base, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(
    process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--online'),
    'Usage: node examples/public-catalog/try.mjs [--online]',
  )
  const result = await tryCatalog(
    resolve(here, 'sample'),
    await read(resolve(here, 'fingerprints.json')),
    process.argv[2] === '--online',
  )
  console.log(JSON.stringify(result, null, 2))
}
