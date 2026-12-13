// SPDX-License-Identifier: MIT
// Share a reviewed portfolio between two disposable installations with distinct Git checkouts.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const cli = fileURLToPath(new URL('./portfolio.mjs', import.meta.url))
const run = promisify(execFile)
const timeout = (ms) => delay(ms, null, { ref: false })
const absent = (file) => assert.rejects(lstat(file), { code: 'ENOENT' })
const write = (file, value) => writeFile(file, JSON.stringify(value) + '\n', { mode: 0o600 })
const clean = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
const snapshot = (teams) => Promise.all(teams.map((team) => inventory(team.repository)))
const report = (head, state) => ({ ...head, creator: 'local-ci', context: 'project/verify', state })
let phase = 'temporary workspace'

// Include .git, tracked data and untracked work. No Git commands are needed after setup.
async function inventory(root) {
  const files = {}
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name)
    assert(entry.isFile() || entry.isDirectory())
    files[relative(root, file)] = entry.isDirectory()
      ? null
      : createHash('sha256')
          .update(await readFile(file))
          .digest('hex')
  }
  return files
}

async function repository(team, options, owner) {
  const git = async (...args) =>
    (await run('git', args, { ...options, cwd: team.repository, timeout: 30000 })).stdout.trim()
  await mkdir(team.repository, { mode: 0o700 })
  await git('init', '--quiet', '--template=', '--initial-branch=main')
  await write(join(team.repository, 'service.json'), { name: team.project, owner })
  await git('add', '--', 'service.json')
  await git(
    '-c',
    'user.name=Portfolio trial',
    '-c',
    'user.email=trial@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Register local service',
  )
  const commit = await git('rev-parse', '--verify', 'HEAD^{commit}')
  assert.match(commit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  await write(join(team.repository, 'local notes.json'), { draft: true })
  return { project: team.project, commit }
}

async function access(stream, temp) {
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    const match = /^Private login file (.+)$/.exec(line)
    if (!match) continue
    const file = match[1]
    const inside = relative(temp, await realpath(file))
    assert(isAbsolute(file) && inside && !isAbsolute(inside) && !inside.startsWith('..'))
    const [url, first, planner, second, operator] = (await readFile(file, 'utf8'))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/)
    assert(first === 'Planner' && second === 'Operator' && planner && operator && planner !== operator)
    return { file, url, planner, operator }
  }
}

