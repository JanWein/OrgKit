// Standalone consumer of a trusted installed runtime. Requires Git, Python and loopback.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const runtime = resolve(process.argv[2] ?? fileURLToPath(new URL('../..', import.meta.url)))
const cli = join(runtime, 'bin/orgkit.js')
const example = (name) => join(runtime, 'examples', name)
const base = await mkdtemp(join(tmpdir(), 'orgkit adapter-'))
const author = join(base, 'author')
const repo = join(author, 'tickets')
const operator = join(base, 'operator')
const path = (name) => join(operator, name)
const local = path('local')
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: base,
  TMP: base,
  TEMP: base,
  TMPDIR: base,
  GIT_CONFIG_NOSYSTEM: '1',
}
const run = promisify(execFile)
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
const save = (file, value) =>
  writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const clean = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 5 })
const options = (cwd) => ({ cwd, env, windowsHide: true, timeout: 60000 })
let step = 'setup'
async function orgkit(cwd, ...args) {
  step = args[0]
  return JSON.parse((await run(process.execPath, [cli, ...args], options(cwd))).stdout)
}
const receive = (...args) => orgkit(operator, ...args)
const refused = (task, reason) => assert.rejects(task, (e) => e.code === 1 && reason.test(e.stderr))
async function git(cwd, ...args) {
  step = 'git ' + args[0]
  return (await run('git', args, options(cwd))).stdout.trim()
}
async function commit(cwd, message) {
  await git(cwd, '-c', 'core.autocrlf=false', 'add', '--', '.')
  await git(
    cwd,
    '-c',
    'user.name=OrgKit trial',
    '-c',
    'user.email=trial@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '-m',
    message,
  )
  const head = await git(cwd, 'rev-parse', 'HEAD')
  assert.match(head, /^[a-f0-9]{40,64}$/)
  return head
}
const initialize = (cwd) => git(cwd, 'init', '--quiet', '--template=', '--initial-branch=main')
const version = '1.0.0'
const component = 'partner/tickets'
const python = 'partner/adapter'
const contract = 'forge/queue@1.0.0'
const revision = 'forge/revision@1.0.0'
const desk = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'partner/desk',
  title: 'Review desk',
  version,
  requires: { head: revision },
  nodes: {
    tracker: { use: component + '@' + version, bindings: { head: '$parent.head' } },
    team: { use: 'forge/channel-log@1.0.0', bindings: { queue: 'tracker.queue' } },
  },
  provides: { queue: contract, channel: 'forge/channel@1.0.0' },
  exports: { queue: 'tracker.queue', channel: 'team.channel' },
}
const project = 'engineering'
const root = {
  apiVersion: 'orgkit/v1',
  kind: 'Blueprint',
  name: 'workspace/engineering',
  title: 'Engineering',
  version,
  nodes: {
    repo: { use: 'forge/git@1.0.0', inputs: { project } },
    desk: { use: desk.name + '@' + version, bindings: { head: 'repo.head' } },
  },
  provides: { head: revision, ...desk.provides },
  exports: { head: 'repo.head', queue: 'desk.queue', channel: 'desk.channel' },
  workflows: {
    review: { on: 'repo.head.changed', invoke: 'desk.queue.open', approval: true, attempts: 1 },
    notify: { on: 'desk.queue.created', invoke: 'desk.channel.post', approval: true, attempts: 1 },
  },
}

async function unpack() {
  const sample = example('project-transfer/sample')
  const hash = (await readFile(join(sample, 'SHA256.txt'), 'utf8')).trim()
  const args = [
    'unpack-blueprint',
    join(sample, 'review.json'),
    local,
    '--policy',
    join(sample, 'trust.json'),
    '--sha256',
    hash,
  ]
  const preview = await receive(...args)
  assert.equal(preview.root, 'lab/review@1.0.0')
  const { output } = await receive(...args, '--review', preview.review)
  assert.deepEqual((await read(output)).providers, {})
  return output
}

