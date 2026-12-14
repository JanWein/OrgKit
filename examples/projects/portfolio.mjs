// SPDX-License-Identifier: MIT
// Create a private three-service stack. No upstream calls occur during setup.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { stackDirectory } from '../../core/stack.js'
import { connectionPins } from '../../core/connections.js'
import { ensure, sha, write } from '../../core/io.js'
import { validateManifest, validatePolicy } from '../../core/schema.js'
import { treeDigest } from '../../core/artifacts.js'
import { initialTeams, portfolioConfig } from './portfolio-config.mjs'
import { portfolioOutbox, portfolioRelease } from './portfolio-release.mjs'

const prefix = (id) => 'projects/' + id
const providers = [
  ['gitea', 'repo', 'revision', 'current'],
  ['gitea-status', 'check', 'commit-status', 'current'],
  ['gitea-issues', 'desk/tracker', 'queue', 'recent', 'open'],
  ['matrix', 'desk/team', 'channel', 'recent', 'post'],
]

async function adapters(base, teams) {
  const local = resolve(base, 'worker')
  await mkdir(local, { mode: 0o700 })
  const checks = {},
    issues = {}
  for (const {
    id,
    project,
    gitea,
    commitStatus: { context, creator },
  } of teams) {
    const rule = { context, creator }
    checks[prefix(id) + '/check'] = rule
    issues[prefix(id) + '/desk/tracker'] = { ...rule, project, destination: gitea.url }
  }
  await write(resolve(local, 'check/rule.json'), { rules: checks })
  await write(resolve(local, 'issues/rule.json'), { rules: issues })
  await mkdir(resolve(local, 'issues/status'), { mode: 0o700 })
  const copy = async (bytes, file) => {
    await writeFile(resolve(local, file), bytes, { flag: 'wx', mode: 0o600 })
    return { file, sha256: sha(bytes) }
  }
  const pin = async (entry, inventoryRoot) => ({
    ...entry,
    inventoryRoot,
    inventory: await treeDigest(resolve(local, inventoryRoot)),
  })
  const source = (path) => readFile(new URL(path, import.meta.url))
  const project = await source('./provider.mjs')
  const monitor = await source('./status/provider.mjs')
  await copy(await source('../../sdk/provider.mjs'), 'issues/sdk.mjs')
  await copy(monitor, 'issues/status/provider.mjs')
  const writer = await copy(await source('./checked-issues.mjs'), 'issues/checked-issues.mjs')
  const reader = await copy(project, 'projects.mjs')
  return {
    gitea: reader,
    matrix: reader,
    'gitea-status': await pin(await copy(monitor, 'check/provider.mjs'), 'check'),
    'gitea-issues': await pin(writer, 'issues'),
  }
}

function bind(teams, slug, path) {
  const connections = {}
  for (const { id, gitea, commitStatus, matrix } of teams) {
    // The Git and status readers never get the issue writer's token.
    const chat = slug === 'matrix'
    const account = chat ? matrix : slug === 'gitea-issues' ? gitea : commitStatus
    connections[prefix(id) + '/' + path] = {
      package: 'forge/' + slug,
      destination: chat ? matrix.url : gitea.url,
      secretFiles: { TOKEN: account.credentialFile },
    }
  }
  return connections
}

async function policies({ base, port }, source, teams) {
  const programs = await adapters(base, teams)
  const worker = { sources: { forge: source }, providers: {} }
  const hub = {
    sources: {
      forge: {
        ...source,
        location: 'http://127.0.0.1:' + (port + 2) + '/forge',
        tokenEnv: 'ORGKIT_READER',
      },
    },
    providers: {},
  }
  for (const [slug, path, contract, get, send] of providers) {
    const name = 'forge/' + slug
    const action = (operation) => 'forge/' + contract + '#' + operation
    const flows =
      slug === 'gitea' ? [] : [slug === 'matrix' ? 'forge/queue@1.0.0' : 'forge/revision@1.0.0']
    const shared = {
      packages: [name],
      releases: [source.snapshot[name + '@1.0.0']],
      flows,
      actions: send ? [action(get), action(send)] : [action(get)],
      readOnly: [action(get)],
      durableApply: [name],
    }
    const program = programs[slug]
    worker.providers[name] = {
      ...shared,
      ...program,
      runner: 'node',
      connections: bind(teams, slug, path),
    }
    hub.providers[name] = {
      ...shared,
      runner: 'remote',
      sha256: program.sha256,
      endpoint: 'http://127.0.0.1:' + (port + 1) + '/v1/execute',
      tokenEnv: 'ORGKIT_WORKER',
    }
  }
  const local = resolve(base, 'worker')
  await write(resolve(local, 'policy.json'), validatePolicy(worker))
  for (const [name, pins] of Object.entries(connectionPins(local, worker).providers))
    Object.assign(hub.providers[name], pins)
  await write(resolve(base, 'policy.json'), validatePolicy(hub))
}

