// SPDX-License-Identifier: MIT
// An external project package for the reviewed, unmodified OrgKit 1.5.0 runtime.
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, copyFile, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'
const { values, positionals } = parseArgs({
  options: { port: { type: 'string', default: '4396' }, check: { type: 'boolean' } },
  allowPositionals: true,
})
assert.equal(positionals.length, 1, 'Pass the path to the unpacked OrgKit 1.5.0 runtime.')
const port = Number(values.port)
assert(Number.isInteger(port) && port >= 1024 && port < 65534)
const runtime = resolve(positionals[0])
const asset = (path) => fileURLToPath(new URL(path, import.meta.url))
const moduleFrom = (name) => import(pathToFileURL(resolve(runtime, name)))
const release = JSON.parse(await readFile(resolve(runtime, 'package.json'), 'utf8'))
assert.equal(release.name, 'orgkit')
assert.match(release.version, /^1\.(?:[5-9]|[1-9]\d+)\./)
const { projects } = await moduleFrom('examples/projects/setup.mjs')
const { keygen, publish, executionPin } = await moduleFrom('core/registry.js')
const { read, write, sha } = await moduleFrom('core/io.js')
const { registry } = await moduleFrom('core/distribution.js')
const { worker } = await moduleFrom('core/worker.js')
const { hub } = await moduleFrom('core/hub.js')
const { client } = await moduleFrom('core/client.js')