async function publish(input) {
  const before = await readFile(input)
  const send = (...args) => orgkit(author, ...args)
  await send(
    'starter',
    'adapter',
    component,
    repo,
    '--policy',
    input,
    '--from',
    'forge/tickets@1.0.0',
    '--language',
    'python',
  )
  const generated = await read(join(repo, 'component.json'))
  const catalog = await send('catalog', 'forge/tickets', '--policy', input)
  const original = catalog.find((p) => p.manifest.name === 'forge/tickets').manifest
  assert.equal(generated.name, component)
  assert.equal(generated.provider, component)
  for (const field of ['inputs', 'requires', 'provides'])
    assert.deepEqual(generated[field], original[field])
  assert.deepEqual(await read(join(repo, 'adapter/routes.json')), {
    name: component,
    actions: { queue: ['open', 'recent'] },
    events: { queue: ['created'] },
  })
  assert.deepEqual(await readFile(input), before)
  await copyFile(example('adapter-author/tickets.py'), join(repo, 'adapter/handlers.py'))
  await save(join(repo, 'desk.json'), desk)
  await initialize(repo)
  const head = await commit(repo, 'Publish the Python review desk')
  // Review the adapter against the Git tree, including the generated SDK and routes.
  const paths = (await git(repo, 'ls-tree', '-r', '--name-only', head, '--', 'adapter')).split('\n')
  const expected = []
  for (const name of paths) {
    const { stdout } = await run('git', ['show', head + ':' + name], {
      ...options(repo),
      encoding: 'buffer',
    })
    expected.push([name.slice('adapter/'.length), sha(stdout)])
  }
  assert.deepEqual(
    expected.map(([name]) => name),
    ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json'],
  )
  const reviewed = await send('review-adapter', repo, '--policy', input)
  assert.equal(reviewed.component, component + '@' + version)
  assert.equal(reviewed.entry, 'adapter.py')
  assert.equal(reviewed.handlerChanged, true)
  assert.equal(reviewed.executed, false)
  assert.equal(reviewed.providerGrantsAdded, 0)
  assert.deepEqual(reviewed.files, expected)
  assert.equal(reviewed.inventory, sha(JSON.stringify(expected)))
  assert.deepEqual(await readFile(input), before)
  const provenance = {
    source: pathToFileURL(repo).href,
    revision: head,
    builder: 'portable-fixture',
    license: 'MIT',
  }
  await save(join(author, 'build.json'), { entry: reviewed.entry, ...provenance })
  await send('keygen', 'partner')
  const signing = ['registry', '--key', 'partner.key']
  const releases = [
    await send('publish', 'tickets/component.json', ...signing),
    await send('publish', 'tickets/desk.json', ...signing),
    await send('bundle', python, version, 'tickets/adapter', ...signing, '--provenance', 'build.json'),
  ]
  assert.equal(releases[0].sha256, reviewed.componentDigest)
  assert.equal(await git(repo, 'status', '--porcelain'), '')
  const { fingerprint } = await send('fingerprint', 'partner.pub')
  await copyFile(join(author, 'partner.pub'), join(local, 'partner.pub'))
  await cp(join(author, 'registry'), join(local, 'partner'), { recursive: true })
  const policy = await read(input)
  policy.sources.partner = {
    location: 'partner',
    publicKey: 'partner.pub',
    fingerprint,
    snapshot: Object.fromEntries(releases.map((e) => [e.name + '@' + e.version, e.sha256])),
  }
  const output = join(local, 'review.json')
  await save(output, policy)
  await clean(author)
  return { output, reviewed, provenance, fingerprint }
}

