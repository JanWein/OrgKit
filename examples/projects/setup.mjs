import { execFileSync } from 'node:child_process'
import { copyFile, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initStack, team } from '../../core/stack.js'
import { office } from '../office/setup.mjs'
import { ensure, optional, read, write, sha } from '../../core/io.js'
import { serviceURL } from '../../core/http.js'
import { keygen, publish, executionPin } from '../../core/registry.js'
import { validatePolicy, validateManifest } from '../../core/schema.js'

const asset = (path) => new URL('./' + path, import.meta.url)
const types = {
  git: ['revision', 'current'],
  gitea: ['revision', 'current'],
  tickets: ['queue', 'recent', 'open'],
  'gitea-issues': ['queue', 'recent', 'open'],
  'channel-log': ['channel', 'recent', 'post'],
  matrix: ['channel', 'recent', 'post'],
}
async function config(file) {
  const values = file ? await read(file) : {}
  ensure(
    values && typeof values === 'object' && !Array.isArray(values) && !(values.gitea && values.checkout),
    'Choose either a Git checkout or Gitea',
  )
  for (const [name, value] of Object.entries(values)) {
    if (name === 'checkout') {
      ensure(typeof value === 'string' && value.trim(), 'Provide a trusted checkout directory')
      values.checkout = resolve(dirname(file), value)
      ensure((await stat(values.checkout)).isDirectory(), 'Missing Git checkout')
      continue
    }
    ensure(
      ['gitea', 'matrix'].includes(name) &&
        value &&
        Object.keys(value).every((key) => ['url', 'credentialFile'].includes(key)),
      'Unknown project connection field',
    )
    const url = serviceURL(value.url)
    const shape =
      name === 'matrix' ? /\/_matrix\/client\/v3\/rooms\/[^/]+\/$/ : /\/api\/v1\/repos\/[^/]+\/[^/]+\/$/
    ensure(
      url.href === value.url &&
        shape.test(url.pathname) &&
        (url.protocol === 'https:' || url.hostname === '127.0.0.1'),
      'Use a canonical repository or room URL with trailing slash',
    )
    value.credentialFile = resolve(dirname(file), value.credentialFile)
    ensure((await stat(value.credentialFile)).isFile(), 'Missing project credential file')
  }
  return values
}

