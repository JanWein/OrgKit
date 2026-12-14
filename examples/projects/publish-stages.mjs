// SPDX-License-Identifier: MIT
// Produce two ordinary v1 transfers without a worker, token files or service configuration.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { ensure } from '../../core/io.js'
import { initialTeams, publicProjects, subsetError } from './portfolio-config.mjs'
import { portfolioOutbox, portfolioRelease } from './portfolio-release.mjs'

export async function publishStages(directory, file, initial) {
  ensure(
    typeof directory === 'string' &&
      directory.trim() &&
      !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(directory),
    'Use a new local portfolio directory',
  )
  const teams = await publicProjects(file)
  initialTeams(teams, initial)
  const ids = [...initial]
  const base = resolve(directory)
  await mkdir(dirname(base), { recursive: true, mode: 0o700 })
  await mkdir(base, { mode: 0o700 })
  await writeFile(resolve(base, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  const release = await portfolioRelease(resolve(base, 'catalog'), teams, undefined, ids)
  const transfer = await portfolioOutbox(resolve(base, 'Outbox'), release)
  const { publisher, sha256, initialSha256, targets } = release
  return { base, projects: teams.length, publisher, sha256, initialSha256, targets, transfer }
}

const usage = [
  'node examples/projects/publish-stages.mjs NEW_DIRECTORY PROJECTS.json ID...',
  'Give only team IDs and project codes in PROJECTS.json. ' + subsetError + '.',
  'Keep catalog/forge.key private. Share only Outbox. Confirm both archive digests and the publisher separately.',
].join('\n')

async function main() {
  const {
    positionals: [directory, file, ...initial],
    values,
  } = parseArgs({ allowPositionals: true, options: { help: { type: 'boolean' } } })
  if (values.help) return console.log(usage)
  const { projects, targets, sha256, initialSha256 } = await publishStages(directory, file, initial)
  console.log(JSON.stringify({ projects, ...targets, sha256, initialSha256, deployed: false }, null, 2))
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    await main()
  } catch {
    console.error(
      'Could not prepare the two signed transfers. Check the public team list and output directory.\n' +
        usage,
    )
    process.exitCode = 1
  }
}