async function install({ output, reviewed, provenance, fingerprint }) {
  await save(path('root.json'), root)
  const forgeAdapter = await readFile(example('projects/provider.mjs'))
  for (const [name, readAction, writeAction] of [
    ['forge/git', 'revision#current'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
    [component, 'queue#recent', 'queue#open'],
  ]) {
    const external = name === component
    if (external)
      await refused(
        receive('plan', 'root.json', '--policy', output),
        /Provider denied: partner\/tickets/,
      )
    const folder = path('stage-' + name.split('/')[1])
    const adapter = external ? python : 'forge/project-adapter'
    const args = ['install', name + '@' + version, adapter + '@' + version, folder, '--policy', output]
    const plan = await receive(...args)
    assert.equal(plan.provider, name)
    assert.deepEqual(plan.actions, [])
    if (external) {
      assert.equal(plan.runner, 'python')
      assert.equal(plan.adapterSigner, fingerprint)
      assert.equal(plan.componentSigner, fingerprint)
      assert.deepEqual(plan.provenance, provenance)
      assert.equal(plan.componentDigest, reviewed.componentDigest)
      assert.deepEqual(plan.files, reviewed.files)
      assert.deepEqual(plan.inputs, { head: revision })
      assert.deepEqual(plan.outputs, { queue: contract })
    } else {
      assert.deepEqual(plan.files, [['adapter.mjs', sha(forgeAdapter)]])
    }
    for (const [file, hash] of plan.files)
      assert.equal(sha(await readFile(join(folder, 'code', file))), hash)
    const result = await receive(...args, '--review', plan.review)
    if (external)
      await refused(receive('plan', 'root.json', '--policy', result.output), /Provider action denied/)
    const policy = await read(result.output)
    const grant = policy.providers[name]
    if (external) assert.equal(grant.inventory, reviewed.inventory)
    assert.deepEqual(grant.packages, [name])
    assert.deepEqual(grant.actions, [])
    grant.readOnly = ['forge/' + readAction]
    grant.actions = writeAction ? [...grant.readOnly, 'forge/' + writeAction] : grant.readOnly
    grant.durableApply = [name]
    if (name === 'forge/git') grant.secretFiles = { REPOSITORY: path('repo.path') }
    output = join(local, 'approved-' + Object.keys(policy.providers).length + '.json')
    await save(output, policy)
  }
  assert.deepEqual(Object.keys((await read(output)).providers).sort(), [
    'forge/channel-log',
    'forge/git',
    component,
  ])
  return output
}

const planner = randomBytes(32).toString('hex')
const owner = randomBytes(32).toString('hex')
let hub, exited
async function start(policy) {
  step = 'hub'
  const identity = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { [project]: { permissions, actions } },
  })
  const routes = Object.fromEntries(
    Object.values(root.workflows).map((w) => [w.on + '->' + w.invoke, 'review']),
  )
  await save(path('hub.json'), {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'control',
    projects: {
      [project]: { policy, root: 'root.json', trustedLocal: true, dualControl: true, routes },
    },
    identities: {
      planner: identity('PLANNER', ['catalog', 'plan', 'destroy']),
      operator: identity(
        'OPERATOR',
        ['deploy', 'deliveries', 'reconcile', 'status', 'destroy', 'audit'],
        [
          'repo.head.current',
          'desk.queue.recent',
          'desk.queue.open',
          'desk.channel.recent',
          'desk.channel.post',
        ],
      ),
    },
  })
  hub = spawn(process.execPath, [cli, 'hub', 'hub.json'], {
    cwd: operator,
    env: { ...env, PLANNER: planner, OPERATOR: owner },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  exited = once(hub, 'exit')
  const [line] = await Promise.race([
    exited,
    once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
  ])
  const ready = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
  assert.ok(ready)
  const url = 'http://127.0.0.1:' + ready[1] + '/v1/projects/' + project + '/'
  return async (op, body = {}, token = owner, status = 200) => {
    step = 'hub ' + op
    const response = await fetch(url + op, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    })
    const result = await response.json()
    assert.equal(response.status, status)
    return result
  }
}

