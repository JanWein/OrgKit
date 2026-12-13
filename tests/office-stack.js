import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { read, write } from '../core/io.js'
import { worker } from '../core/worker.js'
import { registry } from '../core/distribution.js'
import { hub } from '../core/hub.js'
import { client } from '../core/client.js'
import { office } from '../examples/office/setup.mjs'

export async function launchOffice(dir, file, setup = office) {
  const { variables } = await setup(dir, file)
  const servers = []
  const original = new Map(variables.map((v) => [v, process.env[v]]))
  const close = async () => {
    for (const s of servers.reverse()) await new Promise((ok) => s.close(ok))
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  async function start(name, run) {
    const path = resolve(dir, name + '.json')
    await write(path, { ...(await read(path)), port: 0 })
    const server = await run(path)
    servers.push(server)
    return 'http://127.0.0.1:' + server.address().port
  }
  try {
    for (const v of variables) process.env[v] = randomBytes(32).toString('hex')
    const source = await start('registry', registry)
    const executor = await start('worker', worker)
    const path = resolve(dir, 'policy.json')
    const policy = await read(path)
    for (const [ns, s] of Object.entries(policy.sources)) s.location = source + '/' + ns
    for (const p of Object.values(policy.providers)) p.endpoint = executor + '/v1/execute'
    await write(path, policy)
    const url = await start('hub', hub)
    const api = (role, project = 'company') => client(url, project, 'ORGKIT_' + role.toUpperCase())
    async function apply(project, root) {
      const { review } = await api('planner', project)(
        'plan',
        root ? { root, propose: true } : { destroy: true, propose: true },
      )
      return api('operator', project)('apply', { review, confirm: project })
    }
    return { api, url, apply, close }
  } catch (e) {
    await close()
    throw e
  }
}
