import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { keygen, publish } from '../core/registry.js'
import { bundle, install } from '../core/ecosystem.js'
import { read, write } from '../core/io.js'
import { exercise } from '../core/behavior.js'
import { examples } from '../core/setup.js'

// The independent Python client reads the expected value from each real service.
// Run generated code only against an ephemeral loopback endpoint.
export async function qualify(service, port, reported, folder) {
  assert.ok(['gitea', 'nextcloud'].includes(service))
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535)
  assert.ok(typeof reported === 'string' && reported.length)
  const base = resolve(folder, 'openapi')
  await mkdir(base, { mode: 0o700 })
  const file = (name) => resolve(base, name)
  const src = (name) => resolve(examples, 'openapi', name + '.json')
  const sources = {}
  for (const name of ['inventory', 'readers']) {
    await keygen(file(name))
    sources[name] = { location: 'registry/' + name, publicKey: name + '.pub' }
  }
  await publish(await read(src('version')), file('registry/inventory'), file('inventory.key'))
  await write(file('policy.json'), { sources: { inventory: sources.inventory }, providers: {} })
  const cli = fileURLToPath(new URL('../bin/orgkit.js', import.meta.url))
  const result = await promisify(execFile)(
    process.execPath,
    [cli, 'openapi', src(service), src(service + '-mapping'), 'package', '--policy', 'policy.json'],
    { cwd: base, windowsHide: true },
  )
  const descriptor = JSON.parse(result.stdout)
  const path = service === 'gitea' ? '/api/v1/version' : '/status.php'
  assert.equal(descriptor.path, path)
  assert.deepEqual(descriptor.credentials, [])
  const store = file('registry/readers')
  await publish(await read(file('package/component.json')), store, file('readers.key'))
  await publish(await read(file('package/blueprint.json')), store, file('readers.key'))
  await write(file('provenance.json'), {
    entry: 'entry.mjs',
    source: 'https://github.com/JanWein/OrgKit',
    revision: process.env.GITHUB_SHA || 'local-trial',
    builder: 'controlled integration test',
    license: 'MIT',
  })
  await bundle(
    'readers/' + service + '-code',
    '1.0.0',
    file('package/build'),
    store,
    file('readers.key'),
    undefined,
    file('provenance.json'),
  )
  await write(file('policy.json'), { sources, providers: {} })
  const args = [file('policy.json'), descriptor.component + '@1.0.0', descriptor.adapter, file('stage')]
  const summary = await install(...args)
  assert.deepEqual(
    summary.files.map(([name]) => name),
    ['entry.mjs', 'operation.json'],
  )
  const { output } = await install(...args, summary.review)
  const policy = await read(output)
  policy.providers[descriptor.component].destination = 'http://127.0.0.1:' + port + path
  await write(file('operator.json'), policy)
  const root = await read(file('package/blueprint.json'))
  const proof = await exercise({
    policy: file('operator.json'),
    root,
    port: 'data',
    directory: file('trial'),
    fixtures: { reported },
  })
  assert.equal(proof.predicate.contract, 'inventory/version@1.0.0')
  assert.equal(proof.predicate.cases[0].id, 'reported-version')
  return {
    service,
    reported,
    contract: proof.predicate.contract,
    suite: proof.predicate.suite,
    verified: true,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [service, port, reported, folder] = process.argv.slice(2)
  console.log(JSON.stringify(await qualify(service, Number(port), reported, folder)))
}
