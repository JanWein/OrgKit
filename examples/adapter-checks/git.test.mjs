// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gitSnapshot } from './git.mjs'
import { limit } from './json.mjs'

async function fixture(t, format = 'sha1', language = 'node') {
  const project = await mkdtemp(join(tmpdir(), 'adapter git-'))
  t.after(() => rm(project, { recursive: true, force: true, maxRetries: 5 }))
  const env = {
    PATH: process.env.PATH,
    HOME: project,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'user.name=OrgKit',
        '-c',
        'user.email=test@example.invalid',
        ...args,
      ],
      {
        cwd: project,
        env,
        windowsHide: true,
        timeout: 15000,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ).trim()
  git('init', '--quiet', '--template=', '--object-format=' + format)
  const suffix = language === 'node' ? 'mjs' : 'py'
  const handler = 'adapter/handlers.' + suffix
  const files = new Map([
    ['component.json', Buffer.from('{"name":"demo/channel"}\n')],
    ['contracts.json', Buffer.from(JSON.stringify({ language }))],
    ['adapter/LICENSE', Buffer.from('MIT\n')],
    ['adapter/adapter.' + suffix, Buffer.from('entry\n')],
    [handler, Buffer.from('original · Übung\r\n')],
    ['adapter/' + (language === 'node' ? 'provider.mjs' : 'orgkit_provider.py'), Buffer.from('sdk\n')],
    ['adapter/routes.json', Buffer.from('{}\n')],
  ])
  const save = (path, data) => writeFile(join(project, path), data)
  await mkdir(join(project, 'adapter'))
  for (const [path, data] of files) await save(path, data)
  await save('README.md', 'unrelated')
  const commit = () => {
    git('add', '--all')
    git('commit', '--quiet', '-m', 'local fixture')
    return git('rev-parse', 'HEAD')
  }
  const first = commit()
  const snapshot = (id) => gitSnapshot(project, id)
  return { project, files, handler, git, save, commit, first, snapshot }
}

for (const [format, language] of [
  ['sha1', 'node'],
  ['sha256', 'python'],
]) {
  test(
    'reads seven committed ' + language + ' files independent of HEAD, replacements and edits',
    async (t) => {
      const { project, files, handler, git, save, commit, first, snapshot } = await fixture(
        t,
        format,
        language,
      )
      const changed = Buffer.from('committed replacement\n')
      await save(handler, changed)
      const second = commit()
      git('replace', first, second)
      await save(handler, 'working copy')
      await save('adapter/untracked', 'ignored')
      git('add', '--', handler)
      await save('component.json', 'uncommitted metadata')
      assert.deepEqual(await snapshot(first), files)
      assert.deepEqual(await snapshot(second), new Map(files).set(handler, changed))
      assert.equal(await readFile(join(project, handler), 'utf8'), 'working copy')
      assert.equal(git('rev-parse', 'HEAD'), second)
      if (format === 'sha256') await assert.rejects(snapshot(second.slice(0, 40)))
    },
  )
}

test('requires a literal full commit ID in the specified repository', async (t) => {
  const { project, git, snapshot, first } = await fixture(t)
  git('tag', '-a', 'annotated', '-m', 'test')
  for (const input of [
    undefined,
    [first],
    'HEAD',
    '--help',
    first.slice(0, 16),
    first + '\n',
    '0'.repeat(40),
    git('rev-parse', 'HEAD^{tree}'),
    git('rev-parse', 'HEAD:component.json'),
    git('rev-parse', 'annotated'),
  ])
    await assert.rejects(snapshot(input), /Expected a complete local Git commit/)
  await assert.rejects(gitSnapshot(join(project, 'adapter'), first))
})

test('refuses symlink entries even if their targets are files inside the repository', async (t) => {
  const { git, handler, snapshot, first } = await fixture(t)
  const target = git('hash-object', '-w', 'README.md')
  for (const path of ['component.json', 'contracts.json', handler, 'adapter']) {
    git('read-tree', first)
    if (path === 'adapter') git('rm', '--quiet', '--cached', '-r', 'adapter')
    git('update-index', '--add', '--cacheinfo', '120000,' + target + ',' + path)
    const id = git('commit-tree', git('write-tree'), '-m', 'symlink fixture')
    await assert.rejects(snapshot(id), /Expected a complete local Git commit/)
  }
})

test('refuses missing, mixed and extra adapter files', async (t) => {
  const { project, save, handler, commit, snapshot } = await fixture(t)
  await rm(join(project, handler))
  await assert.rejects(snapshot(commit()))
  await save('adapter/handlers.py', 'another language')
  await assert.rejects(snapshot(commit()))
  await save(handler, 'restored')
  await assert.rejects(snapshot(commit()))
})

test('enforces per-file limits on Git bytes, with a larger allowance only for contracts', async (t) => {
  const { save, handler, commit, snapshot } = await fixture(t)
  await save('contracts.json', Buffer.alloc(4 * limit))
  assert.equal((await snapshot(commit())).get('contracts.json').length, 4 * limit)
  await save('contracts.json', Buffer.alloc(4 * limit + 1))
  await assert.rejects(snapshot(commit()))
  await save('contracts.json', '{}')
  await save(handler, Buffer.alloc(limit + 1))
  await assert.rejects(snapshot(commit()))
})