const base = await mkdtemp(resolve(tmpdir(), 'orgkit-projektlabor-'))
const dir = resolve(base, 'stack')
const f = (path) => resolve(dir, path)
const repo = resolve(base, 'werkstatt')
const report = resolve(base, 'status.json')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  GIT_CONFIG_NOSYSTEM: '1',
  TEMP: base,
  TMP: base,
  TMPDIR: base,
}
const git = (...args) =>
  execFileSync('git', args, {
    env,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
const commit = async (plan, subject) => {
  await write(resolve(repo, 'projekt.json'), { name: 'werkstatt', owner: 'Team Blau', plan })
  git('-C', repo, 'add', '--', 'projekt.json')
  git(
    '-C',
    repo,
    '-c',
    'user.name=OrgKit Test',
    '-c',
    'user.email=test@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    subject,
  )
  return git('-C', repo, 'rev-parse', 'HEAD')
}
const record = (commit, state) =>
  write(report, { project: 'werkstatt', commit, creator: 'local-ci', context: 'project/verify', state })
const runTest = async (commit, expected) => {
  const result = spawnSync(process.execPath, ['--test', asset('verify.mjs')], {
    env: { ...env, SAMPLE_REVISION: commit },
    windowsHide: true,
    cwd: repo,
    timeout: 20000,
    encoding: 'utf8',
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, expected === 'success' ? 0 : 1)
  if (expected === 'failure') assert.match(result.stdout, /ERR_ASSERTION/)
  await record(commit, expected)
}

async function setup() {
  git('init', '--initial-branch=main', repo)
  const settings = resolve(base, 'settings.json')
  await write(settings, { checkout: repo })
  const stack = await projects(dir, settings, port)
  for (const name of stack.variables) process.env[name] = randomBytes(32).toString('base64url')
  const config = await read(f('hub.json'))
  const signing = await keygen(f('publisher/keys/lab'))
  const reg = await read(f('registry.json'))
  const hubPolicy = await read(f('policy.json'))
  const workerPolicy = await read(f('publisher/policy.json'))
  const component = await read(asset('component.json'))
  const blueprint = await read(asset('blueprint.json'))
  await publish(
    await read(resolve(runtime, 'examples/projects/status/commit-status.json')),
    f('publisher/registries/forge'),
    f('publisher/keys/forge.key'),
  )
  const pack = (manifest) => publish(manifest, f('publisher/registries/lab'), signing.privateKey)
  const signed = await pack(component)
  await pack(blueprint)
  reg.namespaces.lab = { publicKey: 'publisher/keys/lab.pub', readTokenEnv: 'LAB_READER' }
  process.env.LAB_READER = randomBytes(32).toString('base64url')
  workerPolicy.sources.lab = { location: 'registries/lab', publicKey: 'keys/lab.pub' }
  hubPolicy.sources.lab = {
    location: 'http://127.0.0.1:' + (port + 2) + '/lab',
    publicKey: 'publisher/keys/lab.pub',
    tokenEnv: 'LAB_READER',
  }
  await copyFile(asset('adapter.mjs'), f('publisher/report.mjs'))
  await writeFile(f('report.path'), report, { mode: 0o600, flag: 'wx' })
  const shared = {
    sha256: sha(await readFile(f('publisher/report.mjs'))),
    releases: [signed.sha256],
    packages: [component.name],
    durableApply: [component.name],
    actions: ['forge/commit-status#current'],
    readOnly: ['forge/commit-status#current'],
    flows: ['forge/revision@1.0.0'],
  }
  const grant = {
    ...shared,
    runner: 'node',
    file: 'report.mjs',
    secretFiles: { REPORT: '../report.path' },
  }
  workerPolicy.providers[component.provider] = grant
  const { endpoint, tokenEnv } = hubPolicy.providers['forge/git']
  hubPolicy.providers[component.provider] = {
    ...shared,
    runner: 'remote',
    endpoint,
    tokenEnv,
    workerPin: executionPin(grant),
  }
  for (const name of ['werkstatt', 'beispiel']) {
    const company = name === 'beispiel'
    const prefix = company ? 'technik/' : ''
    config.projects[name] = {
      ...config.projects.engineering,
      root: name + '.json',
      routes: {
        [prefix + 'check.result.passed->' + prefix + 'desk.queue.open']: 'review',
        [prefix + 'desk.queue.created->' + prefix + 'desk.channel.post']: 'review',
      },
    }
    for (const identity of Object.values(config.identities)) {
      const rights = structuredClone(identity.projects.engineering)
      rights.permissions = rights.permissions.filter((p) => !['prune', 'destroy', 'write'].includes(p))
      if (rights.actions) rights.actions.push('check.result.current')
      if (company && rights.actions)
        rights.actions = rights.actions.map((action) =>
          ['desk.queue.open', 'desk.channel.post'].includes(action)
            ? prefix + action
            : 'technik.' + action.slice(action.indexOf('.') + 1),
        )
      identity.projects[name] = rights
    }
    const root = company
      ? await read(asset('company.json'))
      : { ...blueprint, name: 'workspace/' + name }
    // The operator owns its domain overlay. Explicitly adopt the reviewed
    // local role assignments at the enterprise root in this fixture.
    if (company) root.metadata['orgkit.domains'] = blueprint.metadata['orgkit.domains']
    await write(f(name + '.json'), root)
  }
  // The setup templates include an unguarded Git example. Expose only
  // the two projects that require the tested revision and manual review.
  for (const id of ['project', 'engineering']) {
    delete config.projects[id]
    for (const account of Object.values(config.identities)) delete account.projects[id]
  }
  await write(f('registry.json'), reg)
  await write(f('hub.json'), config)
  await write(f('policy.json'), hubPolicy)
  await write(f('publisher/policy.json'), workerPolicy)
}

const servers = []
const url = 'http://127.0.0.1:' + port
async function start() {
  for (const [service, name] of [
    [registry, 'registry'],
    [worker, 'worker'],
    [hub, 'hub'],
  ]) {
    const running = await service(f(name + '.json'))
    servers.push(running)
    assert.equal(running.address().address, '127.0.0.1')
  }
}
function access(project) {
  const op = client(url, project, 'ORGKIT_OPERATOR')
  const plan = client(url, project, 'ORGKIT_PLANNER')
  const agent = client(url, project, 'ORGKIT_AGENT')
  const company = project === 'beispiel'
  const get = async (id, port, action) =>
    (await agent('invoke', { id: company ? 'technik' : id, port, action, input: {} })).output
  const tasks = async (status) => (await op('deliverypage', { status })).items
  const look = () => get('check', 'result', 'current')
  const tickets = () => get('desk', 'queue', 'recent')
  const messages = () => get('desk', 'channel', 'recent')
  const reconcile = () => op('reconcile', {})
  async function deploy() {
    for (const call of [op, plan, agent]) {
      const { projects, grants } = await call('projects')
      assert.deepEqual(projects.sort(), ['beispiel', 'werkstatt'])
      assert(grants[project].permissions.every((p) => !['write', 'destroy', 'prune'].includes(p)))
    }
    const { root, packages } = await plan('workspace')
    assert(packages.some((record) => record.manifest.name === 'lab/review'))
    const model = await plan('model', { root })
    assert.equal(model.systems.length, 4)
    assert.equal(model.workflows.filter((w) => w.approval).length, 2)
    assert(JSON.stringify(model).includes('urn:example:roles:quality-lead'))
    const { review } = await plan('plan', { root, propose: true })
    const { resources } = await op('apply', { review, confirm: project })
    assert.equal(resources.length, 4)
  }
  async function deliver(rule, commit) {
    const waiting = await tasks('waiting')
    assert.equal(waiting.length, 1)
    const [{ id, name, input }] = waiting
    assert.equal(name, (company ? 'technik/' : '') + rule)
    assert.equal(input.commit, commit)
    const decision = { id, decision: 'approve' }
    await assert.rejects(agent('decide', decision), /403/)
    await assert.rejects(plan('decide', decision), /403/)
    assert.deepEqual(await op('dispatch', {}), [])
    await op('decide', decision)
    assert.deepEqual(await op('dispatch', {}), [{ id, status: 'done' }])
    await reconcile()
  }
  return { op, deploy, look, tasks, tickets, messages, deliver, reconcile }
}
const stopped = new Promise((ok) => {
  process.once('SIGINT', ok)
  process.once('SIGTERM', ok)
})
try {
  await setup()
  const red = await commit([], 'Projekt ohne Testplan')
  await runTest(red, 'failure')
  await start()
  const manual = access('werkstatt')
  await manual.deploy()
  assert.equal((await manual.look()).state, 'failure')
  assert.deepEqual(await manual.tasks(), [])
  const green = await commit(
    ['Änderung prüfen', 'Ticket zuordnen', 'Team informieren'],
    'Testplan hinterlegen',
  )
  await record(green, 'pending')
  await manual.reconcile()
  assert.equal((await manual.look()).state, 'pending')
  assert.deepEqual(await manual.tasks(), [])
  await runTest(green, 'success')
  await manual.reconcile()
  await manual.reconcile()
  const result = await manual.look()
  assert.equal(result.state, 'success')
  assert.equal(result.commit, green)
  const [job] = await manual.tasks('waiting')
  assert.equal(job.name, 'review')
  assert.equal(job.input.commit, green)
  assert.equal((await manual.tasks()).length, 1)
  assert.deepEqual(await manual.tickets(), [])
  assert.deepEqual(await manual.messages(), [])
  const sample = access('beispiel')
  await sample.deploy()
  await sample.deliver('review', green)
  assert.equal((await sample.tickets())[0].commit, green)
  assert.deepEqual(await sample.messages(), [])
  await sample.deliver('notify', green)
  assert.equal((await sample.messages()).length, 1)
  assert((await sample.messages())[0].text.includes(green))
  assert.equal((await sample.tasks('done')).length, 2)
  assert.deepEqual(await manual.tickets(), [])
  assert.deepEqual(await manual.messages(), [])
  assert.equal((await manual.tasks('waiting')).length, 1)
  console.log(
    JSON.stringify({
      commits: 2,
      checks: ['failure', 'pending', 'success'],
      requests: [0, 0, 1],
      components: 4,
      example: { tickets: 1, notices: 1 },
      manual: { waiting: 1, tickets: 0, notices: 0 },
    }),
  )
  if (!values.check) {
    const card = resolve(base, 'Zugang.txt')
    await writeFile(
      card,
      [
        'OrgKit-Projektlabor · ' + url,
        'Nur lokale Testdaten. Ein Konto pro Tab.',
        '',
        'Operator',
        process.env.ORGKIT_OPERATOR,
        '',
        'Planner',
        process.env.ORGKIT_PLANNER,
        '',
        'werkstatt · Du entscheidest über das Ticket und die Nachricht.',
        'beispiel · Das bereits bearbeitete Ticket und die Testnachricht ansehen.',
        '',
        'Geprüfter Git-Commit',
        green,
        '',
      ].join('\n'),
      { mode: 0o600, flag: 'wx' },
    )
    console.log(url + '\n' + card)
    await stopped
  }
} finally {
  for (const server of servers.reverse()) await new Promise((ok) => server.close(ok))
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
