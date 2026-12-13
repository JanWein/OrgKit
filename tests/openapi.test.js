import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { scratch } from './support.js'
import { generate } from '../core/openapi.js'
import { qualify } from '../qualification/openapi.mjs'
import { read, write, sha } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { treeDigest } from '../core/artifacts.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'

async function http(t, callback) {
  const server = createServer(callback)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return server.address().port
}
test('two independently shaped API responses conform to a shared standard via generated, signed bundles', async (t) => {
  const dir = await scratch(t)
  const hits = []
  const port = await http(t, (req, res) => {
    hits.push(req.method + ' ' + req.url)
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(
      JSON.stringify(
        req.url === '/status.php' ? { versionstring: '30.3', other: 123 } : { version: '1.24' },
      ),
    )
  })
  const results = []
  for (const [name, value] of [
    ['gitea', '1.24'],
    ['nextcloud', '30.3'],
  ]) {
    const work = resolve(dir, name)
    await mkdir(work)
    results.push(await qualify(name, port, value, work))
  }
  assert.equal(results[0].suite, results[1].suite)
  assert.equal(hits.filter((h) => h === 'GET /status.php').length, 3)
  assert.equal(hits.filter((h) => h === 'GET /api/v1/version').length, 3)
})

function feed() {
  const item = {
    type: 'object',
    properties: { 'net/total': { type: 'number' }, customer: { type: 'string' } },
    required: ['net/total', 'customer'],
  }
  const schema = {
    type: 'object',
    properties: { data: { type: 'array', items: item } },
    required: ['data'],
  }
  const op = {
    operationId: 'sales',
    parameters: [{ in: 'query', name: 'region', schema: { type: 'string', default: 'Europe' } }],
    responses: { 200: { content: { 'application/json': { schema } } } },
  }
  const doc = {
    openapi: '3.1.1',
    info: { title: 'Sales', version: '1' },
    paths: { '/sales': { get: op } },
    security: [{ auth: [] }],
    components: { securitySchemes: { auth: { type: 'http', scheme: 'bearer' } } },
  }
  const mapping = {
    apiVersion: 'orgkit/openapi-v1',
    name: 'single/sales',
    title: 'Sales',
    operationId: 'sales',
    select: '/data',
    fields: { amount: '/net~1total', customer: '/customer' },
    limit: 2,
  }
  return { doc, mapping, op, schema }
}