function workspace(teams, port) {
  const reads = [],
    actions = [],
    routes = {}
  for (const { id } of teams) {
    const path = prefix(id)
    const issue = path + '/desk.queue.open',
      post = path + '/desk.channel.post'
    routes[path + '/check.result.passed->' + issue] = 'review'
    routes[path + '/desk.queue.created->' + post] = 'review'
    reads.push(
      ...['head.current', 'result.current', 'queue.recent', 'channel.recent'].map((k) => path + '.' + k),
    )
    actions.push(issue, post)
  }
  const identity = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { portfolio: { permissions, actions } },
  })
  return {
    apiVersion: 'orgkit/hub-v1',
    port,
    storage: 'control',
    projects: { portfolio: { policy: 'policy.json', root: 'company.json', dualControl: true, routes } },
    identities: {
      planner: identity('ORGKIT_PLANNER', ['catalog', 'plan', 'history', 'destroy']),
      operator: identity(
        'ORGKIT_OPERATOR',
        [
          'catalog',
          'plan',
          'deploy',
          'prune',
          'destroy',
          'status',
          'events',
          'audit',
          'metrics',
          'deliveries',
          'reconcile',
          'history',
        ],
        [...reads, ...actions],
      ),
      agent: identity('ORGKIT_AGENT', [], reads),
    },
  }
}

export async function projectPortfolio(directory, file, port = 4344, transfer, stages) {
  const { teams } = await portfolioConfig(file)
  if (stages) initialTeams(teams, stages.initial)
  const stack = await stackDirectory(directory, port)
  const path = (name) => resolve(stack.base, name)
  await writeFile(path('.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  const release = await portfolioRelease(path('catalog'), teams, transfer, stages?.initial)
  const { source, sha256, publisher, root, first, targets, initialSha256 } = release
  const company = (blueprint, ids) =>
    validateManifest({
      apiVersion: 'orgkit/v1',
      kind: 'Blueprint',
      name: 'recipient/company',
      version: '1.0.0',
      title: 'IT and project delivery',
      icon: 'layers',
      nodes: { projects: { use: blueprint.name + '@' + blueprint.version } },
      provides: blueprint.provides,
      exports: Object.fromEntries(ids.map((id) => [id, 'projects.' + id])),
    })
  const full = company(
    root,
    teams.map(({ id }) => id),
  )
  const active = first ? company(first, targets.initial) : full
  // Both stages have been checked before any adapter configuration is written.
  await portfolioOutbox(path('Outbox'), release)
  await policies(stack, source, teams)
  await write(path('registry.json'), {
    apiVersion: 'orgkit/registry-v1',
    port: port + 2,
    storage: dirname(source.location),
    namespaces: { forge: { publicKey: source.publicKey, readTokenEnv: 'ORGKIT_READER' } },
  })
  await write(path('worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    port: port + 1,
    storage: 'workloads',
    clients: { portfolio: { tokenEnv: 'ORGKIT_WORKER', policy: 'worker/policy.json' } },
  })
  if (first) {
    await write(path('next-company.json'), full)
    await write(path('staged-targets.json'), targets)
  }
  await write(path('company.json'), active)
  await write(path('hub.json'), workspace(teams, port))
  await write(path('stores.json'), { control: 'control', workloads: 'workloads' })
  return {
    ...stack,
    sha256,
    publisher,
    projects: teams.length,
    ...(first ? { targets, initialSha256 } : {}),
  }
}

async function main() {
  const {
    positionals: [cmd, dir, file, ...rest],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', default: '4344' },
      from: { type: 'string' },
      sha256: { type: 'string' },
      publisher: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  const usage = [
    'node examples/projects/portfolio.mjs init NEW_DIR CONNECTIONS.json [--port 4344]',
    'node examples/projects/portfolio.mjs adopt NEW_DIR CONNECTIONS.json --from OUTBOX --sha256 HASH --publisher FINGERPRINT [--port 4344]',
    'Review policy.json, worker/policy.json, worker/check/rule.json and worker/issues/rule.json before running node bin/orgkit.js team NEW_DIR.',
    'Keep the installation private. Only Outbox is for sharing. It includes project IDs and codes.',
  ].join('\n')
  if (values.help || !cmd) return console.log(usage)
  const { from, sha256, publisher } = values
  ensure(
    dir &&
      file &&
      !rest.length &&
      ((cmd === 'init' && [from, sha256, publisher].every((v) => v === undefined)) ||
        (cmd === 'adopt' &&
          from &&
          [sha256, publisher].every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)))),
    usage,
  )
  const transfer =
    cmd === 'adopt'
      ? {
          archive: resolve(from, 'blueprint.json'),
          publicKey: resolve(from, 'forge.pub'),
          sha256,
          publisher,
        }
      : undefined
  const created = await projectPortfolio(dir, file, Number(values.port), transfer)
  console.log(
    JSON.stringify(
      {
        projects: created.projects,
        port: created.port,
        sha256: created.sha256,
        publisher: created.publisher,
        deployed: false,
      },
      null,
      2,
    ),
  )
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main()
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
