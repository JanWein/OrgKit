#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { dirname, resolve } from 'node:path'
import { ensure, pretty, read, write, sha } from '../core/io.js'
import { readFile } from 'node:fs/promises'
import { validateManifest, validatePolicy } from '../core/schema.js'
import { openCatalog, keygen, publish } from '../core/registry.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { demo, examples, scaffold } from '../core/setup.js'
import { serve } from '../core/studio.js'
import { registry, publishAdapter, fetchAdapter } from '../core/distribution.js'
import { worker } from '../core/worker.js'
import { client } from '../core/client.js'

const help = `OrgKit • Enterprise as Code
  orgkit demo                              initialize three local demo registries
  orgkit studio [blueprint.json]           local visual builder (--port 4317)
  orgkit create <publisher/name> <dir>     standalone signed starter project
  orgkit check <manifest.json>             validate shape & data schemas
  orgkit verify <blueprint> --state <new-dir> [--cases <actions.json>]   exercise test lifecycle
  orgkit hash <file>                       SHA-256 for an operator policy
  orgkit keygen <prefix>                   create .pub and .key files
  orgkit registry <config.json>            serve signed public/private namespaces
  orgkit worker <config.json>              run approved adapters on a separate host
  orgkit hub <config.json>                 run authenticated projects and Studio
  orgkit init-stack <dir> [--port 4320]    generate registry, worker and Hub configs
  orgkit team <dir> [--port 4320]          start the local three-service demo
  orgkit api <operation> [body.json] --url <hub> --project <id> [--token-env <var>]
  orgkit mcp --url <hub> --project <id> [--token-env <var>]  start agent bridge
  orgkit publish <manifest> <dir-or-url> --key <private.key> [--token-env <var>]
  orgkit adapter <name> <version> <file> <dir-or-url> --key <private.key> [--token-env <var>]
  orgkit fetch-adapter <name@version> <new-file>     stage verified code for review
  orgkit catalog [search]                  verified packages and capabilities
  orgkit plan <blueprint>                  resolve, validate and preview
  orgkit lock <blueprint> <lock.json>      pin root, releases and adapters
  orgkit apply <blueprint> [--prune]       reconcile, optionally remove old resources
  orgkit status                            probe resources
  orgkit actions                           discover authorized actions and schemas
  orgkit events [cursor]                   read the next page of deployment events
  orgkit invoke <id> <port> <action> <input.json>
  orgkit destroy --yes                     decommission in reverse order

Options: --policy <file> (default .orgkit/policy.json)
         --state <dir>   (default deployment/ beside policy)
         --input <file>  root inputs for plan, lock, apply
         --locked <file> require a matching lock on plan or apply
`
async function main() {
  const {
    values: v,
    positionals: [cmd, a, b, c, d],
  } = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        [
          'port',
          'key',
          'policy',
          'state',
          'input',
          'locked',
          'token-env',
          'url',
          'project',
          'cases',
        ].map((k) => [k, { type: 'string' }]),
      ),
      yes: { type: 'boolean' },
      prune: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (!cmd || v.help || cmd === 'help') {
    console.log(help)
    return
  }
  switch (cmd) {
    case 'init-stack':
    case 'team': {
      const { initStack, team } = await import('../core/stack.js')
      return (cmd === 'team' ? team : initStack)(a, Number(v.port || 4320))
    }
    case 'api':
      return client(v.url, v.project, v['token-env'])(a, b ? await read(b) : undefined)
    case 'mcp': {
      const { bridge } = await import('../core/mcp.js')
      await bridge(client(v.url, v.project, v['token-env']), v.project)
      return
    }
    case 'demo':
      return demo(resolve('.orgkit'))
    case 'check':
      return { valid: true, manifest: validateManifest(await read(a)) }
    case 'keygen':
      return keygen(a)
    case 'create':
      return scaffold(a, b)
    case 'hash':
      return { sha256: sha(await readFile(a)) }
    case 'publish':
      ensure(a && b && v.key, 'Expected manifest, directory and --key path')
      return publish(await read(a), b, v.key, v['token-env'])
    case 'adapter':
      return publishAdapter(a, b, c, d, v.key, v['token-env'])
    case 'fetch-adapter':
      return fetchAdapter(v.policy || '.orgkit/policy.json', a, b)
    case 'hub': {
      const { hub } = await import('../core/hub.js')
      const server = await hub(a)
      console.log('OrgKit Hub listening on port ' + server.address().port)
      return
    }
    case 'worker':
    case 'registry': {
      const server = await (cmd === 'worker' ? worker(a) : registry(a))
      console.log('OrgKit ' + cmd + ' listening on port ' + server.address().port)
      return
    }
  }
  const policy = resolve(v.policy || '.orgkit/policy.json')
  if (cmd === 'verify') {
    const { verify } = await import('../core/conformance.js')
    return verify({
      policy,
      root: await read(a),
      directory: v.state,
      inputs: v.input ? await read(v.input) : {},
      cases: v.cases ? await read(v.cases) : [],
    })
  }
  const base = dirname(policy)
  const state = v.state || resolve(base, 'deployment')
  if (cmd === 'studio') {
    if (!v.policy) await demo(base)
    const port = Number(v.port || 4317)
    ensure(Number.isInteger(port) && port > 0 && port < 65536, 'Invalid port')
    const server = await serve({ policy, state, root: a || resolve(examples, 'onboarding.json'), port })
    console.log('OrgKit Studio is running at http://127.0.0.1:' + server.address().port)
    return
  }
  if (cmd === 'destroy' || cmd === 'status' || cmd === 'events') {
    const engine = runtime({ base, policy: validatePolicy(await read(policy)) }, state)
    if (cmd === 'events') return engine.events(Number(a || 0))
    if (cmd === 'destroy') {
      ensure(v.yes, 'Confirm destroy with --yes')
      return engine.destroy()
    }
    const status = await engine.status()
    if (status.some((r) => !r.healthy)) process.exitCode = 2
    return status
  }
  ensure(
    ['catalog', 'plan', 'apply', 'lock', 'invoke', 'actions'].includes(cmd),
    'Unknown command. Run orgkit --help',
  )
  const catalog = await openCatalog(policy)
  if (cmd === 'catalog')
    return [...catalog.packages.values()].filter(
      (p) => !a || JSON.stringify(p.manifest).toLowerCase().includes(a.toLowerCase()),
    )
  const engine = runtime(catalog, state)
  if (cmd === 'actions') return engine.actions()
  if (cmd === 'invoke') return engine.invoke(a, b, c, await read(d))
  const plan = await compose(
    catalog,
    await read(a),
    v.input ? await read(v.input) : {},
    v.locked ? await read(v.locked) : undefined,
  )
  if (cmd === 'lock') {
    ensure(b, 'Specify lock output path')
    await write(b, plan.lock)
    return plan.lock
  }
  if (cmd === 'plan') return engine.plan(plan)
  return engine.apply(plan, { prune: v.prune })
}
try {
  const result = await main()
  if (result !== undefined) process.stdout.write(pretty(result))
} catch (e) {
  console.error('OrgKit: ' + e.message)
  process.exitCode = 1
}
