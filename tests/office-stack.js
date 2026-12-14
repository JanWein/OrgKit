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
  const stop = async () => {
    while (servers.length) await new Promise((ok) => servers.pop().server.close(ok))
  }
  const close = async () => {
    await stop()
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  async function start(name, run) {
    const path = resolve(dir, name + '.json')
    await write(path, { ...(await read(path)), port: 0 })
    const server = await run(path)
    servers.push({ path, run, server })
    return 'http://127.0.0.1:' + server.address().port
  }
  // Persist the test ports chosen by the OS so a restart uses the same
  // registry and execution pins. The callback sees no live storage writers.
  async function whileStopped(check) {
    const saved = [...servers]
    for (const { path, server } of saved)
      await write(path, { ...(await read(path)), port: server.address().port })
    await stop()
    const result = await check()
    for (const { path, run } of saved) servers.push({ path, run, server: await run(path) })
    return result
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
    return { api, url, apply, close, whileStopped }
  } catch (e) {
    await close()
    throw e
  }
}
