import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises'
import { scratch } from './support.js'
import { read, write } from '../core/io.js'
import { scaffold } from '../core/setup.js'
import { openCatalog, publish } from '../core/registry.js'
import { registry } from '../core/distribution.js'
import { profile, discover, bundle, install, trust } from '../core/ecosystem.js'
import { runtime } from '../core/runtime.js'
import { compose } from '../core/compose.js'

test('two publishers, one contract, mirrored discovery, staged bundles and independent third-party operator', async (t) => {
  const base = await scratch(t)
  const profiles = []
  const servers = []
  let policy
  const ref = 'first/notice-value@1.0.0'
  try {
    for (const ns of ['first', 'second']) {
      const { folder, policy: local } = await scaffold(ns + '/notice', resolve(base, ns))
      const key = resolve(folder, 'keys/' + ns + '.key')
      const store = resolve(folder, 'registries', ns)
      const component = await read(resolve(folder, 'component.json'))
      component.version = '1.1.0'
      component.provides.value = ref
      await publish(component, store, key)
      const code = resolve(folder, 'build')
      await mkdir(code)
      await writeFile(resolve(code, 'helper.mjs'), 'export const prefix="test"')
      await writeFile(
        resolve(code, 'entry.mjs'),
        "import './helper.mjs'\n" + (await readFile(resolve(folder, 'adapter.mjs'), 'utf8')),
      )
      const build = resolve(folder, 'provenance.json')
      await write(build, {
        entry: 'entry.mjs',
        source: 'https://example.org/' + ns,
        revision: 'abc123',
        builder: 'fixture',
        license: 'MIT',
      })
      await bundle(ns + '/adapter', '1.0.0', code, store, key, undefined, build)
      const config = resolve(folder, 'registry.json')
      await write(config, {
        apiVersion: 'orgkit/registry-v1',
        storage: 'registries',
        namespaces: { [ns]: { public: true, publicKey: 'keys/' + ns + '.pub' } },
      })
      const server = await registry(config)
      servers.push(server)
      const description = resolve(folder, 'details.json')
      await write(description, {
        owner: ns,
        namespace: ns,
        source: 'https://example.org/' + ns,
        license: 'MIT',
        location: 'http://127.0.0.1:' + server.address().port + '/' + ns,
        expires: '2099-01-01T00:00:00Z',
      })
      const identity = await profile(local, description, key)
      const file = resolve(base, ns + '.json')
      await write(file, identity)
      profiles.push(identity)
      const fingerprint = (await discover(file)).matches[0].publisher.fingerprint
      const next = resolve(base, ns + '-policy.json')
      await assert.rejects(trust(file, 'unknown', next, policy), /fingerprint/)
      await trust(file, fingerprint, next, policy)
      policy = next
    }
    const mirror = resolve(base, 'index.json')
    await write(mirror, [...profiles, { ...profiles[1], signature: 'invalid' }])
    const { matches, errors } = await discover(mirror, ref)
    assert.equal(new Set(matches.map((item) => item.publisher.owner)).size, 2)
    assert.equal(errors.length, 1)
    for (const ns of ['first', 'second']) {
      const dir = resolve(base, ns + '-stage')
      const fields = [policy, ns + '/notice@1.1.0', ns + '/adapter@1.0.0', dir]
      const summary = await install(...fields)
      assert.equal(summary.files.length, 2)
      assert.equal(summary.provenance.license, 'MIT')
      await assert.rejects(install(...fields, 'missing'), /changed/)
      policy = (await install(...fields, summary.review)).output
      const c = await openCatalog(policy)
      const root = {
        apiVersion: 'orgkit/v1',
        name: 'user/organization',
        version: '1.0.0',
        title: 'Trial',
        kind: 'Blueprint',
        nodes: { app: { use: fields[1] } },
        provides: { notice: ref },
        exports: { notice: 'app.value' },
      }
      const result = await runtime(c, resolve(base, 'state-' + ns)).apply(await compose(c, root))
      assert.equal(result.outputs.notice, 'Hello from ' + ns)
      const grant = c.policy.providers[summary.provider]
      grant.releases = []
      await assert.rejects(compose(c, root), /Component release denied/)
      grant.releases = [summary.componentDigest]
      c.policy.sources[ns].revoked = [summary.release]
      await assert.rejects(compose(c, root), /Revoked adapter/)
      delete c.policy.sources[ns].revoked
      await appendFile(resolve(dir, 'code/helper.mjs'), ' ')
      await assert.rejects(compose(c, root), /inventory changed/)
    }
  } finally {
    for (const server of servers) server.close()
  }
})
