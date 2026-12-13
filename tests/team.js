import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { write } from '../core/io.js'
import { examples, demo } from '../core/setup.js'
import { hub } from '../core/hub.js'
import { client } from '../core/client.js'

export const permissions = [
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
]
export async function launch(base, options = {}) {
  const { policy } = await demo(resolve(base, 'demo'))
  const project = { root: resolve(examples, 'team.json'), policy, trustedLocal: true, ...options }
  const keys = {}
  const identities = {}
  for (const [id, grants] of Object.entries({
    owner: {
      permissions,
      actions: ['sales/crm.contacts.search', 'export.file.summary', 'inbox.queue.open'],
    },
    planner: { permissions: ['catalog', 'plan', 'history'] },
    agent: { permissions: ['catalog', 'plan', 'status'], actions: ['export.file.summary'] },
  })) {
    const tokenEnv = 'ORGKIT_TEST_' + randomBytes(8).toString('hex')
    process.env[tokenEnv] = randomBytes(32).toString('hex')
    keys[id] = tokenEnv
    identities[id] = { tokenEnv, projects: { sales: grants } }
  }
  const file = resolve(base, 'hub.json')
  await write(file, {
    apiVersion: 'orgkit/hub-v1',
    storage: 'control',
    projects: { sales: project, other: project },
    identities,
  })
  const server = await hub(file)
  const url = 'http://127.0.0.1:' + server.address().port
  return {
    file,
    server,
    url,
    keys,
    ...Object.fromEntries(Object.entries(keys).map(([id, k]) => [id, client(url, 'sales', k)])),
    async close() {
      for (const key of Object.values(keys)) delete process.env[key]
      if (server.listening) await new Promise((ok) => server.close(ok))
    },
  }
}
