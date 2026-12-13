import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import { ensure, inspect, parse, sha, write, MAX_BYTES } from './io.js'
import { validateManifest } from './schema.js'
import { openCatalog } from './registry.js'

const field = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const pointer = z.string().max(512)
export const mappingSchema = z.strictObject({
  apiVersion: z.literal('orgkit/openapi-v1'),
  name: z.string().regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,38}$/),
  title: z.string().min(1).max(70),
  version: z.string().default('1.0.0'),
  operationId: z.string().min(1).max(150),
  select: pointer.default(''),
  fields: z.record(field, pointer),
  contract: z.string().min(1).max(128).optional(),
  limit: z.number().int().min(1).max(1000).default(100),
})
function pathOf(pointer) {
  if (!pointer) return []
  ensure(pointer.startsWith('/') && !/~(?![01])/.test(pointer), 'Use RFC 6901 JSON Pointers')
  const parts = pointer
    .slice(1)
    .split('/')
    .map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'))
  ensure(
    parts.length <= 10 && parts.every((k) => !['__proto__', 'constructor', 'prototype'].includes(k)),
    'Unsupported pointer path',
  )
  return parts
}
function deref(spec, schema) {
  const seen = new Set()
  while (schema?.$ref !== undefined) {
    const ref = schema.$ref
    ensure(
      typeof ref === 'string' &&
        /^#\/components\/schemas\/[A-Za-z0-9_.-]+$/.test(ref) &&
        Object.keys(schema).length === 1 &&
        !seen.has(ref) &&
        seen.size < 12,
      'Only acyclic local schema references are supported',
    )
    seen.add(ref)
    schema = spec.components?.schemas?.[ref.split('/').at(-1)]
  }
  ensure(
    schema &&
      typeof schema === 'object' &&
      !Array.isArray(schema) &&
      !['oneOf', 'anyOf', 'allOf', 'not', 'if', '$dynamicRef', '$id'].some((k) =>
        Object.hasOwn(schema, k),
      ) &&
      !schema.writeOnly,
    'Choose a simple JSON schema',
  )
  return schema
}

function select(spec, root, path) {
  let current = deref(spec, root)
  for (const key of path) {
    ensure(
      current.type === 'object' &&
        Object.hasOwn(current.properties || {}, key) &&
        Array.isArray(current.required) &&
        current.required.includes(key),
      'Select a required response property',
    )
    current = deref(spec, current.properties[key])
  }
  return current
}
function scalar(schema, parameter = false) {
  ensure(['integer', 'number', 'string', 'boolean'].includes(schema.type), 'Map scalar properties only')
  const allowed = [
    'type',
    'enum',
    'minimum',
    'maximum',
    'minLength',
    'maxLength',
    ...(parameter ? ['default'] : []),
  ]
  if (parameter)
    ensure(
      Object.keys(schema).every((k) => allowed.includes(k) || ['title', 'description'].includes(k)),
      'Unsupported parameter constraint',
    )
  const mapped = Object.fromEntries(
    allowed.filter((k) => Object.hasOwn(schema, k)).map((k) => [k, schema[k]]),
  )
  ensure(Buffer.byteLength(JSON.stringify(mapped)) <= 4096, 'Oversized scalar constraints')
  return mapped
}
function security(spec, op) {
  const auth = Object.hasOwn(op, 'security')
    ? op.security
    : Object.hasOwn(spec, 'security')
      ? spec.security
      : []
  ensure(
    Array.isArray(auth) && auth.every((a) => a && typeof a === 'object' && !Array.isArray(a)),
    'Invalid operation security',
  )
  if (!auth.length) return false
  const entries = Object.entries(auth[0])
  if (auth.length === 1 && !entries.length) return false
  ensure(auth.length === 1 && entries.length === 1, 'Select a public or HTTP bearer operation')
  const [[name, scopes]] = entries
  const scheme = spec.components?.securitySchemes?.[name]
  ensure(
    scheme?.type === 'http' &&
      scheme.scheme?.toLowerCase() === 'bearer' &&
      Array.isArray(scopes) &&
      !scopes.length,
    'Expected an HTTP bearer scheme',
  )
  return true
}