async function exercise(policy) {
  const checkout = path('checkout')
  await mkdir(checkout)
  await initialize(checkout)
  await writeFile(path('repo.path'), checkout, { flag: 'wx', mode: 0o600 })
  const call = await start(policy)
  const recent = async (port) =>
    (await call('invoke', { id: 'desk', port, action: 'recent', input: {} })).output
  const tickets = [],
    messages = []
  for (const number of [1, 2]) {
    await save(join(checkout, 'change-' + number + '.json'), { change: number })
    const head = await commit(checkout, 'Engineering change ' + number)
    if (number === 1) {
      const plan = await call('plan', { root, propose: true }, planner)
      assert.equal(plan.dualControl, true)
      await call('apply', { review: plan.review }, planner, 403)
      assert.equal((await call('apply', { review: plan.review })).resources.length, 3)
    } else {
      assert.notEqual(head, tickets[0].commit)
      await call('reconcile')
    }
    const current = { project, commit: head }
    assert.deepEqual(
      (await call('invoke', { id: 'repo', port: 'head', action: 'current', input: {} })).output,
      current,
    )
    const text = project + ' · Review ticket #' + number + ' opened for commit ' + head + '.'
    for (const [name, target] of [
      ['review', 'desk.queue.open'],
      ['notify', 'desk.channel.post'],
    ]) {
      const waiting = (await call('deliverypage', { status: 'waiting' })).items
      assert.equal(waiting.length, 1)
      const [job] = waiting
      assert.equal(job.name, name)
      assert.equal(job.target, target)
      assert.deepEqual(job.input, name === 'review' ? current : { ...current, number, text })
      const decision = { id: job.id, decision: 'approve' }
      await call('decide', decision, planner, 403)
      assert.deepEqual(await call('dispatch'), [])
      await call('decide', decision)
      assert.deepEqual(await call('dispatch'), [{ id: job.id, status: 'done' }])
      assert.deepEqual(await call('dispatch'), [])
      await call('reconcile')
      if (name === 'review') tickets.unshift({ ...current, number })
      else messages.unshift({ text, reference: 'local-' + job.id })
      assert.deepEqual(await recent('queue'), tickets)
      assert.deepEqual(await recent('channel'), messages)
    }
    await call('reconcile')
    assert.deepEqual(await call('dispatch'), [])
    const jobs = await call('deliveries')
    assert.equal(jobs.length, 2 * number)
    assert.ok(jobs.every((job) => job.status === 'done' && job.approver === 'operator'))
    if (number === 1) {
      // A changed non-entry file must invalidate the grant on a running Hub.
      const handler = path('stage-tickets/code/handlers.py')
      const original = await readFile(handler)
      await writeFile(handler, Buffer.concat([original, Buffer.from('\n# unreviewed change\n')]))
      const result = await call(
        'invoke',
        { id: 'desk', port: 'queue', action: 'recent', input: {} },
        owner,
        400,
      )
      assert.match(result.error, /Provider inventory changed/)
      await writeFile(handler, original)
      assert.deepEqual(await recent('queue'), tickets)
    }
  }
  assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
  const audit = (await call('audit')).items
  assert.equal(
    audit.filter(
      (e) => e.operation === 'approveDelivery' && e.outcome === 'succeeded' && e.actor === 'operator',
    ).length,
    4,
  )
  const { review } = await call('plan', { destroy: true, propose: true }, planner)
  assert.equal((await call('apply', { review, confirm: project })).removed.length, 3)
  assert.deepEqual(await call('status'), [])
  return {
    passed: true,
    runner: 'python',
    commits: 2,
    tickets: tickets.length,
    notices: messages.length,
    approvals: 4,
    unauthorizedDenied: true,
    changedHandlerDenied: true,
    remaining: 0,
  }
}

try {
  await mkdir(author)
  await mkdir(operator)
  const catalog = await unpack()
  const release = await publish(catalog)
  const policy = await install(release)
  console.log(JSON.stringify(await exercise(policy)))
} catch (error) {
  const line = error.stack?.match(/adapter\.mjs:(\d+):/)?.[1]
  console.error('Adapter qualification failed during ' + step + (line ? ' at line ' + line : ''))
  process.exitCode = 1
} finally {
  if (hub?.pid && hub.exitCode === null && hub.signalCode === null) {
    hub.kill()
    await exited
  }
  await clean(base)
}