async function exercise({ url, planner, operator }, teams, heads, adopted) {
  const [first, second] = teams
  const [a, b] = heads
  const prefix = (team) => (adopted ? 'source/' : '') + 'produkte/' + team.id
  async function call(route, data = {}, token = operator, expected = 200) {
    const response = await fetch(new URL('/v1/projects/betrieb/' + route, url), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
    })
    const body = await response.json()
    assert.equal(response.status, expected)
    return body
  }
  const action = async (team, port, action = 'current') =>
    (await call('invoke', { id: prefix(team), port, action, input: {} })).output
  async function waiting() {
    const { items, next } = await call('deliverypage')
    assert.equal(next, null)
    assert(items.every((job) => !job.obsolete && job.status === 'waiting'))
    assert.deepEqual(await call('dispatch'), [])
    return items
  }
  function review(job, team, head) {
    assert.equal(job.name, prefix(team) + '/review')
    assert.equal(job.target, prefix(team) + '/desk.queue.open')
    assert.deepEqual(job.input, head)
  }

  phase = 'separate proposal and deployment'
  assert.deepEqual(await call('status'), [])
  const { root, dualControl } = await call('workspace', {}, planner)
  assert.equal(dualControl, true)
  if (adopted) assert.equal(root.nodes.source.use, 'werkstatt/betrieb@1.0.0')
  const plan = await call('plan', { root, propose: true }, planner)
  assert.equal(plan.changes.length, 8)
  for (const team of teams)
    assert.equal(plan.changes.filter((c) => c.id.startsWith(prefix(team) + '/')).length, 4)
  const approval = { review: plan.review }
  await call('apply', approval, planner, 403)
  const deployed = await call('apply', approval)
  assert.equal(deployed.resources.length, 8)
  assert(deployed.resources.every((r) => r.status === 'ready'))

  phase = 'one successful check and one pending check'
  for (const [i, team] of teams.entries()) {
    assert.deepEqual(await action(team, 'head'), heads[i])
    assert.deepEqual(await action(team, 'result'), report(heads[i], i ? 'pending' : 'success'))
  }
  const initial = await waiting()
  assert.equal(initial.length, 1)
  review(initial[0], first, a)

  phase = 'wrong project with the correct Git commit'
  await write(second.report, report({ ...b, project: a.project }, 'success'))
  await call('reconcile')
  assert.deepEqual(await action(second, 'result'), report(b, 'unverified'))
  assert.deepEqual(await waiting(), initial)

  phase = 'corrected report and repeat reconciliation'
  await write(second.report, report(b, 'success'))
  await call('reconcile')
  assert.deepEqual(await action(second, 'result'), report(b, 'success'))
  const both = await waiting()
  assert.equal(both.length, 2)
  assert.deepEqual(
    both.find((j) => j.id === initial[0].id),
    initial[0],
  )
  review(
    both.find((j) => j.id !== initial[0].id),
    second,
    b,
  )
  await call('reconcile')
  assert.deepEqual(await waiting(), both)
  const status = await call('status')
  assert.equal(status.length, 8)
  assert(status.every((r) => r.healthy && r.phase === 'ready'))
  for (const team of teams) {
    assert.deepEqual(await action(team, 'queue', 'recent'), [])
    assert.deepEqual(await action(team, 'channel', 'recent'), [])
  }
  if (!adopted) return

  phase = 'recipient ticket approval leaves the notice unapproved'
  const decision = { id: initial[0].id, decision: 'approve' }
  await call('decide', decision, planner, 403)
  await call('decide', decision)
  assert.deepEqual(await call('dispatch'), [{ id: decision.id, status: 'done' }])
  await call('reconcile')
  const jobs = await call('deliveries')
  assert.equal(jobs.length, 3)
  const other = both.find((j) => j.id !== decision.id)
  assert.deepEqual(
    jobs.find((j) => j.id === other.id),
    other,
  )
  const notice = jobs.find((j) => j.name === prefix(first) + '/notify')
  assert.equal(notice.target, prefix(first) + '/desk.channel.post')
  assert.equal(notice.status, 'waiting')
  const ticket = { ...a, number: 1 }
  const { text, ...details } = notice.input
  assert.deepEqual(details, ticket)
  assert(text.includes(a.commit))
  assert.deepEqual(await call('dispatch'), [])
  assert.deepEqual(await action(first, 'queue', 'recent'), [ticket])
  assert.deepEqual(await action(second, 'queue', 'recent'), [])
  for (const team of teams) assert.deepEqual(await action(team, 'channel', 'recent'), [])
}

async function setup(options, owner) {
  phase = 'new ' + owner + ' workspace'
  const root = join(options.cwd, owner)
  await mkdir(root, { mode: 0o700 })
  const dir = join(root, 'Local portfolio')
  const file = join(root, 'Connections.json')
  const teams = [
    ['billing', 'Billing_v2.4-x'],
    ['stock', '2_Stock.eu'],
  ].map(([id, project]) => ({
    id,
    project,
    repository: join(root, id + ' checkout'),
    report: join(root, id + ' check.json'),
  }))
  phase = 'isolated Git repositories and local reports'
  const heads = []
  for (const team of teams) {
    const head = await repository(team, options, owner)
    await write(team.report, report(head, heads.length ? 'pending' : 'success'))
    heads.push(head)
  }
  assert.notEqual(heads[0].commit, heads[1].commit)
  await write(file, { teams })
  return { root, dir, file, teams, heads, before: await snapshot(teams) }
}

