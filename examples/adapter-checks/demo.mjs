// SPDX-License-Identifier: MIT
// Prepare local example projects with the public OrgKit CLI. No tests,
// signing or execution permissions are implied by generating a starter.
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cli, prepare, runtime } from './checks.mjs'
import { ensure, file, sha } from './json.mjs'

const sample = join(runtime, 'examples/project-transfer/sample')
const archive = '7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8'
export const channelSuite = fileURLToPath(new URL('./channel.json', import.meta.url))
export const suite = fileURLToPath(new URL('./queue.json', import.meta.url))
const fixture = join(runtime, 'examples/adapter-author/tickets.py')
export async function demo(directory, select) {
  const root = resolve(directory)
  await mkdir(root, { mode: 0o700 })
  const policy = join(root, 'catalog/policy.json')
  const trust = join(sample, 'trust.json')
  ensure(
    sha(await file(trust)) === 'd077584fc2eb884c24c23c7c5cf6290478008627bab186ae65fc5ed342d417e5',
    'Unexpected sample policy',
  )
  const args = [
    'unpack-blueprint',
    join(sample, 'review.json'),
    join(root, 'catalog'),
    '--policy',
    trust,
    '--sha256',
    archive,
  ]
  const preview = cli(...args)
  ensure(
    preview.root === 'lab/review@1.0.0' &&
      preview.releases.length === 12 &&
      preview.sha256 === archive &&
      !preview.providerGrantsAdded,
    'Unexpected sample transfer',
  )
  cli(...args, '--review', preview.review)
  const result = { executed: false, providerGrantsAdded: 0 }
  const python = await file(fixture)
  ensure(
    sha(python) === 'ef2e849961dfcedd167af4cc44009dee4344a43636f6e6a7449c5034f2aee527',
    'Unexpected example implementation',
  )
  for (const [language, name, handler, code, channel] of [
    [
      'node',
      'acme/tickets',
      'handlers.mjs',
      await file(fileURLToPath(new URL('./tickets.mjs', import.meta.url))),
    ],
    ['python', 'partner/tickets', 'handlers.py', python],
    [
      'node',
      'acme/channel',
      'handlers.mjs',
      await file(fileURLToPath(new URL('./channel.mjs', import.meta.url))),
      true,
    ],
    [
      'python',
      'partner/channel',
      'handlers.py',
      await file(fileURLToPath(new URL('./channel.py', import.meta.url))),
      true,
    ],
  ]) {
    const id = language + (channel ? '-channel' : '')
    if (select && !select.includes(id)) continue
    const folder = join(root, id)
    cli(
      'starter',
      'adapter',
      name,
      folder,
      '--policy',
      policy,
      '--from',
      channel ? 'forge/channel-log@1.0.0' : 'forge/tickets@1.0.0',
      '--language',
      language,
    )
    await writeFile(join(folder, 'adapter', handler), code)
    const { plan } = await prepare(folder, channel ? channelSuite : suite, { policy })
    result[id] = { component: name, approval: plan.approval }
  }
  return result
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3 || process.argv[2] === '--help') {
    console.log('node demo.mjs NEW_DIRECTORY')
    process.exitCode = process.argv[2] === '--help' ? 0 : 1
  } else
    demo(process.argv[2])
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch(() => {
        console.error('Use the trusted 1.36.0 runtime with its original sample and a fresh directory.')
        process.exitCode = 1
      })
}
