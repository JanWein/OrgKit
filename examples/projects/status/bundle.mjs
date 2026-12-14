// SPDX-License-Identifier: MIT
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { treeDigest } from '../../../core/artifacts.js'
import { ensure, sha, write } from '../../../core/io.js'

const source = (name) => readFile(new URL(name, import.meta.url))

// Portfolio Audit 1.2 independently verifies the exact portfolio entry point.
// Use its reviewed delivery implementation without changing any portfolio bytes.
// Only fixed module imports vary. The operator's choices are always JSON data.
function singleWriter(bytes) {
  const portfolio = bytes.toString('utf8')
  const start = portfolio.indexOf('function writerRule(')
  const end = portfolio.indexOf("const file = 'project.sqlite'")
  ensure(
    sha(bytes) === 'cf384b6879dcdc1f786896d6d6662b34697f88c2b2e1a63a5cb8ba4b75a20879' &&
      start > 0 &&
      end > start,
    'Review the checked issue writer before building a single-project worker',
  )
  const header = portfolio
    .slice(0, start)
    .replace('Portfolio-only entry point.', 'Single-project entry point.')
    .replace('observe, readRuleDocument, validateRule', 'observe')
  return Buffer.from(
    header + "import { settings } from './status/project-rule.mjs'\n\n" + portfolio.slice(end),
  )
}

export async function checkedPrograms(base, { layout, gitea, commitStatus }) {
  const { context, creator } = commitStatus
  const monitor = await source('provider.mjs')
  const writer = singleWriter(await source('../checked-issues.mjs'))
  async function program(folder, entry, files, rule) {
    const dir = resolve(base, folder)
    await mkdir(dir, { mode: 0o700 })
    if (folder === 'issues') await mkdir(resolve(dir, 'status'), { mode: 0o700 })
    await write(resolve(dir, 'rule.json'), rule)
    for (const [file, bytes] of Object.entries(files))
      await writeFile(resolve(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    return {
      file: folder + '/' + entry,
      sha256: sha(files[entry]),
      inventory: await treeDigest(dir),
      inventoryRoot: folder,
    }
  }
  return {
    'gitea-status': await program(
      'check',
      'provider.mjs',
      { 'provider.mjs': monitor },
      { context, creator },
    ),
    'gitea-issues': await program(
      'issues',
      'checked-issues.mjs',
      {
        'checked-issues.mjs': writer,
        'sdk.mjs': await source('../../../sdk/provider.mjs'),
        'status/provider.mjs': monitor,
        'status/project-rule.mjs': await source('project-rule.mjs'),
      },
      {
        id: layout === 'engineering' ? 'desk/tracker' : 'tracker',
        destination: gitea.url,
        context,
        creator,
      },
    ),
  }
}
