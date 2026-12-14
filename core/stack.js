import { mkdir, copyFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { ensure, optional, read, write } from './io.js'
import { examples, demo } from './setup.js'
import { registry } from './distribution.js'
import { worker } from './worker.js'
import { hub } from './hub.js'

const variables = ['ORGKIT_OPERATOR', 'ORGKIT_PLANNER', 'ORGKIT_AGENT', 'ORGKIT_WORKER', 'ORGKIT_READER']
export async function stackDirectory(path, port = 4320) {
  ensure(
    path && Number.isInteger(port) && port >= 1024 && port < 65534,
    'Specify a new directory and an unprivileged port below 65534',
  )
  const base = resolve(path)
  await mkdir(dirname(base), { recursive: true, mode: 0o700 })
  await mkdir(base, { mode: 0o700 })
  return { base, port, variables: [...variables] }
}

export async function initStack(path, port = 4320) {
  const { base } = await stackDirectory(path, port)
  await writeFile(resolve(base, '.gitignore'), 'publisher/keys/*.key\ncontrol/\nworkloads/\n.env\n')
  const pub = await demo(resolve(base, 'publisher'))
  const policy = await read(pub.policy)
  const namespaces = {}
  for (const [name, source] of Object.entries(policy.sources)) {
    source.publicKey = 'publisher/' + source.publicKey
    source.location = 'http://127.0.0.1:' + (port + 2) + '/' + name
    if (name === 'north') source.tokenEnv = 'ORGKIT_READER'
    namespaces[name] = {
      publicKey: source.publicKey,
      ...(source.tokenEnv ? { readTokenEnv: source.tokenEnv } : { public: true }),
    }
  }
  await write(resolve(base, 'registry.json'), {
    apiVersion: 'orgkit/registry-v1',
    port: port + 2,
    storage: 'publisher/registries',
    namespaces,
  })
  await write(resolve(base, 'worker.json'), {
    apiVersion: 'orgkit/worker-v1',
    port: port + 1,
    storage: 'workloads',
    clients: { sales: { tokenEnv: 'ORGKIT_WORKER', policy: 'publisher/policy.json' } },
  })
  for (const grant of Object.values(policy.providers)) {
    delete grant.file
    Object.assign(grant, {
      runner: 'remote',
      endpoint: 'http://127.0.0.1:' + (port + 1) + '/v1/execute',
      tokenEnv: 'ORGKIT_WORKER',
    })
  }
  await write(resolve(base, 'policy.json'), policy)
  await copyFile(resolve(examples, 'team.json'), resolve(base, 'sales.json'))
  const owner = {
    permissions: [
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
      'write',
      'reconcile',
      'history',
    ],
    actions: ['sales.contacts.search', 'export.file.summary', 'inbox.queue.open'],
  }
  const planner = { permissions: ['catalog', 'plan', 'history'] }
  const agent = { permissions: ['catalog', 'plan', 'status'], actions: ['export.file.summary'] }
  await write(resolve(base, 'hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    port,
    projects: {
      sales: {
        policy: 'policy.json',
        root: 'sales.json',
        reconcileSeconds: 60,
        deliverySeconds: 5,
        protectDeliveries: true,
        routes: { 'export.file.exported->inbox.queue.open': 'review' },
      },
    },
    identities: {
      operator: { tokenEnv: 'ORGKIT_OPERATOR', projects: { sales: owner } },
      planner: { tokenEnv: 'ORGKIT_PLANNER', projects: { sales: planner } },
      agent: { tokenEnv: 'ORGKIT_AGENT', projects: { sales: agent } },
    },
  })
  return { base, port, variables }
}

// Convenience launcher for the isolated loopback demo. Running the three
// individual commands allows each service to have its own OS identity and host.
export async function team(path, port) {
  const base = resolve(path)
  if (!(await optional(resolve(base, 'hub.json'), null))) await initStack(path, port)
  const configs = await Promise.all(
    ['registry', 'worker', 'hub'].map((name) => read(resolve(base, name + '.json'))),
  )
  ensure(
    configs.every((c) => !c.host || c.host === '127.0.0.1') && configs.every((c) => !c.tls),
    'Team demo requires loopback services',
  )
  const generated = new Set()
  for (const v of variables)
    if (!process.env[v]) {
      generated.add(v)
      process.env[v] = randomBytes(32).toString('base64url')
    }
  const servers = []
  try {
    servers.push(await registry(resolve(base, 'registry.json')))
    servers.push(await worker(resolve(base, 'worker.json')))
    servers.push(await hub(resolve(base, 'hub.json')))
    console.log('OrgKit Hub is running at http://127.0.0.1:' + servers[2].address().port)
    for (const v of variables.slice(0, 3))
      console.log(v + ' ' + (generated.has(v) ? process.env[v] : '(using configured token)'))
  } catch (e) {
    for (const server of servers) server.close()
    throw e
  }
}
