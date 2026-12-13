import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { demo, examples } from '../core/setup.js'
import { profile } from '../core/ecosystem.js'
import { market } from '../core/market.js'
import { registry } from '../core/distribution.js'
import { serve } from '../core/studio.js'
import { read, write } from '../core/io.js'

// Always use fresh demo-only signing keys. No website receives them.
export async function preview(port = 0, parent = tmpdir()) {
  const base = await mkdtemp(resolve(parent, 'orgkit-market-'))
  const file = (name) => resolve(base, name + '.json')
  const servers = []
  async function start(promise) {
    const server = await promise
    servers.push(server)
    return 'http://127.0.0.1:' + server.address().port
  }
  const close = async () => {
    for (const s of servers.reverse()) await new Promise((ok) => s.close(ok))
  }
  try {
    const { policy } = await demo(base)
    const config = await read(policy)
    const listings = {}
    for (const [namespace, src] of Object.entries(config.sources)) {
      await write(file(namespace), {
        apiVersion: 'orgkit/registry-v1',
        storage: 'registries',
        namespaces: { [namespace]: { public: true, publicKey: src.publicKey } },
      })
      src.location = (await start(registry(file(namespace)))) + '/' + namespace
      const details = file('details-' + namespace)
      await write(details, {
        namespace,
        owner: namespace + ' demo',
        license: 'MIT',
        location: src.location,
        expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        source: 'https://github.com/JanWein/OrgKit/tree/main/examples/packages/' + namespace,
      })
      listings[namespace] = await profile(
        policy,
        details,
        resolve(base, 'keys/' + namespace + '.key'),
        true,
      )
    }
    const indexes = {}
    for (const [name, names] of Object.entries({
      applications: ['atlas', 'north'],
      workflows: ['relay', 'north'],
    })) {
      await write(
        file(name),
        names.map((ns) => listings[ns]),
      )
      const configFile = file('market-' + name)
      await write(configFile, {
        apiVersion: 'orgkit/market-v1',
        storage: name + '.json',
        access: { public: true },
      })
      indexes[name] = { url: (await start(market(configFile))) + '/v1/profiles' }
    }
    await write(file('indexes'), { apiVersion: 'orgkit/indexes-v1', indexes })
    await write(file('consumer'), config)
    const url = await start(
      serve({
        policy: file('consumer'),
        state: resolve(base, 'state'),
        root: resolve(examples, 'onboarding.json'),
        indexes: file('indexes'),
        port,
      }),
    )
    return { base, url, indexes, close }
  } catch (error) {
    await close()
    throw error
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const demo = await preview(Number(process.argv[2] || 4357))
  console.log(
    'Open ' + demo.url + ' and choose 3 verified sources, then Compare independent publishers.',
  )
  console.log('Temporary demo folder', demo.base)
}
