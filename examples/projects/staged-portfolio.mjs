// SPDX-License-Identifier: MIT
// Issue locally or adopt two signed transfers. Setup does not contact the services.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { ensure } from '../../core/io.js'
import { subsetError } from './portfolio-config.mjs'
import { projectPortfolio } from './portfolio.mjs'

const local = (value) =>
  typeof value === 'string' && value.trim() && !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(value)

export async function stagedPortfolio(directory, file, initial, port = 4344, transfer) {
  ensure(local(directory), 'Use a new local portfolio directory')
  ensure(Array.isArray(initial), subsetError)
  return projectPortfolio(directory, file, port, transfer, { initial: [...initial] })
}

const usage = [
  'node examples/projects/staged-portfolio.mjs NEW_DIRECTORY CONFIG ID... [--port NUMBER]',
  'For adoption add --from OUTBOX --publisher HASH --sha256 HASH --initial-sha256 HASH [--initial FILE].',
  'Pin the publisher and both archive SHA-256 values independently. --initial replaces the initial.json path only.',
  subsetError + '. Use a new private directory and a port from 1024 to 65533.',
  'Review company.json first and next-company.json for expansion. Setup deploys neither.',
  'Supply independently approved teams for the audit. staged-targets.json contains only release pins and initial IDs.',
].join('\n')

const single = { type: 'string', multiple: true }
const pin = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function handoff(values) {
  const { from, initial, publisher, sha256, 'initial-sha256': initialSha256 } = values
  if ([from, initial, publisher, sha256, initialSha256].every((v) => v === undefined)) return undefined
  ensure(
    local(from) &&
      (initial === undefined || local(initial)) &&
      [publisher, sha256, initialSha256].every(pin),
    usage,
  )
  return {
    archive: resolve(from, 'blueprint.json'),
    publicKey: resolve(from, 'forge.pub'),
    initialArchive: initial === undefined ? resolve(from, 'initial.json') : resolve(initial),
    publisher,
    sha256,
    initialSha256,
  }
}

async function main() {
  const {
    positionals: [directory, file, ...initial],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      port: single,
      from: single,
      initial: single,
      publisher: single,
      sha256: single,
      'initial-sha256': single,
    },
  })
  if (values.help) return console.log(usage)
  const flags = Object.fromEntries(
    Object.entries(values).map(([key, list]) => {
      ensure(list.length === 1, usage)
      return [key, list[0]]
    }),
  )
  const port = flags.port ?? '4344'
  ensure(directory && file && initial.length && /^[1-9]\d{3,4}$/.test(port), usage)
  const created = await stagedPortfolio(directory, file, initial, Number(port), handoff(flags))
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
