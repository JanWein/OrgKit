import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { read, write } from '../core/io.js'
import { scaffold } from '../core/setup.js'
import { openCatalog, publish, keygen } from '../core/registry.js'
import { publishAdapter, fetchAdapter, registry } from '../core/distribution.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { scratch } from './support.js'

test('publisher pushes signed releases with no server access, private reader stages and grants verified adapter', async (t) => {
  const dir = await scratch(t)
  const { folder, blueprint } = await scaffold('delta/notice', resolve(dir, 'contributor'))
  const { privateKey } = await keygen(resolve(dir, 'other'))
  const config = resolve(dir, 'registry.json'),
    key = resolve(folder, 'keys/delta.key')
  for (const name of ['ORGKIT_WRITE', 'ORGKIT_READ', 'ORGKIT_BAD']) {
    process.env[name] = randomBytes(32).toString('hex')
    t.after(() => delete process.env[name])
  }
  await write(config, {
    apiVersion: 'orgkit/registry-v1',
    storage: 'published',
    namespaces: {
      delta: {
        publicKey: 'contributor/keys/delta.pub',
        readTokenEnv: 'ORGKIT_READ',
        writeTokenEnv: 'ORGKIT_WRITE',
      },
      other: { public: true, publicKey: 'other.pub', writeTokenEnv: 'ORGKIT_BAD' },
    },
  })
  const server = await registry(config)
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const destination = origin + '/delta'
  assert.equal((await fetch(destination + '/index.json')).status, 401)
  assert.equal((await fetch(origin + '/other/index.json')).status, 200)
  const contract = await read(resolve(folder, 'capability.json'))
  await assert.rejects(publish(contract, destination, key, 'ORGKIT_READ'), /403/)
  await assert.rejects(publish(contract, destination, privateKey, 'ORGKIT_WRITE'), /signature/)
  for (const kind of ['capability', 'component', 'blueprint'])
    await publish(await read(resolve(folder, kind + '.json')), destination, key, 'ORGKIT_WRITE')
  await assert.rejects(publish(contract, destination, key, 'ORGKIT_WRITE'), /immutable/)
  const file = resolve(folder, 'adapter.mjs')
  await publishAdapter('delta/handler', '1.0.0', file, destination, key, 'ORGKIT_WRITE')
  const policyFile = resolve(dir, 'consumer.json')
  const policy = {
    sources: {
      delta: { location: destination, tokenEnv: 'ORGKIT_READ', publicKey: 'contributor/keys/delta.pub' },
    },
    providers: {},
  }
  await write(policyFile, policy)
  const adapter = await fetchAdapter(policyFile, 'delta/handler@1.0.0', resolve(dir, 'installed.mjs'))
  assert.deepEqual(await readFile(file), await readFile(adapter.file))
  await assert.rejects(fetchAdapter(policyFile, 'delta/handler@1.0.0', adapter.file), { code: 'EEXIST' })
  const company = await read(blueprint)
  await assert.rejects(compose(await openCatalog(policyFile), company), /denied/)
  policy.providers['delta/notice'] = {
    runner: adapter.runner,
    file: adapter.file,
    sha256: adapter.sha256,
    packages: ['delta/notice'],
  }
  await write(policyFile, policy)
  const catalog = await openCatalog(policyFile)
  const result = await runtime(catalog, resolve(dir, 'state')).apply(await compose(catalog, company))
  assert.equal(result.outputs.value, 'Hello from delta')
})