function parameters(spec, item, op) {
  const entries = []
  const seen = new Set()
  for (const param of [...(item.parameters || []), ...(op.parameters || [])]) {
    ensure(
      entries.length < 48 &&
        param?.in === 'query' &&
        !param.$ref &&
        field.safeParse(param.name).success &&
        !seen.has(param.name) &&
        !param.allowReserved &&
        (!param.style || param.style === 'form') &&
        !param.content,
      'Use unique scalar query parameters with lowercase names',
    )
    ensure(
      !/token|password|secret|api-?key|^key$|authorization|credential/i.test(param.name),
      'Credentials do not belong in query inputs',
    )
    seen.add(param.name)
    const schema = scalar(deref(spec, param.schema), true)
    ensure(
      param.required === true || Object.hasOwn(schema, 'default'),
      'An optional query parameter needs a default',
    )
    entries.push([param.name, schema])
  }
  return entries
}
function parseOperation(spec, m) {
  ensure(
    /^3\.1\.\d+$/.test(spec.openapi) && spec.paths && spec.info?.title && spec.info.version,
    'Expected an OpenAPI 3.1 JSON document',
  )
  const found = Object.entries(spec.paths).filter(([, item]) => item?.get?.operationId === m.operationId)
  ensure(found.length === 1, 'Choose one unambiguous GET operationId')
  const [[path, item]] = found
  const op = item.get
  ensure(
    /^\/[A-Za-z0-9_.~\/-]*$/.test(path) &&
      !path.includes('//') &&
      !path.split('/').some((s) => s === '.' || s === '..') &&
      path.length <= 2048 &&
      !item.$ref &&
      !op.requestBody &&
      !op.callbacks,
    'Use a fixed GET path without callbacks or a request body',
  )
  const success = op.responses?.['200']
  const response = !success?.$ref && success?.content?.['application/json']?.schema
  ensure(response, 'Expected an application/json 200 response schema')
  const selectPath = pathOf(m.select)
  const selected = select(spec, response, selectPath)
  const many = selected.type === 'array'
  const source = many ? deref(spec, selected.items) : selected
  ensure(source.type === 'object', 'Select an object or array of objects')
  const entries = Object.entries(m.fields)
  ensure(entries.length > 0 && entries.length <= 100, 'Map one to 100 fields')
  const fields = Object.fromEntries(entries.map(([name, p]) => [name, pathOf(p)]))
  const properties = Object.fromEntries(
    Object.entries(fields).map(([field, path]) => [field, scalar(select(spec, source, path))]),
  )
  const row = {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  }
  const limit = Math.min(m.limit, selected.maxItems ?? m.limit)
  ensure(Number.isInteger(limit) && limit > 0, 'Invalid array limit')
  const schema = many ? { type: 'array', items: row, maxItems: limit } : row
  const params = parameters(spec, item, op)
  const query = params.map(([key]) => key)
  const inputs = {
    type: 'object',
    properties: Object.fromEntries(params),
    required: query,
    additionalProperties: false,
  }
  const types = Object.fromEntries(
    Object.entries(properties).map(([name, schema]) => [name, schema.type]),
  )
  const operation = {
    path,
    bearer: security(spec, op),
    select: selectPath,
    many,
    fields,
    types,
    limit,
    query,
  }
  return { operation, inputs, schema }
}
function checkTarget(cap, schema) {
  ensure(
    cap?.kind === 'Capability' &&
      !Object.keys(cap.actions || {}).length &&
      !Object.keys(cap.events || {}).length,
    'Select an exact data-only capability release',
  )
  ensure(cap.schema.type === schema.type, 'Contract cardinality differs')
  const a = cap.schema.items || cap.schema,
    b = schema.items || schema
  ensure(
    a.type === 'object' &&
      a.properties &&
      (a.required || []).every((k) => Object.hasOwn(b.properties, k)),
    'Missing required target fields',
  )
  for (const [name, field] of Object.entries(b.properties))
    ensure(a.properties[name]?.type === field.type, 'Mapped type differs for ' + name)
  if (schema.type === 'array')
    ensure(
      schema.maxItems <= (cap.schema.maxItems ?? schema.maxItems),
      'Reduce limit to the target maximum',
    )
}

// Parse the interface offline. No servers, examples, remote references or
// publisher-provided code are embedded in the provider implementation.
export async function generate(document, mapping, folder, policy) {
  const raw = await readFile(document)
  ensure(raw.length <= MAX_BYTES, 'OpenAPI document exceeds 1 MiB')
  const spec = parse(raw)
  const m = mappingSchema.parse(inspect(mapping))
  const { operation, inputs, schema } = parseOperation(spec, m)
  const manifest = { apiVersion: 'orgkit/v1', version: m.version }
  let contract = m.contract,
    capability
  if (contract) {
    ensure(policy, 'Specify a policy for the target capability')
    const record = (await openCatalog(policy)).packages.get(contract)
    checkTarget(record?.manifest, schema)
  } else {
    capability = validateManifest({
      ...manifest,
      kind: 'Capability',
      name: m.name + '-data',
      title: m.title + ' data',
      schema,
    })
    contract = capability.name + '@' + m.version
  }
  const component = validateManifest({
    ...manifest,
    kind: 'Component',
    name: m.name,
    title: m.title,
    provider: m.name,
    inputs,
    provides: { data: contract },
    metadata: {
      'orgkit.openapi': { operationId: m.operationId, document: sha(raw), path: operation.path },
      'orgkit.layers': ['Integration'],
    },
  })
  const bindings = Object.fromEntries(operation.query.map((k) => [k, { $input: k }]))
  const blueprint = validateManifest({
    ...manifest,
    kind: 'Blueprint',
    name: m.name + '-suite',
    title: m.title + ' suite',
    inputs,
    nodes: {
      source: { use: m.name + '@' + m.version, ...(operation.query.length ? { inputs: bindings } : {}) },
    },
    provides: component.provides,
    exports: { data: 'source.data' },
  })
  const dir = resolve(folder),
    bundle = resolve(dir, 'build')
  await mkdir(dir, { mode: 0o700 })
  await mkdir(bundle, { mode: 0o700 })
  if (capability) await write(resolve(dir, 'capability.json'), capability)
  await write(resolve(dir, 'component.json'), component)
  await write(resolve(dir, 'blueprint.json'), blueprint)
  await write(resolve(dir, 'mapping.json'), m)
  await write(resolve(bundle, 'operation.json'), operation)
  await copyFile(new URL('../sdk/openapi.mjs', import.meta.url), resolve(bundle, 'entry.mjs'))
  await copyFile(new URL('../LICENSE', import.meta.url), resolve(dir, 'LICENSE.orgkit'))
  await writeFile(resolve(dir, '.gitattributes'), '* text=auto eol=lf\nbuild/** -text\n')
  await writeFile(
    resolve(dir, '.gitignore'),
    '*.key\n*.secret\n.env\n.orgkit/\ndeployment/\n*.sqlite*\n',
  )
  return {
    folder: dir,
    component: component.name,
    contract,
    generatedCapability: !!capability,
    adapter: m.name + '-code@' + m.version,
    path: operation.path,
    query: operation.query,
    credentials: operation.bearer ? ['TOKEN'] : [],
    published: false,
    providerGrantsAdded: 0,
  }
}
