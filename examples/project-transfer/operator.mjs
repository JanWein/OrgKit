// SPDX-License-Identifier: MIT
// Local fixture for recipients of the bundled project review. No runtime imports.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

export const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
export const save = (path, data) =>
  writeFile(path, typeof data === 'string' ? data : JSON.stringify(data), { flag: 'wx', mode: 0o600 })

export async function installReviewed(
  { runtime, recipient, receive: run, adapters },
  output,
  connections,
) {
  const file = (name) => resolve(recipient, name)
  assert.deepEqual(adapters, ['forge/project-adapter@1.0.0', 'lab/check-adapter@1.0.0'])
  assert.deepEqual((await read(output)).providers, {})
  // Each reviewed grant applies to one exact component release. Only the two
  // bundled native programs, without extra files, are eligible for this demo.
  for (const [name, action, write] of [
    ['forge/git', 'revision#current'],
    ['forge/tickets', 'queue#recent', 'queue#open'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
    ['lab/local-check', 'commit-status#current'],
  ]) {
    const lab = name === 'lab/local-check'
    const source = lab ? 'project-lab/adapter.mjs' : 'projects/provider.mjs'
    const stage = file('stage-' + name.split('/')[1])
    const adapter = adapters[lab ? 1 : 0]
    const install = ['install', name + '@1.0.0', adapter, stage, '--policy', output]
    const plan = run(...install)
    assert.equal(plan.provider, name)
    assert.equal(plan.runner, 'node')
    assert.equal(plan.files.length, 1)
    assert.equal(plan.files[0][0], 'adapter.mjs')
    const trusted = await readFile(resolve(runtime, 'examples', source))
    const bytes = await readFile(resolve(stage, 'code/adapter.mjs'))
    assert(trusted.equals(bytes), 'Adapter differs from ' + source)
    output = run(...install, '--review', plan.review).output
    const policy = await read(output)
    const grant = policy.providers[name]
    grant.readOnly = ['forge/' + action]
    grant.actions = write ? [...grant.readOnly, 'forge/' + write] : grant.readOnly
    grant.durableApply = [name]
    if (connections && (lab || name === 'forge/git')) {
      assert(connections[name])
      grant.connections = connections[name]
    } else if (lab) grant.secretFiles = { REPORT: file('report.path') }
    else if (name === 'forge/git') grant.secretFiles = { REPOSITORY: file('repo.path') }
    output = resolve(dirname(output), 'approved-' + Object.keys(policy.providers).length + '.json')
    await save(output, policy)
  }
  return output
}

export async function testedCommit(
  { runtime, recipient, env },
  { owner = 'Team', previous, beforeReport, directPaths = false } = {},
) {
  const file = (name) => resolve(recipient, name)
  const options = {
    cwd: recipient,
    env: { ...env, GIT_CONFIG_NOSYSTEM: '1' },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 60000,
  }
  const repo = file('repo')
  const git = (...args) => execFileSync('git', args, options).trim()
  const project = 'werkstatt'
  const plan = ['Check delivery']
  if (previous) {
    // Only advance the disposable repository created for this test.
    if (!directPaths) assert.equal(await readFile(file('repo.path'), 'utf8'), repo)
    assert.equal(git('-C', repo, 'rev-parse', 'HEAD'), previous)
    assert.equal((await read(file('report.json'))).commit, previous)
    plan.push('Check the next release')
  } else git('init', '--quiet', '--template=', '--initial-branch=main', repo)
  async function publish(target, data) {
    if (!previous) return save(target, data)
    await save(target + '.new', data)
    await rename(target + '.new', target)
  }
  await publish(resolve(repo, 'projekt.json'), { name: project, owner, plan })
  git('-C', repo, 'add', '--', 'projekt.json')
  const author = ['-c', 'user.name=OrgKit Demo', '-c', 'user.email=test@example.org']
  git('-C', repo, ...author, 'commit', '-qm', 'Test plan')
  const commit = git('-C', repo, 'rev-parse', 'HEAD')
  if (beforeReport) await beforeReport(commit)
  // Only run the test from the trusted runtime. It reads JSON from this exact Git revision.
  execFileSync(process.execPath, ['--test', resolve(runtime, 'examples/project-lab/verify.mjs')], {
    ...options,
    cwd: repo,
    env: { ...options.env, SAMPLE_REVISION: commit },
  })
  const check = { project, commit, creator: 'local-ci', context: 'project/verify', state: 'success' }
  await publish(file('report.json'), check)
  if (!previous && !directPaths) {
    await save(file('report.path'), file('report.json'))
    await save(file('repo.path'), repo)
  }
  return commit
}

const token = () => randomBytes(32).toString('base64url')
export async function withHub({ runtime, recipient, env }, config, use) {
  const planner = token(),
    operator = token()
  const hub = spawn(process.execPath, [resolve(runtime, 'bin/orgkit.js'), 'hub', config], {
    cwd: recipient,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...env, PLANNER: planner, OPERATOR: operator },
  })
  const exited = once(hub, 'exit')
  try {
    const [line] = await Promise.race([
      exited,
      once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    ])
    const ready = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert(ready, 'Could not start the local Hub')
    const url = 'http://127.0.0.1:' + ready[1]
    const api = (project) =>
      async function call(route, data = {}, auth = operator, status = 200) {
        const response = await fetch(url + '/v1/projects/' + project + '/' + route, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
          body: JSON.stringify(data),
          redirect: 'error',
          signal: AbortSignal.timeout(60000),
        })
        const body = await response.json()
        assert.equal(response.status, status, route + ' ' + (body.error || 'failed'))
        return body
      }

    return await use({ url, api, planner, operator, exited })
  } finally {
    if (hub.pid) {
      hub.kill()
      await exited
    }
  }
}
