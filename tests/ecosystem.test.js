import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile, writeFile, appendFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fixture } from './support.js'
import { compose } from '../core/compose.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { read, write, sha } from '../core/io.js'
import { serve } from '../core/studio.js'
import { examples } from '../core/setup.js'

// The contributor has a new namespace, data type, language and provider.
// It depends on another publisher's interface but imports no platform code.
test('external Python publisher ships a new contract, component and enterprise via two HTTP registries', async (t) => {
  const { base, policy, state } = await fixture(t)
  const { privateKey, publicKey } = await keygen(resolve(base, 'orbit'))
  const registry = resolve(base, 'orbit-releases')
  const shared = { apiVersion: 'orgkit/v1', version: '1.0.0' }
  const metric = {
    ...shared,
    kind: 'Capability',
    name: 'orbit/metric',
    title: 'Headcount',
    schema: { type: 'integer', minimum: 0 },
  }
  const provides = { size: 'orbit/metric@1.0.0' }
  const counter = {
    ...shared,
    kind: 'Component',
    name: 'orbit/measure',
    title: 'Measure',
    provider: 'orbit/python',
    requires: { people: 'atlas/contacts@^1.0.0' },
    provides,
  }
  const company = {
    ...shared,
    kind: 'Blueprint',
    name: 'orbit/company',
    title: 'Contoso',
    provides,
    nodes: {
      sales: { use: 'north/sales-hub@1.0.0' },
      counter: { use: 'orbit/measure@^1.0.0', bindings: { people: 'sales.contacts' } },
    },
    exports: { size: 'counter.size' },
  }
  const root = {
    ...shared,
    kind: 'Blueprint',
    name: 'owner/group',
    title: 'Group',
    provides,
    nodes: { division: { use: 'orbit/company@^1.0.0' } },
    exports: { size: 'division.size' },
  }
  for (const item of [metric, counter, company]) await publish(item, registry, privateKey)
  const code = `import json,sys,pathlib,os
request=json.load(sys.stdin)
assert "ORGKIT_FIXTURE_TOKEN" not in os.environ
f=pathlib.Path("count.txt")
reply={"ok":True}
if request["op"]=="apply":
    count=len(request["dependencies"]["people"])
    f.write_text(str(count))
    reply["outputs"]={"size":count}
elif request["op"]=="status": reply["healthy"]=f.exists()
elif request["op"]=="destroy": f.unlink(missing_ok=True)
print(json.dumps(reply))
`
  await writeFile(resolve(base, 'counter.py'), code)
  const seen = new Set()
  const server = createServer(async (req, res) => {
    const [, ns, file] = req.url.split('/')
    const authorized = req.headers.authorization === 'Bearer test-only-token'
    if ((ns === 'orbit' && !authorized) || (ns === 'atlas' && req.headers.authorization)) {
      res.writeHead(401).end()
      return
    }
    seen.add(ns)
    try {
      const data = await readFile(
        resolve(ns === 'orbit' ? registry : resolve(base, 'registries/atlas'), file),
      )
      res.end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const p = await read(policy)
  p.sources.atlas.location = url + '/atlas'
  p.sources.orbit = { location: url + '/orbit', publicKey, tokenEnv: 'ORGKIT_FIXTURE_TOKEN' }
  p.providers['orbit/python'] = {
    file: 'counter.py',
    runner: 'python',
    sha256: sha(code),
    packages: ['orbit/measure'],
  }
  await write(policy, p)
  process.env.ORGKIT_FIXTURE_TOKEN = 'incorrect'
  t.after(() => {
    delete process.env.ORGKIT_FIXTURE_TOKEN
  })
  await assert.rejects(openCatalog(policy), /401/)
  process.env.ORGKIT_FIXTURE_TOKEN = 'test-only-token'
  const catalog = await openCatalog(policy)
  assert.deepEqual(seen, new Set(['atlas', 'orbit']))
  const first = await compose(catalog, root)
  const engine = runtime(catalog, state)
  assert.equal((await engine.apply(first)).outputs.size, 5)
  assert((await engine.status()).every((r) => r.healthy))
  await publish({ ...counter, version: '1.1.0' }, registry, privateKey)
  await publish(
    {
      ...company,
      version: '1.0.1',
      nodes: { ...company.nodes, sales: { ...company.nodes.sales, inputs: { region: 'Europe' } } },
    },
    registry,
    privateKey,
  )
  const next = await openCatalog(policy)
  const pinned = await compose(next, root, {}, first.lock)
  assert.deepEqual(pinned, first)
  const upgraded = await compose(next, root)
  assert.equal(upgraded.lock.selections['orbit/company@^1.0.0'].version, '1.0.1')
  assert.equal(upgraded.steps[1].version, '1.1.0')
  assert.equal((await runtime(next, state).apply(upgraded)).outputs.size, 3)
  assert.deepEqual(await engine.destroy(), ['division/counter', 'division/sales/crm'])
  const incompatible = { ...counter, version: '1.2.0', requires: { people: 'atlas/contacts@^2.0.0' } }
  await publish(incompatible, registry, privateKey)
  await assert.rejects(compose(await openCatalog(policy), root), /requires atlas\/contacts@\^2/)
})

test('immutable publication, tamper detection and publisher scope', async (t) => {
  const { catalog, base, policy } = await fixture(t)
  const path = resolve(base, 'registries/atlas'),
    index = resolve(path, 'index.json')
  const entry = catalog.packages.get('atlas/contacts@1.0.0')
  await assert.rejects(publish(entry.manifest, path, resolve(base, 'keys/atlas.key')), /immutable/)
  await assert.rejects(
    publish({ ...entry.manifest, version: '1.0.1' }, path, resolve(base, 'keys/relay.key')),
    /Untrusted signature/,
  )
  await assert.rejects(
    publish({ ...entry.manifest, name: 'relay/foreign' }, path, resolve(base, 'keys/atlas.key')),
    /Namespace violation/,
  )
  assert.equal((await openCatalog(policy)).packages.size, catalog.packages.size)
  const file = resolve(path, entry.sha256 + '.json')
  const bytes = await readFile(file)
  await appendFile(file, ' ')
  await assert.rejects(openCatalog(policy), /Digest mismatch/)
  await writeFile(file, bytes)
  const data = await read(index)
  data.packages[0].signature = 'AAAA'
  await write(index, data)
  await assert.rejects(openCatalog(policy), /Untrusted signature/)
  data.packages[0].name = 'other/contacts'
  await write(index, data)
  await assert.rejects(openCatalog(policy), /Namespace violation/)
})

test('unknown publisher keys, insecure endpoints and bad pins fail closed', async (t) => {
  const { catalog, policy, root } = await fixture(t)
  const { lock } = await compose(catalog, root)
  await assert.rejects(compose(catalog, { ...root, title: 'Changed' }, {}, lock), /differ from lock/)
  lock.selections['atlas/contacts@1.0.0'].sha256 = '0'.repeat(64)
  await assert.rejects(compose(catalog, root, {}, lock), /Lock digest mismatch/)
  const p = await read(policy)
  p.sources.atlas.publicKey = p.sources.north.publicKey
  await write(policy, p)
  await assert.rejects(openCatalog(policy), /Untrusted signature/)
  p.sources.atlas.location = 'http://registry.example.org/'
  await write(policy, p)
  await assert.rejects(openCatalog(policy), /HTTPS required/)
})

test('Studio restricts browser origins and requires reviewed deployments', async (t) => {
  const { policy, state, root } = await fixture(t)
  const server = await serve({ policy, state, root: resolve(examples, 'onboarding.json') })
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const post = (path, payload, source = origin) =>
    fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  assert.equal((await post('plan', { root }, 'https://elsewhere.example')).status, 403)
  assert.equal((await post('apply', { root })).status, 400)
  const plan = await (await post('plan', { root })).json()
  assert.equal(plan.steps.length, 4)
  root.nodes.audience.inputs.limit = 1
  const stale = await post('apply', { root, review: plan.review })
  assert.match((await stale.json()).error, /Review the plan again/)
  assert.deepEqual(await (await post('status', {})).json(), [])
})
