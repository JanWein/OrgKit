// Optional application pack. The standard Hub, CLI, worker and registry stay unchanged.
import { readFile, readdir, writeFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ensure, read, write, optional, sha } from '../../core/io.js'
import { initStack, team } from '../../core/stack.js'
import { serviceURL } from '../../core/http.js'
import { keygen, publish, executionPin } from '../../core/registry.js'
import { validatePolicy, validateManifest } from '../../core/schema.js'

const asset = (path) => new URL('./' + path, import.meta.url)
const projects = ['company', 'sales-team', 'access-review']
const integrations = {
  carddav: ['crm', 'office/carddav@1.0.0'],
  scim: ['directory', 'office/scim@1.0.0'],
  webdav: ['vault', 'office/webdav@1.0.0'],
  caldav: ['inbox', 'calendar/tasks@1.0.0'],
}
const providers = {
  'sales-metrics': { file: 'metrics.mjs', durable: true },
  'access-audit': { file: 'metrics.mjs', durable: true, read: ['office/exceptions#list'] },
  board: { file: 'metrics.mjs', read: ['office/overview#read'] },
  'sqlite-history': { file: 'history.mjs', read: ['office/history#recent'], retain: true },
  roster: { file: 'directory.mjs' },
  scim: { file: 'directory.mjs' },
  'local-archive': { file: 'archive.mjs', write: ['office/archive#save'] },
  webdav: { file: 'archive.mjs', write: ['office/archive#save'] },
  carddav: { file: 'carddav.py', read: ['atlas/contacts#search'] },
  caldav: { file: 'caldav.py', write: ['north/queue#open'] },
}

async function settings(file) {
  const sources = file ? await read(file) : {}
  ensure(sources && typeof sources === 'object' && !Array.isArray(sources), 'Expected a connection map')
  for (const [id, source] of Object.entries(sources)) {
    ensure(Object.hasOwn(integrations, id), 'Unknown integration ' + id)
    const keys = id === 'scim' ? ['url', 'credentialFile', 'group'] : ['url', 'credentialFile']
    ensure(
      source &&
        Object.keys(source).every((k) => keys.includes(k)) &&
        keys.every((k) => typeof source[k] === 'string' && source[k].trim()),
      'Check connection fields for ' + id,
    )
    const url = serviceURL(source.url)
    ensure(
      url.href === source.url &&
        (url.protocol === 'https:' || url.hostname === '127.0.0.1') &&
        (id === 'scim' ? source.group.length <= 128 : source.url.endsWith('/')),
      'Check URL or group for ' + id,
    )
    source.credentialFile = resolve(dirname(file), source.credentialFile)
    ensure((await stat(source.credentialFile)).isFile(), 'Missing credential file for ' + id)
  }
  return sources
}

