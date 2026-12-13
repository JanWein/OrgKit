import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { readFile, copyFile, writeFile } from 'node:fs/promises'
import { fixture } from './support.js'
import { examples } from '../core/setup.js'
import { read, write, sha } from '../core/io.js'
import { publish, keygen, openCatalog } from '../core/registry.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { verify } from '../core/conformance.js'

test('existing service adapter detects changed upstream contacts, reconciles and disconnects without modifying the source', async (t) => {
  const { base, policy, state, root } = await fixture(t)
  const record = {
    id: '8',
    name: 'New client',
    email: 'client@example.org',
    region: 'Europe',
    stage: 'Customer',
  }
  const token = randomBytes(32).toString('hex')
  const methods = []
  const server = createServer((req, res) => {
    methods.push(req.method)
    if (req.headers.authorization !== 'Bearer ' + token) res.writeHead(401).end()
    else res.end(JSON.stringify([record]))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.env.ORGKIT_FEED_URL = 'http://127.0.0.1:' + server.address().port
  process.env.ORGKIT_FEED_TOKEN = token
  t.after(() => {
    server.close()
    delete process.env.ORGKIT_FEED_URL
    delete process.env.ORGKIT_FEED_TOKEN
  })
  const keys = await keygen(resolve(base, 'branch'))
  const registry = resolve(base, 'registry')
  await publish(await read(resolve(examples, 'external/directory.json')), registry, keys.privateKey)
  const p = await read(policy)
  const file = resolve(examples, 'external/feed.mjs')
  p.sources.branch = { publicKey: keys.publicKey, location: registry }
  p.providers['branch/feed'] = {
    file,
    sha256: sha(await readFile(file)),
    packages: ['branch/directory'],
    runner: 'node',
    secrets: { ENDPOINT: 'ORGKIT_FEED_URL', TOKEN: 'ORGKIT_FEED_TOKEN' },
    actions: ['atlas/contacts#search'],
  }
  await write(policy, p)
  const catalog = await openCatalog(policy)
  const engine = runtime(catalog, state)
  root.nodes.sales = { use: 'branch/directory@^1.0.0' }
  const plan = await compose(catalog, root)
  const first = await engine.apply(plan)
  assert.equal(first.outputs.drafts[0].to, record.email)
  assert(
    !JSON.stringify({ plan, first, state: await read(resolve(state, 'state.json')) }).includes(token),
  )
  record.stage = 'Lead'
  assert.equal((await engine.status())[0].healthy, false)
  assert.equal((await engine.apply(plan)).outputs.file.rows, 0)
  process.env.ORGKIT_FEED_TOKEN = 'incorrect'
  await assert.rejects(engine.apply(plan), /Directory unavailable/)
  await engine.destroy()
  assert(methods.every((m) => m === 'GET'))
})

test('Node and Python SDK adapters pass the same external provider conformance cycle', async (t) => {
  const { base, policy } = await fixture(t)
  await copyFile('sdk/provider.mjs', resolve(base, 'sdk.mjs'))
  await copyFile('sdk/orgkit_provider.py', resolve(base, 'orgkit_provider.py'))
  const root = {
    apiVersion: 'orgkit/v1',
    name: 'org/example',
    kind: 'Blueprint',
    title: 'SDK',
    version: '1.0.0',
    nodes: { list: { use: 'atlas/contact-list@1.0.1' } },
  }
  const component = await read('examples/packages/atlas/contact-list-1.0.0.json')
  const contract = await read('examples/packages/atlas/contacts-1.0.0.json')
  contract.version = component.version = '1.0.1'
  component.provides.contacts = 'atlas/contacts@1.0.1'
  contract.actions.search.examples = [
    { input: { query: 'Robin' }, expected: component.inputs.properties.records.default, repeat: true },
  ]
  for (const m of [contract, component])
    await publish(m, resolve(base, 'registries/atlas'), resolve(base, 'keys/atlas.key'))
  const p = await read(policy)
  for (const [runner, file, code] of [
    [
      'node',
      'sample.mjs',
      `import {runProvider} from './sdk.mjs'
    import {readFileSync,writeFileSync,rmSync} from 'node:fs'
    await runProvider({apply:r=>{writeFileSync('list',JSON.stringify(r.inputs.records));return {outputs:{contacts:r.inputs.records}}},status:()=>({healthy:true}),actions:{contacts:{search:r=>JSON.parse(readFileSync('list')).filter(c=>c.name.includes(r.input.query))}},destroy:()=>{rmSync('list',{force:true});return {}}})`,
    ],
    [
      'python',
      'sample.py',
      `from orgkit_provider import run_provider
from pathlib import Path
import json
storage=Path("list")
def apply(r):
    storage.write_text(json.dumps(r["inputs"]["records"]))
    return {"outputs":{"contacts":r["inputs"]["records"]}}
def search(r):
    return [c for c in json.loads(storage.read_text()) if r["input"]["query"] in c["name"]]
run_provider(apply=apply, status=lambda r: {"healthy":True}, destroy=lambda r: storage.unlink(missing_ok=True), actions={"contacts":{"search": search}})`,
    ],
  ]) {
    await writeFile(resolve(base, file), code)
    Object.assign(p.providers['atlas/directory'], { runner, file, sha256: sha(code) })
    await write(policy, p)
    const directory = resolve(base, 'trial-' + runner)
    const result = await verify({
      policy,
      root,
      directory,
      cases: [
        { id: 'list', port: 'contacts', action: 'search', input: { query: 'absent' }, expected: [] },
      ],
    })
    assert.equal(result.actionsChecked, 2)
    assert.equal(result.valid, true)
    await assert.rejects(verify({ policy, root, directory }), { code: 'EEXIST' })
  }
})