async function install(command, options, { root, dir, file, teams }) {
  const init = (...args) => command('init', dir, file, ...args)
  phase = 'review before installation'
  const preview = JSON.parse((await init()).stdout)
  assert.deepEqual(preview.teams, teams)
  assert.equal(preview.dir, dir)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  await absent(dir)
  for (const key of ['repository', 'report']) {
    phase = 'duplicate ' + key + ' refused'
    await write(file, { teams: [teams[0], { ...teams[1], [key]: teams[0][key] }] })
    await assert.rejects(init(), { code: 1 })
    await absent(dir)
  }
  phase = 'changed configuration refused'
  // Both configurations are valid. A different team path must invalidate the old review.
  await write(file, { teams: [teams[0], { ...teams[1], id: 'warehouse' }] })
  const changed = JSON.parse((await init()).stdout)
  assert.notEqual(changed.review, preview.review)
  await assert.rejects(init('--review', preview.review), { code: 1 })
  await absent(dir)
  phase = 'reviewed installation'
  await write(file, { teams })
  async function swapped(fn) {
    // Both directories remain within this test. Never move a user's working tree.
    const meta = join(teams[0].repository, '.git')
    const original = join(root, 'saved metadata')
    await rename(meta, original)
    try {
      await mkdir(meta)
      try {
        await fn()
      } finally {
        await rmdir(meta)
      }
    } finally {
      await rename(original, meta)
    }
  }
  phase = 'replaced checkout refused before installation'
  await swapped(async () => {
    const changed = JSON.parse((await init()).stdout)
    assert.notEqual(changed.identities, preview.identities)
    await assert.rejects(init('--review', preview.review), { code: 1 })
    await absent(dir)
  })
  await init('--review', preview.review)
  phase = 'replaced checkout refused before startup'
  await swapped(async () => {
    await assert.rejects(
      run(process.execPath, [cli, 'start', dir, '--stdio-lifetime'], { ...options, timeout: 15000 }),
      (e) => e.code === 1 && /Checkout identity changed/.test(e.stderr),
    )
    await absent(join(dir, 'betrieb.lock'))
  })
}

