// SPDX-License-Identifier: MIT
// This add-on uses the command line and Hub HTTP API, with no OrgKit module imports.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const bundle = fileURLToPath(new URL('./orgkit-runtime-1.12.0', import.meta.url))
const source = fileURLToPath(new URL('../../', import.meta.url))
export const runtime =
  process.env.ORGKIT_RUNTIME ?? (existsSync(join(bundle, 'bin/orgkit.js')) ? bundle : source)
const cli = join(runtime, 'bin/orgkit.js')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: tmpdir(),
  TMP: tmpdir(),
  TMPDIR: tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  // An operator may require a separately managed revocation list.
  ...(process.env.ORGKIT_REVOCATIONS !== undefined && {
    ORGKIT_REVOCATIONS: process.env.ORGKIT_REVOCATIONS,
  }),
}

export async function checkRuntime() {
  if (!isAbsolute(runtime) || !existsSync(cli) || !existsSync(join(runtime, 'dist/index.html')))
    throw new Error('Set ORGKIT_RUNTIME to the absolute path of your extracted OrgKit 1.12.0 runtime.')
  const pkg = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'))
  if (pkg.name !== 'orgkit' || !/^1\.(?:1[2-9]|[2-9]\d|\d{3,})\.\d+$/.test(pkg.version))
    throw new Error('Expected OrgKit 1.12.0 or a compatible later 1.x release.')
}
export function client(dir) {
  return (...args) => {
    try {
      return JSON.parse(
        execFileSync(process.execPath, [cli, ...args], {
          cwd: dir,
          env,
          windowsHide: true,
          encoding: 'utf8',
          timeout: 90000,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      )
    } catch (error) {
      throw new Error('OrgKit ' + args[0] + ' · ' + (error.stderr?.trim() || 'Command failed'))
    }
  }
}

// Only synthetic projects run this check. Customer checkouts are never initialized here.
export async function demoRepository(dir, team) {
  const local = join(dir, 'git-' + team.id)
  await mkdir(local, { mode: 0o700 })
  const repo = join(local, 'repo')
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: local,
      env,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  git('init', '--quiet', '--template=', '--initial-branch=main', repo)
  const data = { project: team.project, owner: team.id, checks: ['Review the new revision'] }
  await writeFile(join(repo, 'project.json'), JSON.stringify(data) + '\n', { mode: 0o600, flag: 'wx' })
  git('-C', repo, 'add', '--', 'project.json')
  git(
    '-C',
    repo,
    '-c',
    'user.name=OrgKit Demo',
    '-c',
    'user.email=test@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Project plan',
  )
  const commit = git('-C', repo, 'rev-parse', '--verify', 'HEAD^{commit}')
  const checked = JSON.parse(git('-C', repo, 'show', commit + ':project.json'))
  if (checked.project !== team.project || checked.owner !== team.id || !checked.checks?.length)
    throw new Error('Invalid project plan in demo revision.')
  const report = join(local, 'report.json')
  await writeFile(
    report,
    JSON.stringify({
      project: team.project,
      commit,
      creator: 'local-ci',
      context: 'project/verify',
      state: 'success',
    }) + '\n',
    { mode: 0o600, flag: 'wx' },
  )
  return { ...team, repository: repo, report }
}

export async function withHub(dir, use) {
  const guard = join(dir, 'betrieb.lock')
  const lock = await open(guard, 'wx', 0o600).catch((error) => {
    if (error.code === 'EEXIST')
      throw new Error(
        'Portfolio in use or interrupted. Check the process listed in betrieb.lock before recovery.',
      )
    throw error
  })
  try {
    await lock.writeFile(String(process.pid))
    const planner = randomBytes(32).toString('base64url')
    const operator = randomBytes(32).toString('base64url')
    const child = spawn(process.execPath, [cli, 'hub', resolve(dir, 'hub.json')], {
      env: { ...env, PLANNER: planner, OPERATOR: operator },
      cwd: dir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const exited = once(child, 'exit')
    try {
      const [line] = await Promise.race([
        exited,
        once(child.stdout, 'data', { signal: AbortSignal.timeout(60000) }),
      ])
      const match = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
      if (!match) throw new Error('Local Hub could not start.')
      const url = 'http://127.0.0.1:' + match[1]
      const call = async (route, body = {}, token = operator) => {
        const res = await fetch(url + '/v1/projects/betrieb/' + route, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(120000),
          body: JSON.stringify(body),
        })
        const value = await res.json()
        if (!res.ok) throw new Error('Hub ' + route + ' · ' + (value.error || res.status))
        return value
      }
      return await use({ url, planner, operator, call, exited })
    } finally {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        child.kill()
        await exited
      }
    }
  } finally {
    await lock.close()
    await unlink(guard)
  }
}