function exampleRepo(dir) {
  const run = (args) =>
    execFileSync('git', args, {
      windowsHide: true,
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
      },
    })
  run(['init', '--initial-branch=main', dir])
  run([
    '-C',
    dir,
    '-c',
    'user.name=OrgKit Demo',
    '-c',
    'user.email=demo@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    'Start isolated project',
  ])
  return dir
}
export async function projects(dir, file, port = 4344) {
  const options = await config(file)
  // Only the synthetic demo combines publishers. A configured installation
  // grants access solely to the selected project services.
  const stack = file ? await initStack(dir, Number(port)) : await office(dir, undefined, Number(port))
  const path = (name) => resolve(stack.base, name)
  const { privateKey } = await keygen(path('publisher/keys/forge'))
  const registry = await read(path('registry.json'))
  const operator = await read(path('policy.json'))
  const { endpoint, tokenEnv } = operator.providers['north/tasks']
  const publicKey = 'publisher/keys/forge.pub'
  registry.namespaces = {
    ...(!file && registry.namespaces),
    forge: { publicKey, readTokenEnv: 'ORGKIT_READER' },
  }
  operator.sources = {
    ...(!file && operator.sources),
    forge: {
      location: 'http://127.0.0.1:' + (stack.port + 2) + '/forge',
      publicKey,
      tokenEnv: 'ORGKIT_READER',
    },
  }
  if (file) operator.providers = {}
  const worker = file ? { sources: {}, providers: {} } : await read(path('publisher/policy.json'))
  worker.sources.forge = { location: 'registries/forge', publicKey: 'keys/forge.pub' }
  const repo = options.gitea ? 'gitea' : 'git'
  const tracker = options.gitea ? 'gitea-issues' : 'tickets'
  const channel = options.matrix ? 'matrix' : 'channel-log'
  const selected = new Set([repo, tracker, channel])
  if (!options.gitea) {
    const checkout = options.checkout || exampleRepo(path('sample-git'))
    await writeFile(path('checkout.path'), checkout, { flag: 'wx', mode: 0o600 })
  }
  const entry = asset('provider.mjs')
  const sha256 = sha(await readFile(entry))
  await copyFile(entry, path('publisher/project.mjs'))
  async function release(m) {
    const id = m.name.split('/')[1]
    if (m.kind === 'Component' && !selected.has(id)) return
    const signed = await publish(m, path('publisher/registries/forge'), privateKey)
    if (m.kind !== 'Component') return
    const [cap, readOp, writeOp] = types[id]
    const key = 'forge/' + cap + '#'
    const source = id.startsWith('gitea') ? options.gitea : id === 'matrix' ? options.matrix : null
    const shared = {
      sha256,
      packages: [m.name],
      releases: [signed.sha256],
      flows: Object.values(m.requires || {}),
      actions: [key + readOp, ...(writeOp ? [key + writeOp] : [])],
      readOnly: [key + readOp],
      durableApply: [m.name],
      ...(source && { destination: source.url }),
    }
    const grant = {
      ...shared,
      file: 'project.mjs',
      runner: 'node',
      ...(source && { secretFiles: { TOKEN: source.credentialFile } }),
      ...(id === 'git' && { secretFiles: { REPOSITORY: '../checkout.path' } }),
    }
    worker.providers[m.provider] = grant
    operator.providers[m.provider] = {
      ...shared,
      runner: 'remote',
      endpoint,
      tokenEnv,
      workerPin: executionPin(grant),
    }
  }
  for (const name of (await readdir(asset('catalog'))).sort()) {
    if (name.endsWith('.json')) await release(await read(asset('catalog/' + name)))
  }
  const local = !options.gitea && !options.matrix
  const root = await read(asset('blueprints/project.json'))
  if (local) {
    for (const id of ['triage', 'engineering', 'project'])
      await release(await read(asset('blueprints/' + id + '.json')))
  }
  root.name = 'workspace/project'
  root.metadata['orgkit.domains'] = await read(asset('domains.json'))
  for (const [id, pkg] of Object.entries({ repo, tracker, team: channel }))
    root.nodes[id].use = 'forge/' + pkg + '@1.0.0'
  const hub = await read(path('hub.json'))
  const grants = hub.identities.operator.projects[file ? 'sales' : 'company'].permissions.filter(
    (p) => p !== 'write',
  )
  const prior = structuredClone(hub)
  for (const auth of Object.values(hub.identities)) auth.projects = {}
  hub.projects = {}
  async function add(id, blueprint) {
    const routes = Object.fromEntries(
      Object.values(blueprint.workflows).map((r) => [r.on + '->' + r.invoke, 'review']),
    )
    const archive = id === 'engineering' ? 'desk' : 'tracker'
    const room = id === 'engineering' ? 'desk' : 'team'
    const reads = ['repo.head.current', archive + '.queue.recent', room + '.channel.recent']
    hub.projects[id] = { root: id + '.json', policy: 'policy.json', routes, dualControl: true }
    hub.identities.operator.projects[id] = {
      permissions: grants,
      actions: [...reads, archive + '.queue.open', room + '.channel.post'],
    }
    hub.identities.planner.projects[id] = { permissions: ['catalog', 'plan', 'history', 'destroy'] }
    hub.identities.agent.projects[id] = { permissions: [], actions: reads }
    await write(path(id + '.json'), validateManifest(blueprint))
  }
  await add('project', root)
  if (local) await add('engineering', await read(asset('blueprints/engineering.json')))
  if (!file) {
    const company = await read(asset('blueprints/enterprise.json'))
    await release(company)
    await write(path('enterprise.json'), company)
    hub.projects.enterprise = {
      root: 'enterprise.json',
      policy: 'policy.json',
      dualControl: true,
      routes: {
        'engineering/repo.head.changed->engineering/desk.queue.open': 'review',
        'engineering/desk.queue.created->engineering/desk.channel.post': 'review',
      },
    }
    const reads = [
      'engineering.head.current',
      'engineering.queue.recent',
      'engineering.channel.recent',
      'office.overview.read',
    ]
    hub.identities.operator.projects.enterprise = {
      permissions: grants,
      actions: [...reads, 'engineering/desk.queue.open', 'engineering/desk.channel.post'],
    }
    hub.identities.agent.projects.enterprise = { permissions: [], actions: reads }
    hub.identities.planner.projects.enterprise = hub.identities.planner.projects.project
    Object.assign(hub.projects, prior.projects)
    for (const [id, account] of Object.entries(hub.identities))
      Object.assign(account.projects, prior.identities[id].projects)
  }
  await write(path('registry.json'), registry)
  await write(path('policy.json'), validatePolicy(operator))
  await write(path('publisher/policy.json'), validatePolicy(worker))
  await write(path('hub.json'), hub)
  await write(path('stores.json'), { control: 'control', workloads: 'workloads' })
  await write(path('projects.json'), { version: 1, demo: !file })
  return stack
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [folder, settings, port] = process.argv.slice(2)
  if (folder === '--demo') {
    const dir = resolve('.orgkit/projects')
    const installed = await optional(resolve(dir, 'projects.json'), null)
    if (!installed) await projects(dir)
    else ensure(installed.version === 1 && installed.demo, 'Use a separate demo directory')
    await team(dir)
  } else {
    ensure(folder, 'Use setup.mjs <new-directory> [connections.json] [first-port]')
    const stack = await projects(folder, settings, port)
    console.log('Project hub ready on port ' + stack.port + '. Review both policies before launching.')
  }
}
