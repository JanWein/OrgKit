// SPDX-License-Identifier: MIT
// CI fixture only. Reconstruct the same synthetic commit independently on
// each runner. Never initialize an existing repository or accept other code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { gitSnapshot } from './git.mjs'
import { file, sha } from './json.mjs'

const expected = '30b25e9ed14a9acfce8bd0c8a016d07c8cb07795'
const support = {
  '.gitattributes': 'bdb6677adad1049cee7749e4757cf87568ee5dd092eae182f7c292ed56bf5330',
  '.gitignore': 'a46faa68267b7665d26e73ad5e97223d8e6e1478156a57527b2f3c88d94b1302',
  'README.md': 'b531ebcacb9a26e808075f1b3439ec373158cf1aef396036c1f02c0be1585cfa',
}
const project = {
  'component.json': '83585305330566efaf0ccdec244b5f1c338873dc2352aa5d25f57e79acf05844',
  'contracts.json': '7433b238f721c498751609795ccba339f5527761c0bdb6b3ece1bcbbecbdb3e1',
}
const adapter = {
  LICENSE: '4a9c2703ac91566d3d793a45e31af1a6b734256f22eac3cc10de223be4b8baf9',
  'adapter.mjs': 'efac2217258cdd16e6dfbac861785d50679812228e3a21d2e485d87e76c753d3',
  'handlers.mjs': 'f3ae2b0ea9da61137ee238ca87441518b3f70fb70ce00b7d7ed06b7f2401e2c0',
  'provider.mjs': '11c1dc701e3731e2a77277acc547fb759bae67d4f0935965f562d147d9f43436',
  'routes.json': '09376c3d9be5a862bcfa42a40ce4d37a1bf7c8b8c032c5f6ca2b05ca379e6605',
}

async function checked(root, path, hashes) {
  const contents = new Map()
  for (const [name, hash] of Object.entries(hashes)) {
    const bytes = await file(join(root, path + name))
    assert.equal(sha(bytes), hash)
    contents.set(path + name, bytes)
  }
  return contents
}

async function fixture(path) {
  assert.equal(process.argv.length, 3)
  assert.ok((await lstat(path)).isDirectory())
  const root = await realpath(path)
  const sub = join(root, 'adapter')
  assert.ok((await lstat(sub)).isDirectory())
  assert.deepEqual(
    (await readdir(root)).sort(),
    ['adapter', ...Object.keys(support), ...Object.keys(project)].sort(),
  )
  assert.deepEqual((await readdir(sub)).sort(), Object.keys(adapter))
  await checked(root, '', support)
  const top = await checked(root, '', project)
  const nested = await checked(root, 'adapter/', adapter)

  // Only pinned bytes reach hash-object. No index, filters, templates, hooks,
  // parent repository configuration, user identity or network transport.
  const dir = join(root, '.git')
  const env = {
    PATH: process.env.PATH.split(delimiter).filter(isAbsolute).join(delimiter),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  await mkdir(dir, { mode: 0o700 })
  const git = (args, input = '') =>
    execFileSync(
      'git',
      [
        '--git-dir=' + dir,
        '--work-tree=' + root,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        ...args,
      ],
      {
        cwd: root,
        env,
        input,
        timeout: 15000,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        encoding: 'utf8',
      },
    ).trim()
  git(['init', '--quiet', '--template=', '--initial-branch=fixture', '--object-format=sha1'])
  const put = (type, input) => git(['hash-object', '-w', '-t', type, '--no-filters', '--stdin'], input)
  const entries = (files) =>
    [...files]
      .map(([path, bytes]) => '100644 blob ' + put('blob', bytes) + '\t' + path.split('/').at(-1) + '\0')
      .join('')
  const child = git(['mktree', '-z'], entries(nested))
  const tree = git(['mktree', '-z'], '040000 tree ' + child + '\tadapter\0' + entries(top))
  const actor = 'OrgKit Fixture <fixture@example.invalid> 946684800 +0000'
  const id = put(
    'commit',
    'tree ' + tree + '\nauthor ' + actor + '\ncommitter ' + actor + '\n\nSynthetic Node channel\n',
  )
  assert.equal(id, expected)
  git(['update-ref', 'refs/heads/fixture', id])
  assert.deepEqual(await gitSnapshot(root, id), new Map([...top, ...nested]))
  return id
}

fixture(process.argv[2])
  .then((id) => console.log(id))
  .catch(() => {
    console.error('Expected a fresh, unchanged demo node-channel directory and Git on PATH.')
    process.exitCode = 1
  })