export async function office(dir, file, port = 4340) {
  const sources = await settings(file)
  const stack = await initStack(dir, Number(port))
  const path = (name) => resolve(stack.base, name)
  const hub = await read(path('hub.json'))
  const registry = await read(path('registry.json'))
  const operator = await read(path('policy.json'))
  const worker = await read(path('publisher/policy.json'))
  const { endpoint, tokenEnv } = operator.providers['north/tasks']
  const keys = {}
  const installed = new Map()
  async function release(manifest) {
    const [ns, slug] = manifest.name.split('/')
    const id = ns === 'calendar' ? 'caldav' : slug
    if (Object.hasOwn(integrations, id) && !sources[id]) return
    if (!keys[ns]) {
      keys[ns] = (await keygen(path('publisher/keys/' + ns))).privateKey
      const publicKey = 'publisher/keys/' + ns + '.pub'
      registry.namespaces[ns] = { publicKey, readTokenEnv: 'ORGKIT_READER' }
      worker.sources[ns] = { location: 'registries/' + ns, publicKey: 'keys/' + ns + '.pub' }
      operator.sources[ns] = {
        location: 'http://127.0.0.1:' + (stack.port + 2) + '/' + ns,
        publicKey,
        tokenEnv: 'ORGKIT_READER',
      }
    }
    const signed = await publish(manifest, path('publisher/registries/' + ns), keys[ns])
    if (manifest.kind !== 'Component') return
    const spec = providers[id]
    const source = sources[id]
    const entry = asset(id === 'caldav' ? '../external/caldav.py' : 'providers/' + spec.file)
    const name = 'office-' + spec.file
    // Several components use the same adapter. Stage it once, even from a read-only runtime.
    if (!installed.has(name)) {
      const bytes = await readFile(entry)
      await writeFile(path('publisher/' + name), bytes, { mode: 0o600, flag: 'wx' })
      installed.set(name, sha(bytes))
    }
    const shared = {
      packages: [manifest.name],
      releases: [signed.sha256],
      sha256: installed.get(name),
      actions: [...(spec.read || []), ...(spec.write || [])],
      readOnly: spec.read || [],
      flows: [...new Set(Object.values(manifest.requires || {}))],
      ...(spec.durable && { durableApply: [manifest.name] }),
      ...(spec.retain && { retainOnPrune: [manifest.name] }),
      ...(source && { destination: source.url }),
    }
    const grant = {
      ...shared,
      file: name,
      runner: name.endsWith('.py') ? 'python' : 'node',
      ...(source && {
        secretFiles: { [id === 'scim' ? 'TOKEN' : 'CREDENTIAL']: source.credentialFile },
      }),
    }
    worker.providers[manifest.provider] = grant
    operator.providers[manifest.provider] = {
      ...shared,
      runner: 'remote',
      endpoint,
      tokenEnv,
      workerPin: executionPin(grant),
    }
  }
  for (const name of (await readdir(asset('catalog'))).sort())
    if (name.endsWith('.json')) await release(await read(asset('catalog/' + name)))
  if (sources.caldav) await release(await read(asset('../external/calendar.json')))
  await release(await read(asset('blueprints/management.json')))
  const permissions = hub.identities.operator.projects.sales.permissions.filter((p) => p !== 'write')
  hub.projects = {}
  for (const account of Object.values(hub.identities)) account.projects = {}
  for (const project of projects) {
    const root = await read(asset('blueprints/' + project + '.json'))
    await release(root)
    root.name = 'workspace/' + project
    for (const [key, config] of Object.entries(sources)) {
      const [node, use] = integrations[key]
      if (root.nodes[node])
        root.nodes[node] = { use, ...(key === 'scim' && { inputs: { group: config.group } }) }
    }
    const routes = Object.fromEntries(
      Object.values(root.workflows).map((r) => [r.on + '->' + r.invoke, 'review']),
    )
    const aggregate = [
      ...(root.nodes.sales ? ['sales.history.recent'] : []),
      ...(root.nodes.access ? ['access.history.recent'] : []),
      ...(root.nodes.board ? ['board.overview.read'] : []),
    ]
    const actions = [...aggregate, 'vault.store.save']
    if (root.nodes.sales) actions.push('crm.contacts.search', 'sales.file.summary', 'inbox.queue.open')
    if (root.nodes.access) actions.push('access.findings.list')
    await write(path(project + '.json'), validateManifest(root))
    hub.projects[project] = { policy: 'policy.json', root: project + '.json', routes, dualControl: true }
    hub.identities.planner.projects[project] = { permissions: ['catalog', 'plan', 'history', 'destroy'] }
    hub.identities.operator.projects[project] = { permissions, actions }
    // No catalog, raw events, project history or individual identities for a reporting agent.
    hub.identities.agent.projects[project] = { permissions: [], actions: aggregate }
  }
  await write(path('registry.json'), registry)
  await write(path('publisher/policy.json'), validatePolicy(worker))
  await write(path('policy.json'), validatePolicy(operator))
  await write(path('hub.json'), hub)
  await write(path('stores.json'), { control: 'control', workloads: 'workloads' })
  await write(path('office.json'), { version: 1, projects, connections: Object.keys(sources) })
  return stack
}

export async function officeStudio(dir, port = 4343) {
  const { serve } = await import('../../core/studio.js')
  const installed = await optional(resolve(dir, 'office.json'), null)
  if (!installed) await office(dir)
  else
    ensure(
      installed.version === 1 && installed.connections?.length === 0,
      'Use a separate local demo directory',
    )
  const policy = resolve(dir, 'publisher/policy.json')
  const grants = validatePolicy(await read(policy)).providers
  ensure(
    !Object.values(grants).some(
      (g) => g.destination || g.secrets || g.secretFiles || g.runner !== 'node',
    ),
    'Only local demo grants are allowed in Studio',
  )
  return serve({
    policy,
    state: resolve(dir, 'standalone'),
    root: asset('blueprints/management.json'),
    port,
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [folder, config, port] = process.argv.slice(2)
  if (folder === '--studio') {
    const server = await officeStudio(resolve(config || '.orgkit/office-studio'), Number(port || 4343))
    console.log('OrgKit Office Studio is running at http://127.0.0.1:' + server.address().port)
  } else if (folder === '--demo') {
    const dir = resolve('.orgkit/office')
    const installed = await optional(resolve(dir, 'office.json'), null)
    if (!installed) await office(dir)
    else
      ensure(
        installed.version === 1 && installed.connections?.length === 0,
        'Use a separate local demo directory',
      )
    await team(dir)
  } else {
    ensure(folder, 'Use setup.mjs <new-directory> [connections.json] [first-port]')
    const stack = await office(folder, config, port)
    console.log(
      'Office projects ready on port ' +
        stack.port +
        '. Review operator and worker policies before starting the Hub.',
    )
  }
}
