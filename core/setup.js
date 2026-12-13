import { mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensure, optional, read, sha, write, exclusive } from './io.js'
import { keygen, publish } from './registry.js'

export const examples = fileURLToPath(new URL('../examples/', import.meta.url))
async function addPublisher(base, namespace, policy) {
  const keys = 'keys/' + namespace
  await keygen(resolve(base, keys))
  policy.sources[namespace] = { location: 'registries/' + namespace, publicKey: keys + '.pub' }
}
async function install(base, id, filename, packages, actions, policy) {
  policy.providers[id] = {
    file: filename,
    runner: 'node',
    sha256: sha(await readFile(resolve(base, filename))),
    packages,
    actions,
    readOnly: actions,
  }
}

// Explicit bootstrap for the bundled examples only. Never refresh trust pins
// or copy keys over an operator's existing policy.
export async function demo(base) {
  const file = resolve(base, 'policy.json')
  if (await optional(file, null)) return { policy: file, created: false }
  return exclusive(resolve(base, '.init.lock'), async () => {
    const policy = { sources: {}, providers: {} }
    for (const ns of ['atlas', 'relay', 'north']) {
      await addPublisher(base, ns, policy)
      const dir = resolve(examples, 'packages', ns)
      for (const name of (await readdir(dir)).sort()) {
        await publish(
          await read(resolve(dir, name)),
          resolve(base, 'registries', ns),
          resolve(base, 'keys', ns + '.key'),
        )
      }
    }
    for (const adapter of ['directory', 'workflows', 'tasks'])
      await copyFile(resolve(examples, 'providers', adapter + '.mjs'), resolve(base, adapter + '.mjs'))
    await install(base, 'north/tasks', 'tasks.mjs', ['north/inbox'], ['north/queue#open'], policy)
    policy.providers['north/tasks'].readOnly = []
    await install(
      base,
      'atlas/directory',
      'directory.mjs',
      ['atlas/sqlite-crm', 'atlas/contact-list'],
      ['atlas/contacts#search'],
      policy,
    )
    await install(
      base,
      'relay/workflows',
      'workflows.mjs',
      ['relay/segment', 'relay/welcome', 'relay/export'],
      ['atlas/contacts#search', 'relay/table#summary'],
      policy,
    )
    policy.providers['atlas/directory'].retainOnPrune = ['atlas/sqlite-crm']
    policy.providers['relay/workflows'].durableApply = ['relay/export']
    await write(file, policy)
    return { policy: file, created: true }
  })
}

export async function scaffold(name, folder) {
  ensure(
    /^[a-z][a-z0-9-]{0,40}\/[a-z][a-z0-9-]{0,38}$/.test(name),
    'Use publisher/component with lowercase names',
  )
  const [ns, slug] = name.split('/')
  const base = resolve(folder)
  await mkdir(base, { mode: 0o700 })
  await writeFile(
    resolve(base, '.gitignore'),
    '*.key\n*.secret\n.orgkit/\ndeployment/\n.env\n*.sqlite*\n',
  )
  await writeFile(
    resolve(base, '.gitattributes'),
    '* text=auto eol=lf\nregistries/** -text\n/adapter.mjs -text\n',
  )
  const policy = { sources: {}, providers: {} }
  await addPublisher(base, ns, policy)
  const shared = { apiVersion: 'orgkit/v1', version: '1.0.0' }
  const contract = {
    ...shared,
    kind: 'Capability',
    name: name + '-value',
    title: slug + ' value',
    schema: { type: 'string', minLength: 1 },
  }
  const component = {
    ...shared,
    kind: 'Component',
    name,
    title: slug,
    provider: name,
    inputs: {
      type: 'object',
      additionalProperties: false,
      properties: { message: { type: 'string', default: 'Hello from ' + ns, minLength: 1 } },
    },
    provides: { value: contract.name + '@1.0.0' },
  }
  const blueprint = {
    ...shared,
    kind: 'Blueprint',
    name: name + '-suite',
    title: slug + ' suite',
    nodes: { example: { use: name + '@^1.0.0' } },
    provides: component.provides,
    exports: { value: 'example.value' },
  }
  for (const m of [contract, component, blueprint]) {
    await write(resolve(base, m.kind.toLowerCase() + '.json'), m)
    await publish(m, resolve(base, policy.sources[ns].location), resolve(base, 'keys', ns + '.key'))
  }
  await writeFile(
    resolve(base, 'adapter.mjs'),
    `import {readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs'
const req = JSON.parse(readFileSync(0,'utf8'))
const file = 'message.txt'
let result = {ok:true}
if (req.op === 'apply') {
  writeFileSync(file, req.inputs.message)
  result.outputs = {value:req.inputs.message}
} else if (req.op === 'status') result.healthy = existsSync(file)
else if (req.op === 'destroy') rmSync(file,{force:true})
else result = {ok:false,error:'unsupported operation'}
console.log(JSON.stringify(result))
`,
  )
  await install(base, name, 'adapter.mjs', [name], [], policy)
  await write(resolve(base, 'policy.json'), policy)
  return {
    folder: base,
    policy: resolve(base, 'policy.json'),
    blueprint: resolve(base, 'blueprint.json'),
  }
}