async function session(options, { dir, teams, heads, before }, adopted = false) {
  phase = 'loopback Hub startup'
  const proc = spawn(process.execPath, [cli, 'start', dir, '--stdio-lifetime'], {
    ...options,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const closed = once(proc, 'close')
  proc.stdin.on('error', () => {})
  let card
  try {
    card = await Promise.race([access(proc.stdout, options.cwd), timeout(75000)])
    assert(card)
    proc.stdout.resume()
    await exercise(card, teams, heads, adopted)
    phase = 'private login removal on stop'
  } finally {
    proc.stdin.end()
    const result = await Promise.race([closed, timeout(30000)])
    if (!result) {
      proc.kill()
      await closed
    }
    assert.equal(result?.[0], 0)
    if (card) await absent(card.file)
  }
  phase = 'unchanged Git worktrees and reports'
  assert.deepEqual(await snapshot(teams), before)
  for (const [i, team] of teams.entries())
    assert.deepEqual(JSON.parse(await readFile(team.report, 'utf8')), report(heads[i], 'success'))
}

async function share(command, { dir, teams }, outbox) {
  phase = 'reviewed share of signed project codes'
  const args = ['share', dir, outbox]
  const preview = JSON.parse((await command(...args)).stdout)
  assert.deepEqual(
    preview.teams,
    teams.map(({ id, project }) => ({ id, project })),
  )
  assert.match(preview.sha256, /^[a-f0-9]{64}$/)
  assert.match(preview.fingerprints.werkstatt, /^[a-f0-9]{64}$/)
  assert.notEqual(preview.fingerprints.werkstatt, preview.fingerprints.forge)
  await absent(outbox)
  const published = JSON.parse((await command(...args, '--review', preview.review)).stdout)
  assert.equal(published.sha256, preview.sha256)
  assert.equal(published.exported, true)
  const bytes = await readFile(join(outbox, 'blueprint.json'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), preview.sha256)
  return preview
}

async function adopt(command, { dir, file, teams }, outbox, { sha256, fingerprints }, deny) {
  const publisher = fingerprints.werkstatt
  const args = (digest = sha256, sender = publisher) => [
    'adopt',
    dir,
    file,
    '--from',
    outbox,
    '--sha256',
    digest,
    '--publisher',
    sender,
  ]
  const refuse = async (...attempt) => {
    await assert.rejects(command(...attempt), { code: 1 })
    await absent(dir)
  }
  const different = (hash) => (hash[0] === '0' ? '1' : '0') + hash.slice(1)
  phase = 'wrong archive digest'
  await refuse(...args(different(sha256)))
  phase = 'wrong publisher'
  await refuse(...args(sha256, different(publisher)))
  phase = 'different receiver project'
  await write(file, { teams: [teams[0], { ...teams[1], project: 'Other' }] })
  await refuse(...args())
  await write(file, { teams })

  phase = 'verified recipient connections'
  const preview = JSON.parse((await command(...args())).stdout)
  assert.equal(preview.sha256, sha256)
  assert.equal(preview.publisher, publisher)
  assert.deepEqual(preview.teams, teams)
  assert.equal(preview.dir, dir)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  await absent(dir)
  phase = 'incorrect adoption confirmation'
  await refuse(...args(), '--review', different(preview.review))
  const approve = [...args(), '--review', preview.review]
  if (deny) {
    phase = 'recipient withdrawal after import review'
    await deny(async () => {
      await assert.rejects(command(...approve), (e) =>
        /Revoked release forge\/tickets@1\.0\.0/.test(e.stderr),
      )
      await absent(dir)
    })
  }
  phase = 'archive changed after review'
  const archive = join(outbox, 'blueprint.json')
  const bytes = await readFile(archive)
  await writeFile(archive, Buffer.concat([bytes, Buffer.from('\n')]))
  try {
    await refuse(...approve)
  } finally {
    await writeFile(archive, bytes)
  }
  phase = 'reviewed adoption'
  await command(...approve)
}

// Exercise the operator baseline only in a disposable trial with no configured list.
// Never change an existing operator setting or write to an operator-provided file.
async function trialBaseline(options, outbox) {
  if (options.env.ORGKIT_REVOCATIONS !== undefined) return
  const baseline = join(options.cwd, 'Local withdrawals.json')
  const archive = JSON.parse(await readFile(join(outbox, 'blueprint.json'), 'utf8'))
  const { sha256 } = archive.records.find((r) => r.entry.name === 'forge/tickets').entry
  const unrelated = 'a'.repeat(64)
  const update = (revoked) =>
    writeFile(
      baseline,
      JSON.stringify(
        {
          apiVersion: 'orgkit/revocations-v1',
          publishers: [
            {
              namespace: 'forge',
              fingerprint: '13cdd40a6160f5703651173c46f41927566492d3429d860e9d15c2daaceae62b',
              revoked,
            },
          ],
        },
        null,
        2,
      ) + '\n',
      { mode: 0o600 },
    )
  await update([unrelated])
  options.env.ORGKIT_REVOCATIONS = baseline
  return async (verify) => {
    await update([unrelated, sha256])
    try {
      await verify()
    } finally {
      await update([unrelated])
    }
  }
}

async function proof(temp) {
  const options = {
    cwd: temp,
    windowsHide: true,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: temp,
      USERPROFILE: temp,
      TMP: temp,
      TEMP: temp,
      TMPDIR: temp,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      ...(process.env.ORGKIT_REVOCATIONS !== undefined && {
        ORGKIT_REVOCATIONS: process.env.ORGKIT_REVOCATIONS,
      }),
      ...(process.env.ORGKIT_RUNTIME !== undefined && { ORGKIT_RUNTIME: process.env.ORGKIT_RUNTIME }),
    },
  }
  const command = (...args) => run(process.execPath, [cli, ...args], { ...options, timeout: 240000 })
  const [mode, folder, sha256, publisher] = process.argv.slice(2)
  let sender, released
  const outbox = join(temp, 'Shared design')
  if (mode === 'receive') {
    phase = 'reading the separate runner transfer'
    assert(
      process.argv.length === 6 &&
        isAbsolute(folder) &&
        /^[a-f0-9]{64}$/.test(sha256) &&
        /^[a-f0-9]{64}$/.test(publisher),
    )
    released = { sha256, fingerprints: { werkstatt: publisher } }
    await mkdir(outbox, { mode: 0o700 })
    // All negative tests change a private copy. Never edit incoming files.
    for (const name of ['blueprint.json', 'werkstatt.pub', 'forge.pub']) {
      const src = join(folder, name)
      const info = await lstat(src)
      assert(info.isFile() && info.size < 1024 * 1024)
      await writeFile(join(outbox, name), await readFile(src), { mode: 0o600, flag: 'wx' })
    }
  } else {
    assert(
      process.argv.length === 2 || (mode === 'send' && process.argv.length === 4 && isAbsolute(folder)),
    )
    sender = await setup(options, 'sender')
    await install(command, options, sender)
    await session(options, sender)
    released = await share(command, sender, mode === 'send' ? folder : outbox)
    // Remove only our own synthetic sender, including both worktrees and reports.
    phase = 'removing the sender before adoption'
    assert.equal(await realpath(sender.root), join(temp, 'sender'))
    await clean(sender.root)
    await absent(sender.root)
    if (mode === 'send')
      return {
        sent: true,
        sha256: released.sha256,
        publisher: released.fingerprints.werkstatt,
        swappedCheckoutBlocked: true,
      }
  }
  const receiver = await setup(options, 'receiver')
  if (sender) assert.equal(new Set([...sender.heads, ...receiver.heads].map((h) => h.commit)).size, 4)
  const deny = await trialBaseline(options, outbox)
  await adopt(command, receiver, outbox, released, deny)
  phase = 'checking the local adapter publisher and the original signatures'
  const installed = JSON.parse(
    await readFile(join(receiver.dir, 'installation/betrieb-policy.json'), 'utf8'),
  )
  assert.equal(installed.sources.werkstatt.fingerprint, released.fingerprints.werkstatt)
  assert.equal(new Set(Object.values(installed.sources).map((v) => v.fingerprint)).size, 3)
  assert.equal(Object.keys(installed.providers).length, 4)
  for (const grant of Object.values(installed.providers)) {
    assert.equal(grant.origin.namespace, 'local')
    assert.equal(grant.origin.signer, installed.sources.local.fingerprint)
  }
  await session(options, receiver, true)
  const copy = join(temp, 'Shared again')
  const forwarded = await share(command, receiver, copy)
  assert.equal(forwarded.sha256, released.sha256)
  assert.equal(forwarded.fingerprints.werkstatt, released.fingerprints.werkstatt)
  assert.equal(forwarded.fingerprints.forge, installed.sources.forge.fingerprint)
  if (sender) assert.deepEqual(forwarded.fingerprints, released.fingerprints)
  if (deny) {
    phase = 'local withdrawals stay private'
    assert.deepEqual(installed.sources.forge.revoked, ['a'.repeat(64)])
    const shared = JSON.parse(await readFile(join(copy, 'trust.json'), 'utf8'))
    assert.equal(shared.sources.forge.revoked, undefined)
    phase = 'recipient withdrawal after export review'
    const target = join(temp, 'Withdrawn')
    const args = ['share', receiver.dir, target]
    const preview = JSON.parse((await command(...args)).stdout)
    await deny(async () => {
      await assert.rejects(command(...args, '--review', preview.review), (e) =>
        /Revoked release forge\/tickets@1\.0\.0/.test(e.stderr),
      )
      await absent(target)
    })
  }
  return {
    adopted: true,
    identicalExport: true,
    localRevocationsTested: Boolean(deny),
    sha256: forwarded.sha256,
    publisher: forwarded.fingerprints.werkstatt,
    localAdapters: true,
    recipientTicket: 1,
    waiting: 2,
    ...(sender && { swappedCheckoutBlocked: true }),
  }
}

try {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'ok portfolio-')))
  let result
  try {
    result = await proof(temp)
  } finally {
    await clean(temp)
  }
  console.log(
    JSON.stringify({
      passed: true,
      projects: 2,
      resources: 8,
      wrongProjectBlocked: true,
      unchangedRepositories: true,
      loginRemoved: true,
      ...result,
    }),
  )
} catch {
  // Child process errors and HTTP responses may contain private details.
  console.error('Configured portfolio check failed during ' + phase + '.')
  process.exitCode = 1
}
