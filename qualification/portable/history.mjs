// Standalone consumer of a trusted installed runtime. Requires Git, Python and loopback.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs, promisify } from 'node:util'

const { values, positionals } = parseArgs({
  options: {
    studio: { type: 'boolean' },
    teams: { type: 'boolean' },
    ordered: { type: 'boolean' },
    'stdio-lifetime': { type: 'boolean' },
  },
  allowPositionals: true,
})
const main = import.meta.main ?? pathToFileURL(process.argv[1]).href === import.meta.url
assert(
  positionals.length <= 1,
  main
    ? 'Usage: node qualification/portable/history.mjs [runtime] [--teams] [--studio]'
    : 'Usage: node qualification/portable/recovery.mjs [runtime] [--ordered] [--studio]',
)
assert(!values.teams || main, 'Use --teams only with history.mjs')
assert(!values.ordered || !main, 'Use --ordered only with recovery.mjs')
assert(!values['stdio-lifetime'] || values.studio, 'Use --stdio-lifetime with --studio')
// A host that embeds Studio can close the input pipe, even during setup.
const stopped = new AbortController()
const stopSession = () => stopped.abort()
if (values.studio) {
  process.once('SIGINT', stopSession)
  process.once('SIGTERM', stopSession)
}
if (values['stdio-lifetime']) {
  process.stdin.once('end', stopSession)
  process.stdin.resume()
}
const runtime = resolve(positionals[0] ?? fileURLToPath(new URL('../..', import.meta.url)))
const cli = join(runtime, 'bin/orgkit.js')
const example = (name) => join(runtime, 'examples', name)
const base = await mkdtemp(join(tmpdir(), 'okh-'))
const author = join(base, 'a')
const operator = join(base, 'o')
const path = (name) => join(operator, name)
const checkout = path('git')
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
  stopped.signal.throwIfAborted()
  step = args[0]
  return JSON.parse((await run(process.execPath, [cli, ...args], options(cwd))).stdout)
}
const receive = (...args) => orgkit(operator, ...args)
async function git(cwd, ...args) {
  stopped.signal.throwIfAborted()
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

const project = 'engineering'
const workspace = values.teams ? 'teams' : 'engineering'
const workspaceDir = values.ordered ? 'git-cursor' : 'ticket-history'
const reader = values.ordered ? 'forge/git-cursor' : 'forge/git'
const node = 'forge/tickets'
const python = 'partner/tickets'
const version = '1.1.0'
const history = 'records/ticket-history@1.0.0'
const revision = 'forge/revision@1.0.0'
const queue = 'forge/queue@1.0.0'

let template
function blueprint(name, transfer = false) {
  const root = structuredClone(template)
  root.nodes.tracker.use = name + '@' + version
  if (transfer) root.nodes.tracker.transfer = 'history'
  return root
}

// Match the complete signed payload to the committed tree, including generated SDK files.
async function inventory(repo, head, folder) {
  const paths = (await git(repo, 'ls-tree', '-r', '--name-only', head, '--', folder)).split('\n')
  const files = []
  for (const name of paths) {
    const { stdout } = await run('git', ['show', head + ':' + name], {
      ...options(repo),
      encoding: 'buffer',
    })
    files.push([name.slice(folder.length + 1), sha(stdout)])
  }
  return files
}

async function publish() {
  const sources = {},
    bundles = {}
  const send = (...args) => orgkit(author, ...args)
  const repo = (ns) => join(author, ns)
  const release = async (ns, ...args) => {
    const { name, version, sha256 } = await send(
      ...args,
      sources[ns].location,
      '--key',
      repo(ns) + '.key',
    )
    sources[ns].snapshot[name + '@' + version] = sha256
    return sha256
  }
  async function bundle(ns, name, version, folder, head, entry, review) {
    const provenance = {
      source: pathToFileURL(repo(ns)).href,
      revision: head,
      builder: 'portable-fixture',
      license: 'MIT',
    }
    const build = repo(ns) + '-' + name + '.json'
    await save(build, { entry, ...provenance })
    const files = await inventory(repo(ns), head, folder)
    if (review) assert.deepEqual(review.files, files)
    const adapter = ns + '/' + name
    await release(ns, 'bundle', adapter, version, join(repo(ns), folder), '--provenance', build)
    await assertClean(ns)
    bundles[adapter] = { provenance, files, version, review }
  }
  const assertClean = async (ns) => assert.equal(await git(repo(ns), 'status', '--porcelain'), '')
  for (const ns of ['forge', 'records', 'partner', 'workspace']) {
    await mkdir(repo(ns))
    await initialize(repo(ns))
    await send('keygen', ns)
    const publicKey = repo(ns) + '.pub'
    const { fingerprint } = await send('fingerprint', publicKey)
    sources[ns] = { location: repo(ns) + '-registry', publicKey, fingerprint, snapshot: {} }
  }
  assert.equal(new Set(Object.values(sources).map((s) => s.fingerprint)).size, 4)
  for (const [ns, dir, manifests] of [
    ['forge', 'projects/catalog', ['revision', 'queue', 'channel', 'git', 'channel-log']],
    ['records', 'ticket-history', ['history', 'reference']],
    ['workspace', workspaceDir, [workspace]],
  ]) {
    for (const name of manifests) {
      const source = values.ordered && name === 'git' ? 'git-cursor' : dir
      await copyFile(example(source + '/' + name + '.json'), join(repo(ns), name + '.json'))
    }
    if (ns === 'forge') {
      await mkdir(join(repo(ns), 'project'))
      await copyFile(example('projects/provider.mjs'), join(repo(ns), 'project/provider.mjs'))
      if (values.ordered) {
        await mkdir(join(repo(ns), 'cursor'))
        await copyFile(example('git-cursor/provider.mjs'), join(repo(ns), 'cursor/provider.mjs'))
      }
    }
    const head = await commit(repo(ns), 'Publish contracts and project tools')
    for (const name of manifests) await release(ns, 'publish', join(repo(ns), name + '.json'))
    if (ns === 'forge') await bundle(ns, 'project-adapter', '1.0.0', 'project', head, 'provider.mjs')
    if (ns === 'forge' && values.ordered)
      await bundle(ns, 'cursor-adapter', '1.0.1', 'cursor', head, 'provider.mjs')
  }
  const policy = join(author, 'contracts.json')
  await save(policy, { sources: { forge: sources.forge, records: sources.records }, providers: {} })
  for (const [ns, language, handler, extension] of [
    ['forge', 'node', 'ticket-history/handlers.mjs', 'mjs'],
    ['partner', 'python', 'adapter-author/tickets.py', 'py'],
  ]) {
    const folder = join(repo(ns), 't')
    const name = ns + '/tickets'
    await send(
      'starter',
      'adapter',
      name,
      folder,
      '--policy',
      policy,
      '--from',
      'records/reference@1.0.0',
      '--language',
      language,
    )
    const file = join(folder, 'component.json')
    await writeFile(file, JSON.stringify({ ...(await read(file)), version }, null, 2) + '\n')
    await copyFile(example(handler), join(folder, 'adapter/handlers.' + extension))
    const head = await commit(repo(ns), 'Implement portable ticket history in ' + language)
    const review = await send('review-adapter', folder, '--policy', policy)
    assert.equal(review.component, name + '@' + version)
    assert.equal(review.handlerChanged, true)
    assert.equal(review.executed, false)
    assert.equal(review.providerGrantsAdded, 0)
    assert.equal(review.source.signer, sources.records.fingerprint)
    assert.equal(review.provides.history.sha256, sources.records.snapshot[history])
    assert.equal(await release(ns, 'publish', file), review.componentDigest)
    await bundle(ns, 'ticket-adapter', version, 't/adapter', head, review.entry, review)
  }
  // The consumer gets only public keys and frozen local copies, never signing keys.
  for (const [ns, source] of Object.entries(sources)) {
    await copyFile(source.publicKey, path(ns + '.pub'))
    await cp(source.location, path(ns), { recursive: true })
    sources[ns] = { ...source, publicKey: ns + '.pub', location: ns }
  }
  await save(path('trust.json'), { sources, providers: {} })
  await clean(author)
  const ref = values.ordered ? 'workspace/ordered' : 'workspace/' + workspace
  const [offer] = await receive('catalog', ref, '--policy', 'trust.json')
  assert.equal(offer.signer, sources.workspace.fingerprint)
  assert.equal(offer.sha256, sources.workspace.snapshot[ref + '@1.0.0'])
  assert.deepEqual(offer.manifest, await read(example(workspaceDir + '/' + workspace + '.json')))
  template = offer.manifest
  return { sources, bundles }
}

async function migrationRoutes(sources, resource) {
  const route = (from, to) => ({
    resource,
    port: 'history',
    contract: history,
    contractSha256: sources.records.snapshot[history],
    from,
    fromSha256: sources[from.split('/')[0]].snapshot[from],
    to,
    toSha256: sources[to.split('/')[0]].snapshot[to],
  })
  const from = node + '@' + version
  const to = python + '@' + version
  const forward = await receive(
    'migration-route',
    resource,
    'history',
    from,
    to,
    '--policy',
    'trust.json',
  )
  assert.deepEqual(forward, route(from, to))
  return [forward, route(to, from)]
}

async function install({ sources, bundles }, approved) {
  let policy = path('trust.json')
  let index = 0
  for (const [name, adapter] of [
    [reader, values.ordered ? 'forge/cursor-adapter' : 'forge/project-adapter'],
    ['forge/channel-log', 'forge/project-adapter'],
    [node, 'forge/ticket-adapter'],
    [python, 'partner/ticket-adapter'],
  ]) {
    const { version: adapterVersion, files, provenance, review } = bundles[adapter]
    const componentVersion = name === node || name === python ? version : '1.0.0'
    const componentRef = name + '@' + componentVersion
    const adapterRef = adapter + '@' + adapterVersion
    const args = ['install', componentRef, adapterRef, path('s' + ++index), '--policy', policy]
    const plan = await receive(...args)
    const publisher = sources[name.split('/')[0]]
    assert.equal(plan.provider, name)
    assert.equal(plan.component, componentRef)
    assert.equal(plan.adapter, adapterRef)
    assert.equal(plan.componentDigest, publisher.snapshot[componentRef])
    assert.equal(plan.release, publisher.snapshot[adapterRef])
    assert.equal(plan.adapterSigner, publisher.fingerprint)
    assert.equal(plan.componentSigner, publisher.fingerprint)
    assert.deepEqual(plan.provenance, provenance)
    assert.deepEqual(plan.files, files)
    assert.deepEqual(plan.actions, [])
    if (review) {
      assert.equal(plan.componentDigest, review.componentDigest)
      assert.equal(plan.runner, review.language)
      assert.deepEqual(plan.inputs, { head: revision })
      assert.deepEqual(plan.outputs, { queue, history })
    }
    policy = (await receive(...args, '--review', plan.review)).output
  }
  const final = await read(policy)
  for (const [name, readAction, writeAction] of [
    [reader, 'revision#current'],
    ['forge/channel-log', 'channel#recent', 'channel#post'],
    [node, 'queue#recent', 'queue#open'],
    [python, 'queue#recent', 'queue#open'],
  ]) {
    const grant = final.providers[name]
    grant.readOnly = ['forge/' + readAction]
    grant.actions = writeAction ? [...grant.readOnly, 'forge/' + writeAction] : grant.readOnly
    grant.durableApply = [name]
    if (name === reader) {
      grant.secretFiles = { REPOSITORY: path('repo.path') }
      if (values.ordered) grant.checkpointSources = [name]
    }
    if (name === node || name === python) {
      grant.migrate = [history]
      grant.migrationRoutes = approved
    }
  }
  await save(path('approved.json'), final)
}

const planner = randomBytes(32).toString('hex')
const owner = randomBytes(32).toString('hex')
let hub, exited, call, studio
async function prepare(root = blueprint(node)) {
  await mkdir(checkout)
  await initialize(checkout)
  await writeFile(path('repo.path'), checkout, { flag: 'wx', mode: 0o600 })
  await save(path('root.json'), root)
  await save(path('stores.json'), { control: 'c' })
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
    storage: 'c',
    projects: {
      [project]: {
        policy: 'approved.json',
        root: 'root.json',
        trustedLocal: true,
        dualControl: true,
        protectDeliveries: true,
        routes,
      },
    },
    identities: {
      planner: identity('PLANNER', ['catalog', 'plan', 'destroy']),
      operator: identity(
        'OPERATOR',
        [
          'catalog',
          'history',
          'deploy',
          'deliveries',
          'reconcile',
          'status',
          'destroy',
          'audit',
          'events',
        ],
        (values.teams ? ['-a', '-b'] : ['']).flatMap((suffix) => [
          'repo' + suffix + '.head.current',
          'tracker' + suffix + '.queue.recent',
          'tracker' + suffix + '.queue.open',
          'team' + suffix + '.channel.recent',
          'team' + suffix + '.channel.post',
        ]),
      ),
    },
  })
}

