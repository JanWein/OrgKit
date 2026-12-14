// SPDX-License-Identifier: MIT
// Issue two local roots for one fixed set of destinations. No deployments or
// upstream requests are made during setup.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { designBlueprint } from '../../core/closure.js'
import { ensure, read, write } from '../../core/io.js'
import { openCatalog, publish } from '../../core/registry.js'
import { validateManifest, validatePolicy } from '../../core/schema.js'
import { portfolioConfig } from './portfolio-config.mjs'
import { designs } from './portfolio-design.mjs'
import { projectPortfolio } from './portfolio.mjs'

const subsetError = 'Choose distinct initial team IDs covering at least one but not all configured teams'
const fullRef = 'forge/live-portfolio@1.0.0'
const firstRef = 'forge/live-portfolio@0.9.0'

export async function stagedPortfolio(directory, file, initial, port = 4344) {
  ensure(
    typeof directory === 'string' &&
      directory.trim() &&
      !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(directory),
    'Use a new local portfolio directory',
  )
  const { teams } = await portfolioConfig(file)
  ensure(Array.isArray(initial) && initial.length > 0 && initial.length < teams.length, subsetError)
  const ids = [...initial]
  const subset = teams.filter(({ id }) => ids.includes(id))
  ensure(subset.length === ids.length, subsetError)

  // Keep the worker, routes, identities and Outbox from the normal full setup.
  const stack = await projectPortfolio(directory, file, port)
  const path = (name) => resolve(stack.base, name)
  const catalog = await openCatalog(path('catalog/policy.json'))
  const full = catalog.packages.get(fullRef)
  ensure(
    isDeepStrictEqual(full.manifest.nodes, designs(teams).at(-1).nodes),
    'Team configuration changed during setup',
  )
  const draft = { ...designs(subset).at(-1), version: '0.9.0' }
  const { manifest } = designBlueprint(catalog, { root: draft })
  ensure(
    isDeepStrictEqual(
      manifest.metadata['orgkit.dependencies'],
      full.manifest.metadata['orgkit.dependencies'],
    ),
    'Staged portfolio dependency pins differ',
  )
  const first = await publish(manifest, path('catalog/registries/forge'), path('catalog/forge.key'))
  for (const name of ['catalog/policy.json', 'worker/policy.json', 'policy.json']) {
    const policy = await read(path(name))
    policy.sources.forge.snapshot[firstRef] = first.sha256
    await write(path(name), validatePolicy(policy))
  }

  const company = await read(path('company.json'))
  const active = validateManifest({
    ...company,
    nodes: { projects: { use: firstRef } },
    provides: manifest.provides,
    exports: Object.fromEntries(ids.map((id) => [id, 'projects.' + id])),
  })
  await write(path('next-company.json'), company)
  await write(path('company.json'), active)
  // An auditor supplies independently approved team destinations separately.
  const targets = {
    publisher: stack.publisher,
    initial: ids,
    versions: { '0.9.0': first.sha256, '1.0.0': full.sha256 },
  }
  await write(path('staged-targets.json'), targets)
  return { ...stack, targets }
}

const usage = [
  'node examples/projects/staged-portfolio.mjs NEW_DIRECTORY CONFIG ID... [--port NUMBER]',
  subsetError + '. Use a new private directory and a port from 1024 to 65533.',
  'Review company.json first and next-company.json for expansion. Setup deploys neither.',
  'Supply independently approved teams for the audit. staged-targets.json contains only release pins and initial IDs.',
].join('\n')

async function main() {
  const {
    positionals: [directory, file, ...initial],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: { help: { type: 'boolean' }, port: { type: 'string', multiple: true } },
  })
  if (values.help) return console.log(usage)
  const { port: ports = [] } = values
  const [port = '4344'] = ports
  ensure(directory && file && initial.length && ports.length <= 1 && /^[1-9]\d{3,4}$/.test(port), usage)
  const created = await stagedPortfolio(directory, file, initial, Number(port))
  console.log(
    JSON.stringify(
      {
        projects: created.projects,
        port: created.port,
        ...created.targets,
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
  } catch {
    // Native errors and argument diagnostics can include private paths.
    console.error(
      'Could not prepare the staged portfolio. Check the configuration and credential files.\n' + usage,
    )
    process.exitCode = 1
  }
}
