// SPDX-License-Identifier: MIT
// Read objects from an operator-managed local repository, never a checkout,
// an archive with attribute substitutions, or an executable path from the tree.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, constants, lstat, realpath } from 'node:fs/promises'
import { delimiter, isAbsolute, join, relative, sep } from 'node:path'
import { ensure, limit } from './json.mjs'

const invalid = 'Expected a complete local Git commit with a regular adapter starter'
const names = [
  ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json'],
  ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json'],
]

// Use an absolute command even on Windows, where an implicit search can
// otherwise find a git.exe in the current directory before checking PATH.
async function gitCommand(project) {
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    try {
      const file = await realpath(join(dir, process.platform === 'win32' ? 'git.exe' : 'git'))
      const path = relative(project, file)
      if (!isAbsolute(path) && !path.startsWith('..' + sep)) continue
      await access(file, constants.X_OK)
      if ((await lstat(file)).isFile()) return file
    } catch {
      // Try the next entry on the operator's PATH.
    }
  }
  throw Error('Expected Git on the operator PATH')
}

function reader(git, directory, width) {
  const env = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: '',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const args = [
    '--no-lazy-fetch',
    '--no-replace-objects',
    '--git-dir=' + directory,
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'core.fsmonitor=false',
    'cat-file',
    '--batch',
  ]
  return function objects(requests) {
    let response
    try {
      response = execFileSync(git, args, {
        env,
        windowsHide: true,
        shell: false,
        timeout: 15000,
        killSignal: 'SIGKILL',
        stdio: ['pipe', 'pipe', 'pipe'],
        input: requests.map(([id]) => id + '\n').join(''),
        maxBuffer: requests.reduce((size, [, , max]) => size + max + 128, 0),
      })
    } catch {
      throw Error(invalid)
    }
    // Batch framing is "<full oid> <type> <size> LF <raw bytes> LF".
    const result = requests.map(([id, type, max]) => {
      const end = response.indexOf(10)
      ensure(end > 0 && end < 128, invalid)
      const header = response.toString('latin1', 0, end)
      const size = Number(header.split(' ')[2])
      ensure(
        header === id + ' ' + type + ' ' + size &&
          Number.isSafeInteger(size) &&
          size >= 0 &&
          size <= max,
        invalid,
      )
      const bytes = response.subarray(end + 1, end + 1 + size)
      ensure(response[end + 1 + size] === 10, invalid)
      response = response.subarray(end + size + 2)
      const hash = createHash(width === 20 ? 'sha1' : 'sha256')
      ensure(
        hash
          .update(type + ' ' + size + '\0')
          .update(bytes)
          .digest('hex') === id,
        invalid,
      )
      return bytes
    })
    ensure(!response.length, invalid)
    return result
  }
}

// Tree records have a mode, an unescaped byte name and a binary object ID.
// Compare only literal ASCII names. No repository path is passed to the OS.
function tree(bytes, width) {
  const entries = new Map()
  while (bytes.length) {
    const space = bytes.indexOf(32)
    const nul = bytes.indexOf(0)
    ensure(space > 0 && nul > space + 1 && nul + 1 + width <= bytes.length, invalid)
    const mode = bytes.toString('latin1', 0, space)
    const name = bytes.toString('latin1', space + 1, nul)
    ensure(!entries.has(name) && !name.includes('/'), invalid)
    const id = bytes.toString('hex', nul + 1, nul + 1 + width)
    entries.set(name, { mode, id })
    bytes = bytes.subarray(nul + 1 + width)
  }
  return entries
}

export async function gitSnapshot(project, commit) {
  ensure(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit), invalid)
  ensure(typeof project === 'string' && project && (await lstat(project)).isDirectory(), invalid)
  const root = await realpath(project)
  const width = commit.length / 2
  const read = reader(await gitCommand(root), join(root, '.git'), width)
  const [body] = read([[commit, 'commit', limit]])
  const line = body.toString('latin1', 0, commit.length + 6)
  ensure(/^tree [0-9a-f]+\n$/.test(line) && line.length === commit.length + 6, invalid)
  const [top] = read([[line.slice(5, -1), 'tree', limit]])
  const files = tree(top, width)
  const adapter = files.get('adapter')
  ensure(adapter?.mode === '40000', invalid)
  const [nested] = read([[adapter.id, 'tree', limit]])
  const bundle = tree(nested, width)
  const expected = names.find(
    (set) => set.length === bundle.size && set.every((name) => bundle.has(name)),
  )
  ensure(expected, invalid)
  const paths = ['component.json', 'contracts.json', ...expected.map((name) => 'adapter/' + name)]
  const requests = paths.map((path) => {
    const entry = path.startsWith('adapter/') ? bundle.get(path.slice(8)) : files.get(path)
    ensure(entry?.mode === '100644' || entry?.mode === '100755', invalid)
    return [entry.id, 'blob', path === 'contracts.json' ? 4 * limit : limit]
  })
  const contents = read(requests)
  return new Map(paths.map((path, i) => [path, contents[i]]))
}