async function start(config = 'hub.json', credentials = {}) {
  stopped.signal.throwIfAborted()
  step = 'hub'
  hub = spawn(process.execPath, [cli, 'hub', config], {
    cwd: operator,
    env: { ...env, ...credentials, PLANNER: planner, OPERATOR: owner },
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
  studio = 'http://127.0.0.1:' + ready[1]
  const url = studio + '/v1/projects/' + project + '/'
  call = async (op, body = {}, token = owner, status = 200) => {
    stopped.signal.throwIfAborted()
    step = 'hub ' + op
    const response = await fetch(url + op, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    })
    const result = await response.json()
    if (values.ordered && response.status !== status && typeof result?.error === 'string') {
      // Only a fixed classification can reach the operator. Never print the reply.
      const error = result.error
      if (/^repo (apply|invoke): Git /.test(error)) {
        const cause = error.includes('timed out')
          ? 'command timeout'
          : error.includes('cursor database')
            ? 'cursor storage'
            : error.includes('executable unavailable')
              ? 'Git installation'
              : 'checkout or history'
        step += ' (Git reader, ' + cause + ')'
      }
    }
    assert.equal(response.status, status)
    return result
  }
}

async function stop() {
  if (hub?.pid && hub.exitCode === null && hub.signalCode === null) {
    hub.kill()
    await exited
  }
}

// Inspect only the public backup inventory, never unpack the private ticket data.
async function checkpoint(label) {
  await stop()
  const folder = path(label)
  const { sha256 } = await receive('backup', 'stores.json', folder)
  const manifest = await read(join(folder, 'manifest.json'))
  assert.equal(sha(JSON.stringify(manifest)), sha256)
  await start()
  return new Map(manifest.stores.control)
}

const tickets = [],
  messages = [],
  revisions = []
const invoke = async (id, port, action) => (await call('invoke', { id, port, action, input: {} })).output
const notice = ({ project, commit, number }) => ({
  project,
  commit,
  number,
  text: project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.',
})
async function verify(announced) {
  assert.deepEqual(await invoke('repo', 'head', 'current'), revisions.at(-1))
  assert.deepEqual(await invoke('tracker', 'queue', 'recent'), tickets.toReversed())
  assert.deepEqual(await invoke('team', 'channel', 'recent'), messages.toReversed())
  const { items } = await call('events')
  const events = (type) =>
    items.filter((e) => e.type === 'orgkit.forge.' + type + '.v1').map((e) => e.data)
  assert.deepEqual(events('revision.changed'), revisions)
  assert.deepEqual(events('queue.created'), tickets.slice(0, announced).map(notice))
  assert.equal(items.length, revisions.length + announced)
}

async function deploy(to, from, route) {
  const root = blueprint(to, !!from)
  const plan = await call('plan', { root, propose: true }, planner)
  assert.equal(plan.dualControl, true)
  const tracker = plan.changes.find((change) => change.id === 'tracker')
  assert.equal(tracker.package, to)
  assert.equal(tracker.operation, from ? 'transfer' : 'create')
  if (from) {
    assert.equal(tracker.from, from)
    assert.equal(tracker.port, 'history')
    assert.equal(tracker.contract, history)
    assert.deepEqual(tracker.migrationRoute, route)
    assert.equal(tracker.separateSnapshot, true)
    assert.equal(tracker.retained, true)
  }
  assert.ok(!plan.changes.some((change) => change.operation === 'remove'))
  const approval = { review: plan.review }
  await call('apply', approval, planner, 403)
  const result = await call('apply', approval)
  assert.deepEqual(result.changes, plan.changes)
  assert.deepEqual(result.resources.map((r) => r.id).sort(), ['repo', 'team', 'tracker'])
  assert.deepEqual(result.outputs, {
    head: revisions.at(-1),
    queue: { opened: tickets.length },
    channel: { tickets: tickets.length, messages: messages.length },
  })
  assert.doesNotMatch(JSON.stringify(result), /"(?:observed|delivery|emitted|snapshot)":/)
}

async function approve(name, target, input, count = 1) {
  const waiting = (await call('deliverypage', { status: 'waiting' })).items
  assert.equal(waiting.length, count)
  const job = waiting.find((item) => item.name === name)
  assert(job && !job.obsolete && job.attempts === 0)
  assert.equal(job.target, target)
  assert.deepEqual(job.input, input)
  const decision = { id: job.id, decision: 'approve' }
  await call('decide', decision, planner, 403)
  assert.deepEqual(await call('dispatch'), [])
  await call('decide', decision)
  assert.deepEqual(await call('dispatch'), [{ id: job.id, status: 'done' }])
  assert.deepEqual(await call('dispatch'), [])
  return job.id
}

async function change(label) {
  await save(join(checkout, label + '.json'), { change: label })
  return commit(checkout, 'Engineering change ' + label)
}

async function approveTicket(current) {
  await approve('review', 'tracker.queue.open', current)
  tickets.push({ ...current, number: tickets.length + 1 })
}

async function open(label) {
  const current = { project, commit: await change(label) }
  revisions.push(current)
  if (label === 'A') await deploy(node)
  else await call('reconcile')
  const before = label === 'B' ? await checkpoint('before') : null
  await approveTicket(current)
  return before
}

async function approveNotice(count = 1) {
  const input = notice(tickets.at(-1))
  const id = await approve('notify', 'team.channel.post', input, count)
  messages.push({ text: input.text, reference: 'local-' + id })
}

async function notifyTeam(checkBlocked = false) {
  const proposal = { root: blueprint(node, true), propose: true }
  const reviewed = checkBlocked && (await call('plan', proposal, planner))
  await call('reconcile')
  await verify(tickets.length)
  if (checkBlocked) {
    // A proposal made while there were no deliveries must also be rechecked at apply.
    const expected =
      'Resolve or reject outstanding deliveries on changing workflow routes before transfer'
    assert.equal((await call('plan', proposal, planner, 400)).error, expected)
    assert.equal((await call('apply', { review: reviewed.review }, owner, 400)).error, expected)
  }
  await call('reconcile')
  await approveNotice()
  await call('reconcile')
  await verify(tickets.length)
  assert.deepEqual(await call('dispatch'), [])
  const jobs = await call('deliveries')
  assert.equal(jobs.length, 2 * tickets.length)
  assert.ok(jobs.every((j) => j.status === 'done' && j.approver === 'operator'))
}

// Only the upstream author writes the checkout. The operator never switches
// branches or detaches HEAD to make a pending migration or approval succeed.
async function duringPause() {
  const prior = revisions.at(-1)
  const incoming = []
  for (const label of ['C', 'D']) incoming.push({ project, commit: await change(label) })
  assert.equal(new Set([...revisions, ...incoming].map((r) => r.commit)).size, 4)
  const checkHead = async () => {
    assert.equal(await git(checkout, 'symbolic-ref', 'HEAD'), 'refs/heads/main')
    assert.equal(await git(checkout, 'rev-parse', 'HEAD'), incoming.at(-1).commit)
    assert.equal(await git(checkout, 'status', '--porcelain'), '')
  }
  await checkHead()
  return {
    prior,
    incoming,
    async catchUp() {
      await checkHead()
      for (const current of incoming) {
        revisions.push(current)
        await call('reconcile')
        await verify(tickets.length)
        // The prior ticket's notice and the next Git review can coexist.
        // Approving just the notice cannot let the reader skip that review.
        await approveNotice(2)
        const waiting = await call('deliveries')
        await call('reconcile')
        assert.deepEqual(await call('deliveries'), waiting)
        await verify(tickets.length)
        await approveTicket(current)
      }
      await notifyTeam()
      const jobs = await call('deliveries')
      assert.equal(jobs.length, 8)
      assert(jobs.every((job) => job.attempts === 1))
      await checkHead()
      return {
        orderedSource: true,
        commitsDuringPause: incoming.length,
        heldDuringRecovery: true,
        heldForApproval: true,
        replayedInOrder: incoming.length,
        checkoutUnchanged: true,
        duplicatesAfterReconcile: 0,
        tickets: tickets.length,
        notices: messages.length,
        approvals: jobs.length,
      }
    },
  }
}

// Optional handover after two real tickets. No approvals
// run in the background while the operator explores the replacement in Studio.
async function handover(paused = false) {
  const response = await fetch(studio, { redirect: 'error', signal: AbortSignal.timeout(10000) })
  assert.equal(response.status, 200, 'A built Studio is required')
  assert.match(await response.text(), /OrgKit/)
  for (const token of [planner, owner]) {
    const { root } = await call('workspace', {}, token)
    assert.equal(root.nodes[values.teams ? 'tracker-a' : 'tracker'].use, 'forge/tickets@1.1.0')
    if (values.ordered) assert.equal(root.nodes.repo.use, reader + '@1.0.0')
  }
  const guide = values.ordered
    ? 'docs/git-cursor.md'
    : paused
      ? 'docs/recovery.md'
      : values.teams
        ? 'docs/migrationswege.md'
        : 'docs/ticket-history.md'
  const tracker = values.teams ? 'Billing · tracker-a' : 'Tracker'
  const access = path('demo-access.txt')
  await writeFile(
    access,
    [
      studio,
      'Project engineering · One role per tab',
      '',
      'Planner',
      planner,
      '',
      'Operator',
      owner,
      '',
      paused
        ? 'Operations → Revisions → Review interrupted deployment → Submit recovery'
        : tracker + ' → Replace component → partner/tickets@1.1.0 → history',
      ...(values.ordered
        ? [
            'Two new commits wait automatically. After recovery choose Reconcile now to read the next one.',
          ]
        : []),
      'Follow ' + guide + '. Use disposable data only.',
      '',
    ].join('\n'),
    { flag: 'wx', mode: 0o600 },
  )
  stopped.signal.throwIfAborted()
  const stopRequested = Promise.race([once(stopped.signal, 'abort'), exited])
  console.log('OrgKit Studio ' + studio)
  console.log('Private login file ' + access)
  const progress = values.teams
    ? 'Two tickets. Stock notice awaiting approval.'
    : 'Two tickets, one team notice.'
  console.log(progress + ' Follow ' + guide + '.')
  if (values.ordered)
    console.log('Two new Git commits are waiting. Each review holds the reader until you decide.')
  console.log('Press Ctrl+C to stop the Hub and discard the temporary data.')
  await stopRequested
}

async function exercise(recover, routes) {
  if (values.teams) {
    const { runTeams } = await import('./history-teams.mjs')
    return runTeams({
      root: template,
      route: routes[0],
      showStudio: values.studio ? () => handover() : undefined,
      prepare,
      start,
      change,
      checkpoint,
      approve,
      notice,
      invoke,
      planner,
      owner,
      project,
      call: (...args) => call(...args),
    })
  }
  await prepare()
  await start()
  await open('A')
  await notifyTeam()

  // B is stored and approved but its "created" event has not been emitted.
  // Only the queue database changes between these two stopped-Hub backups.
  const before = await open('B')
  const after = await checkpoint('after')
  const projects = (files) =>
    [...files].filter(
      ([key]) => key.endsWith('/project.sqlite') || (values.ordered && key.endsWith('/cursor.sqlite')),
    )
  assert.equal(projects(before).length, 3)
  const changed = projects(after).filter(
    ([key, digest]) => before.has(key) && before.get(key) !== digest,
  )
  assert.equal(changed.length, 1)
  const [[original, nodeDigest]] = changed
  assert.ok(original.endsWith('/project.sqlite'))
  await verify(1)
  if (recover)
    return recover({
      original,
      nodeDigest,
      root: blueprint(python, true),
      showRecovery: values.studio ? () => handover(true) : undefined,
      duringPause: values.ordered ? duringPause : undefined,
    })
  if (values.studio) return handover()
  await deploy(python, node, routes[0])
  await verify(1)
  assert.equal((await call('deliveries')).length, 3)
  await notifyTeam(true)

  await open('C')
  await notifyTeam()
  const third = await checkpoint('third')
  assert.equal(third.get(original), nodeDigest)
  const pythonStores = [...third].filter(([key]) => key.endsWith('/tickets.sqlite'))
  assert.equal(pythonStores.length, 1)
  const [[imported, pythonDigest]] = pythonStores

  await deploy(node, python, routes[1])
  await call('reconcile')
  await verify(3)
  await open('D')
  await notifyTeam()
  const last = await checkpoint('last')
  assert.equal(last.get(original), nodeDigest)
  assert.equal(last.get(imported), pythonDigest)
  assert.equal(projects(last).length, 4)
  await verify(4)
  assert.equal((await call('status')).filter((r) => r.healthy).length, 3)
  const trail = []
  for (let cursor = 0; ;) {
    const page = await call('audit', { after: cursor })
    if (!page.items.length) break
    assert.ok(page.cursor > cursor)
    trail.push(...page.items)
    cursor = page.cursor
  }
  const approvals = trail.filter(
    (e) => e.operation === 'approveDelivery' && e.outcome === 'succeeded' && e.actor === 'operator',
  )
  assert.equal(approvals.length, 8)
  const { review } = await call('plan', { destroy: true, propose: true }, planner)
  assert.equal((await call('apply', { review, confirm: project })).removed.length, 3)
  assert.deepEqual(await call('status'), [])
  return {
    passed: true,
    runners: ['node', 'python', 'node'],
    commits: revisions.length,
    tickets: tickets.length,
    notices: messages.length,
    approvals: approvals.length,
    pendingEventRecovered: true,
    blockedPlanAndApply: true,
    retainedSources: 2,
  }
}

// The recovery trial reuses exactly the same signed releases and first two commits.
export {
  cli,
  env,
  operator,
  path,
  read,
  save,
  sha,
  receive,
  start,
  stop,
  call,
  planner,
  owner,
  python,
  project,
  verify,
  notifyTeam,
  open,
}

export async function runHistory(recover) {
  try {
    await mkdir(author)
    await mkdir(operator)
    const releases = await publish()
    const routes = await migrationRoutes(releases.sources, values.teams ? 'tracker-a' : 'tracker')
    await install(releases, routes)
    const report = await exercise(recover, routes)
    if (report) console.log(JSON.stringify(report))
  } catch (error) {
    if (error !== stopped.signal.reason) {
      const line = error.stack?.match(/(?:history(?:-teams)?|recovery)\.mjs:\d+/)?.[0]
      console.error('Ticket history qualification failed during ' + step + (line ? ' at ' + line : ''))
      process.exitCode = 1
    }
  } finally {
    if (values['stdio-lifetime']) process.stdin.pause()
    await stop()
    await clean(base)
  }
}

if (main) await runHistory()
