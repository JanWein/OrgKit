// SPDX-License-Identifier: MIT
// Generate only the bundled, inert examples. Never auto-select external files
// or install keys into an operator's workspace.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ensure, sha } from '../../core/io.js'
import { serve } from '../../core/studio.js'
import { packBlueprint, packPart } from '../../core/transfer.js'
import { buildEditions } from './editions.mjs'

const project = 'engineering-gitea-ci-matrix'
const levels = [
  ['Team', 'forge/desk-gitea-issues-matrix', 1],
  ['Project', 'forge/' + project, 1],
  ['Division', 'departments/' + project, 0],
  ['Organization', 'organisations/' + project, 0],
]

export async function reviewDemo(directory) {
  const { policy } = await buildEditions(directory)
  const editionSamples = []
  const checksums = []
  for (const [level, name, first] of levels) {
    const pack = level === 'Team' ? packPart : packBlueprint
    async function sample(minor) {
      const version = '1.' + minor + '.0'
      const ref = name + '@' + version
      const filename = level.toLowerCase() + '-' + version + '.orgkit.json'
      const file = join(directory, filename)
      const preview = await pack(policy, ref, file)
      await pack(policy, ref, file, [], preview.review)
      const bytes = await readFile(file)
      ensure(sha(bytes) === preview.sha256, 'Generated sample changed')
      checksums.push(preview.sha256 + '  ' + filename)
      return { name: filename, sha256: preview.sha256, base64: bytes.toString('base64') }
    }
    editionSamples.push({ level, previous: await sample(first), candidate: await sample(first + 2) })
  }
  await writeFile(join(directory, 'SHA256SUMS.txt'), checksums.join('\n') + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
  return serve({ transferPolicy: policy, editionSamples })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [directory, ...more] = process.argv.slice(2)
  ensure(
    directory?.trim() && !directory.startsWith('-') && !more.length,
    'Usage: node examples/project-directory/review.mjs NEW_DIRECTORY',
  )
  const server = await reviewDemo(resolve(directory))
  console.log('OrgKit Studio · http://127.0.0.1:' + server.address().port)
  console.log('Choose a level to compare two signed examples. Press Ctrl+C to stop.')
}