test('standalone generator produces a new standard and narrowly mapped provider with operator-bound GET and bearer', async (t) => {
  const dir = await scratch(t)
  const { doc, mapping } = feed()
  const file = resolve(dir, 'openapi.json')
  doc.servers = [{ url: 'https://example.org/do-not-contact' }]
  await write(file, doc)
  const kit = resolve(dir, 'outside')
  const result = await generate(file, mapping, kit)
  assert.equal(result.generatedCapability, true)
  assert.deepEqual(result.credentials, ['TOKEN'])
  assert.equal(result.providerGrantsAdded, 0)
  assert.ok(!(await readFile(resolve(kit, 'build/operation.json'), 'utf8')).includes('example.org'))
  await assert.rejects(generate(file, mapping, kit), /EEXIST/)
  const key = await keygen(resolve(dir, 'publisher'))
  for (const name of ['capability', 'component', 'blueprint'])
    await publish(await read(resolve(kit, name + '.json')), resolve(dir, 'registry'), key.privateKey)
  const token = randomBytes(32).toString('hex')
  await writeFile(resolve(dir, 'read.secret'), token, { mode: 0o600 })
  const calls = []
  let mode = 'good'
  const port = await http(t, (req, res) => {
    calls.push({
      url: req.url,
      method: req.method,
      authorized: req.headers.authorization === 'Bearer ' + token,
    })
    res.setHeader('Content-Type', 'application/json')
    if (mode === 'redirect') {
      res.writeHead(302, { location: '/other' })
      res.end()
      return
    }
    const row = { 'net/total': mode === 'wrong' ? '1' : 42, customer: 'sample', private: 'excluded' }
    res.end(JSON.stringify({ data: mode === 'many' ? [row, row, row] : [row] }))
  })
  const grant = {
    runner: 'node',
    file: 'outside/build/entry.mjs',
    inventoryRoot: 'outside/build',
    inventory: await treeDigest(resolve(kit, 'build')),
    sha256: sha(await readFile(resolve(kit, 'build/entry.mjs'))),
    actions: [],
    packages: ['single/sales'],
    secretFiles: { TOKEN: 'read.secret' },
    destination: 'http://127.0.0.1:' + port + '/sales',
  }
  const policy = {
    sources: { single: { location: 'registry', publicKey: 'publisher.pub' } },
    providers: { 'single/sales': grant },
  }
  await write(resolve(dir, 'policy.json'), policy)
  const catalog = await openCatalog(resolve(dir, 'policy.json'))
  const engine = runtime(catalog, resolve(dir, 'deployment'))
  const root = await read(resolve(kit, 'blueprint.json'))
  const plan = await compose(catalog, root, { region: 'North & West' })
  assert.equal(calls.length, 0)
  const result2 = await engine.apply(plan)
  assert.deepEqual(result2.outputs.data, [{ amount: 42, customer: 'sample' }])
  assert.deepEqual(calls, [{ url: '/sales?region=North+%26+West', method: 'GET', authorized: true }])
  assert.ok(!JSON.stringify(result2).includes(token))
  for (mode of ['wrong', 'many', 'redirect']) await assert.rejects(engine.apply(plan), /approved GET/)
  assert.equal(calls.length, 4)
  mode = 'good'
  await engine.apply(plan)
  await engine.destroy()
  assert.equal(calls.length, 5)
  catalog.policy.providers['single/sales'].destination = 'http://127.0.0.1:' + port + '/other'
  await assert.rejects(engine.apply(await compose(catalog, root)), /approved GET/)
  assert.equal(calls.length, 5)
})
test('import fails before writing files for ambiguous, unsafe or unsupported interfaces', async (t) => {
  const dir = await scratch(t)
  const folder = resolve(dir, 'generated')
  for (const mutate of [
    ({ op }) => {
      op.requestBody = {}
    },
    ({ op }) => {
      op.parameters.push(op.parameters[0])
    },
    ({ op }) => {
      op.security = null
    },
    ({ schema }) => {
      schema.properties.data.items.writeOnly = true
    },
    ({ schema }) => {
      schema.properties.data.items.not = false
    },
    ({ schema }) => {
      schema.properties.data.items.required = 'net/total customer'
    },
    ({ mapping }) => {
      mapping.contract = ''
    },
    ({ op }) => {
      op.parameters[0].name = 'token'
    },
    ({ op }) => {
      op.parameters[0].in = 'header'
    },
    ({ doc, op }) => {
      doc.paths['/another'] = { get: op }
    },
    ({ doc, op }) => {
      doc.paths = { '/another/{id}': { get: op } }
    },
    ({ doc }) => {
      doc.security = [{ oauth: [] }]
    },
    ({ mapping }) => {
      mapping.select = '/missing'
    },
    ({ mapping }) => {
      mapping.fields.amount = '/a~4b'
    },
    ({ mapping }) => {
      mapping.url = 'https://example.org'
    },
    ({ schema }) => {
      schema.properties.data.items = { $ref: 'https://example.org/foreign' }
    },
    ({ schema, doc }) => {
      doc.components.schemas = { Thing: { $ref: '#/components/schemas/Thing' } }
      schema.properties.data.items = { $ref: '#/components/schemas/Thing' }
    },
  ]) {
    const fresh = feed()
    mutate(fresh)
    const file = resolve(dir, 'doc.json')
    await write(file, fresh.doc)
    await assert.rejects(generate(file, fresh.mapping, folder))
    assert.ok(!existsSync(folder))
  }
})
