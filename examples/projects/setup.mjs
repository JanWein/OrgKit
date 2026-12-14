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
import { treeDigest } from '../../core/artifacts.js'

const asset = (path) => new URL('./' + path, import.meta.url)
const types = {
  git: ['revision', 'current'],
  'git-cursor': ['revision', 'current'],
  gitea: ['revision', 'current'],
  tickets: ['queue', 'recent', 'open'],
  'gitea-issues': ['queue', 'recent', 'open'],
  'gitea-status': ['commit-status', 'current'],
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
    if (name === 'layout') {
      ensure(['project', 'engineering'].includes(value), 'Choose project or engineering layout')
      continue
    }
    if (name === 'ordered') {
      ensure(
        typeof value === 'boolean' &&
          (!value || (values.checkout && !values.gitea && !values.commitStatus)),
        'Ordered Git requires an explicit local checkout and a boolean ordered flag',
      )
      continue
    }
    if (name === 'commitStatus') {
      ensure(
        values.gitea &&
          value &&
          Object.keys(value).every((key) => ['context', 'creator', 'credentialFile'].includes(key)) &&
          typeof value.context === 'string' &&
          /^[\x20-\x7e]{1,100}$/.test(value.context) &&
          value.context === value.context.trim() &&
          typeof value.creator === 'string' &&
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value.creator) &&
          typeof value.credentialFile === 'string' &&
          value.credentialFile.trim(),
        'Commit status requires Gitea, an exact context, creator and separate read credential',
      )
      value.credentialFile = resolve(dirname(file), value.credentialFile)
      ensure((await stat(value.credentialFile)).isFile(), 'Missing status credential file')
      continue
    }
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
  if (values.commitStatus) {
    const identity = (entry) => stat(entry.credentialFile, { bigint: true })
    const reader = await identity(values.commitStatus)
    const writer = await identity(values.gitea)
    ensure(
      reader.dev !== writer.dev || reader.ino !== writer.ino,
      'Use a separate read credential for commit status',
    )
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
  const repo = options.gitea ? 'gitea' : options.ordered ? 'git-cursor' : 'git'
  const tracker = options.gitea ? 'gitea-issues' : 'tickets'
  const channel = options.matrix ? 'matrix' : 'channel-log'
  const selected = new Set([repo, tracker, channel])
  if (options.commitStatus) selected.add('gitea-status')
  if (!options.gitea) {
    const checkout = options.checkout || exampleRepo(path('sample-git'))
    await writeFile(path('checkout.path'), checkout, { flag: 'wx', mode: 0o600 })
  }
  const entry = asset('provider.mjs')
  const sha256 = sha(await readFile(entry))
  await copyFile(entry, path('publisher/project.mjs'))
  // Only the worker gets the checkout path. Bind the selected reader's bytes on both sides.
  let reader
  if (options.ordered) {
    const code = await readFile(asset('../git-cursor/provider.mjs'))
    await writeFile(path('publisher/cursor.mjs'), code, { flag: 'wx', mode: 0o600 })
    reader = {
      file: 'cursor.mjs',
      sha256: sha(code),
      secretFiles: { REPOSITORY: '../checkout.path' },
    }
  }
  if (options.commitStatus) {
    const { context, creator } = options.commitStatus
    const code = await readFile(asset('status/provider.mjs'))
    // Keep the operator's CI choice in the reviewed bundle, outside editable inputs.
    const folder = path('publisher/check')
    await write(resolve(folder, 'rule.json'), { context, creator })
    await writeFile(resolve(folder, 'provider.mjs'), code, { flag: 'wx', mode: 0o600 })
    reader = {
      file: 'check/provider.mjs',
      sha256: sha(code),
      inventory: await treeDigest(folder),
      inventoryRoot: 'check',
      secretFiles: { TOKEN: options.commitStatus.credentialFile },
    }
  }
  async function release(m) {
    const id = m.name.split('/')[1]
    if (m.kind === 'Component' && !selected.has(id)) return
    const signed = await publish(m, path('publisher/registries/forge'), privateKey)
    if (m.kind !== 'Component') return
    const [cap, readOp, writeOp] = types[id]
    const key = 'forge/' + cap + '#'
    const source = id.startsWith('gitea') ? options.gitea : id === 'matrix' ? options.matrix : null
    const dedicated = id === 'git-cursor' || id === 'gitea-status'
    const shared = {
      sha256: dedicated ? reader.sha256 : sha256,
      ...(id === 'git-cursor' && { checkpointSources: [m.name] }),
      packages: [m.name],
      releases: [signed.sha256],
      flows: [...new Set(Object.values(m.requires || {}))],
      actions: [key + readOp, ...(writeOp ? [key + writeOp] : [])],
      readOnly: [key + readOp],
      durableApply: [m.name],
      ...(source && { destination: source.url }),
    }
    const grant = {
      ...shared,
      file: 'project.mjs',
      runner: 'node',
      ...(source && id !== 'gitea-status' && { secretFiles: { TOKEN: source.credentialFile } }),
      ...(id === 'git' && { secretFiles: { REPOSITORY: '../checkout.path' } }),
      ...(dedicated && reader),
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
  if (options.ordered) await release(await read(asset('../git-cursor/git.json')))
  // Explicit choices provision exactly one project. Legacy local stacks still
  // include both demo views with their original signed manifests.
  const layout = options.layout ?? 'project'
  const nested = layout === 'engineering'
  const local = !options.gitea && !options.matrix
  const demoViews = local && !options.layout && !options.ordered
  const template = (name) => read(asset('blueprints/' + name + '.json'))
  if (demoViews) {
    for (const id of ['triage', 'engineering', 'project']) await release(await template(id))
  }
  const root = await template(layout)
  root.nodes.repo.use = 'forge/' + repo + '@1.0.0'
  const desk = nested ? await template('triage') : root
  desk.nodes.tracker.use = 'forge/' + tracker + '@1.0.0'
  desk.nodes.team.use = 'forge/' + channel + '@1.0.0'
  if (nested) {
    if (!local) desk.name = 'forge/desk-' + tracker + '-' + channel
    await release(desk)
    root.nodes.desk.use = desk.name + '@' + desk.version
  } else {
    root.metadata['orgkit.domains'] = await read(asset('domains.json'))
  }
  if (options.ordered) {
    root.title = 'Ordered Git reviews'
    root.description = 'Review the initial commit, then one first-parent commit at a time.'
  }
  if (options.commitStatus) {
    await release(await read(asset('status/commit-status.json')))
    await release(await read(asset('status/gitea-status.json')))
    root.nodes.check = { use: 'forge/gitea-status@1.0.0', bindings: { head: 'repo.head' } }
    root.workflows.review.on = 'check.result.passed'
    root.provides.result = 'forge/commit-status@1.0.0'
    root.exports.result = 'check.result'
    root.title = 'Project delivery after CI'
    root.description = 'Check the observed commit before requesting a ticket and team notice.'
  }
  if (options.layout || options.ordered) {
    const source = options.commitStatus ? 'gitea-ci' : repo
    root.name = 'forge/' + layout + '-' + source + '-' + channel
    await release(root)
  }
  if (!nested) root.name = 'workspace/project'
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
    if (options.commitStatus) reads.push('check.result.current')
    hub.projects[id] = {
      root: id + '.json',
      policy: 'policy.json',
      routes,
      dualControl: true,
      ...((options.layout || options.ordered) && { protectDeliveries: true }),
    }
    hub.identities.operator.projects[id] = {
      permissions: grants,
      actions: [...reads, archive + '.queue.open', room + '.channel.post'],
    }
    hub.identities.planner.projects[id] = { permissions: ['catalog', 'plan', 'history', 'destroy'] }
    hub.identities.agent.projects[id] = { permissions: [], actions: reads }
    await write(path(id + '.json'), validateManifest(blueprint))
  }
  await add(layout, root)
  if (demoViews) await add('engineering', await template('engineering'))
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
