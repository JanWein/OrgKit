// SPDX-License-Identifier: MIT
// Local qualification for the exact synthetic Git, ticket and chat implementations.
// The recipient owns the policy and disposable state. Only the Hub may run adapters.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'

const original = '0c65d5baef0cde8c44efbfc6972c44524631f726e3bdf7fdb7224eaa347dcead'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const local = (file) => isAbsolute(file) && !/^[\\/]{2}/.test(file)
const save = (file, data) => writeFile(file, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
const routes = {
  'imported/repo.head.changed->imported/desk.queue.open': 'review',
  'imported/desk.queue.created->imported/desk.channel.post': 'review',
}
const providers = {
  'forge/git': [['imported/repo'], 'head', 'revision', 'current'],
  'issues/tickets': [['imported/desk/tracker'], 'queue', 'queue', 'recent', 'open'],
  'chat/channel-log': [['imported/desk/team'], 'channel', 'channel', 'recent', 'post'],
}
const actions = [
  'imported/desk.queue.recent',
  'imported/desk.queue.open',
  'imported/desk.channel.recent',
  'imported/desk.channel.post',
]

async function bytes(file) {
  const info = await lstat(file)
  assert(info.isFile() && info.size > 0 && info.size <= 1024 * 1024)
  const data = await readFile(file)
  assert.equal(data.length, info.size)
  return data
}

function command(cli, options, args, refusal) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 4 * 1024 * 1024,
  })
  assert(!result.error)
  assert.equal(result.status, refusal ? 1 : 0)
  if (!refusal) return JSON.parse(result.stdout)
  assert.equal(result.stdout, '')
  assert.match(result.stderr, refusal)
}

async function install({ runtime, recipient, checkoutFile, checks }, run, profile) {
  const { providers, routes, python, adapters } = profile
  const ids = Object.values(providers)
    .flatMap(([members]) => members)
    .sort()
  const names = Object.keys(providers).sort()
  const catalog = join(recipient, 'catalog')
  const policy = join(catalog, 'policy.json')
  const root = join(catalog, 'draft.json')
  const stage = join(recipient, 'stage')
  const source = JSON.parse(await bytes(policy))
  assert.deepEqual(source.providers, {})
  for (const [ns, entry] of Object.entries(source.sources)) {
    assert.equal(entry.location, 'registry-' + ns)
    assert.equal(entry.publicKey, 'key-' + ns + '.pub')
  }
  const target = ['--policy', policy, '--releases', join(catalog, 'bindings.json'), '--checks', checks]
  const args = ['install-blueprint', root, stage, ...target]
  const preview = run(args)
  assert.equal(preview.withoutEvidence, false)
  assert.equal(preview.executed, false)
  assert.equal(preview.checks.length, names.length)
  assert.deepEqual(preview.resources.map((r) => r.id).sort(), ids)
  assert.deepEqual(preview.providers.map((p) => p.provider).sort(), names)
  const reference = await bytes(join(runtime, 'examples/projects/provider.mjs'))
  assert.equal(hash(reference), original)
  const code = reference.toString('utf8')
  const programs = {
    'forge/git': code,
    'issues/tickets': code.replace("'forge/tickets'", "'issues/tickets'"),
    'chat/channel-log': code.replace("'forge/channel-log'", "'chat/channel-log'"),
  }
  let checkedAdapterFiles = 0
  for (const p of preview.providers) {
    const name = p.provider
    const [members, port, contract] = providers[name]
    const check = preview.checks.find((c) => c.provider === name)
    for (const id of members) {
      const resource = preview.resources.find((r) => r.id === id)
      assert.equal(resource.provider, name)
      assert.equal(resource.component.split('@')[0], name)
      assert.deepEqual(Object.keys(resource.provides), [port])
      assert.equal(resource.provides[port].split('@')[0], 'forge/' + contract)
      assert.equal(check.component, resource.component)
      assert.equal(check.contract, resource.provides[port])
    }
    assert.equal(check.port, port)
    assert.equal(check.adapter, p.adapter)
    assert(check.cases > 0)
    if (adapters) {
      assert.equal(check.component, name + '@1.0.0')
      assert.equal(check.contract, 'forge/' + contract + '@1.0.0')
      assert.equal(p.adapter, adapters[name])
    }
    if (name === 'partner/tickets') {
      assert.equal(p.runner, 'python')
      assert.equal(p.entry, python.entry)
      assert.equal(p.files.length, Object.keys(python.files).length)
      for (const [file, digest] of p.files) {
        assert.equal(digest, python.files[file])
        assert.equal(hash(await bytes(join(p.directory, file))), digest)
      }
    } else {
      assert.equal(p.runner, 'node')
      assert.equal(p.entry, 'adapter.mjs')
      assert.deepEqual(p.files, [[p.entry, hash(programs[name])]])
      assert((await bytes(join(p.directory, p.entry))).equals(Buffer.from(programs[name])))
    }
    checkedAdapterFiles += p.files.length
  }

  const { output, ...approved } = run([...args, '--review', preview.review])
  assert.deepEqual(approved, preview)
  const installed = await bytes(output)
  assert.equal(hash(installed), preview.installedDigest)
  const candidate = JSON.parse(installed)
  assert.deepEqual(Object.keys(candidate.providers).sort(), names)
  // Installation itself cannot authorize either workflow action.
  run(['plan', root, '--policy', output], /Provider action denied/)
  for (const [name, grant] of Object.entries(candidate.providers)) {
    const [, , contract, read, write] = providers[name]
    const rule = (action) => 'forge/' + contract + '#' + action
    assert.equal(
      grant.sha256,
      name === 'partner/tickets' ? python.files[python.entry] : hash(programs[name]),
    )
    assert.deepEqual(grant.packages, [name])
    assert.deepEqual(grant.actions, [])
    grant.readOnly = [rule(read)]
    grant.actions = write ? [rule(read), rule(write)] : [rule(read)]
    grant.durableApply = [name]
  }
  candidate.providers['forge/git'].secretFiles = { REPOSITORY: checkoutFile }
  const active = join(catalog, 'active.json')
  await save(active, candidate)
  const activationArgs = [
    'review-activation',
    root,
    stage,
    active,
    ...target,
    '--review',
    preview.review,
  ]
  const rights = run(activationArgs)
  assert.equal(rights.ready, true)
  assert.equal(rights.withoutEvidence, false)
  assert.equal(rights.executed, false)
  assert.equal(rights.installation, preview.review)
  for (const p of rights.providers) {
    const [members, , , , write] = providers[p.provider]
    assert.deepEqual(p.resources.map((item) => item.id).sort(), [...members].sort())
    for (const resource of p.resources)
      assert.deepEqual(resource, {
        id: resource.id,
        package: p.provider,
        perResource: false,
        credentials: write ? [] : [{ alias: 'REPOSITORY', kind: 'file' }],
      })
    assert.deepEqual(
      p.enabled.map((a) => a.effect).sort(),
      members.flatMap(() => (write ? ['read', 'write'] : ['read'])).sort(),
    )
  }
  const { activation, ...confirmed } = run([...activationArgs, '--approve', rights.review])
  assert.deepEqual(confirmed, rights)
  assert.equal(activation.review, rights.review)
  const plan = run(['plan', root, '--policy', active])
  assert.deepEqual(plan.steps.map((s) => s.id).sort(), ids)
  assert.deepEqual(plan.workflows.map((w) => w.on + '->' + w.invoke).sort(), Object.keys(routes).sort())
  assert(plan.workflows.every((w) => w.approval === true && w.attempts === 1 && !w.when && !w.map))
  return {
    root: JSON.parse(await bytes(root)),
    activation,
    plan,
    ids,
    checkedAdapterFiles,
    proofs: preview.checks,
  }
}

function hubConfig(activation, { routes, actions }) {
  const role = (tokenEnv, permissions, actions = []) => ({
    tokenEnv,
    projects: { demo: { permissions, actions } },
  })
  return {
    apiVersion: 'orgkit/hub-v1',
    host: '127.0.0.1',
    port: 0,
    storage: 'operations',
    projects: {
      demo: {
        root: 'catalog/draft.json',
        policy: 'catalog/active.json',
        activation,
        trustedLocal: true,
        dualControl: true,
        protectDeliveries: true,
        routes,
      },
    },
    identities: {
      planner: role('PLANNER', ['catalog', 'plan']),
      operator: role('OPERATOR', ['catalog', 'plan', 'deploy', 'reconcile', 'deliveries'], actions),
    },
  }
}

async function withHub(cli, options, use) {
  const planner = randomBytes(32).toString('base64url')
  const operator = randomBytes(32).toString('base64url')
  const hub = spawn(process.execPath, [cli, 'hub', 'hub.json'], {
    ...options,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...options.env, PLANNER: planner, OPERATOR: operator },
  })
  const closed = once(hub, 'close')
  try {
    const [line] = await Promise.race([
      closed,
      once(hub.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    ])
    const ready = /^OrgKit Hub listening on port (\d+)$/.exec(String(line).trim())
    assert(ready)
    async function call(op, data = {}, token = operator, status = 200) {
      const req = request({
        hostname: '127.0.0.1',
        port: Number(ready[1]),
        path: '/v1/projects/demo/' + op,
        method: 'POST',
        agent: false,
        signal: AbortSignal.timeout(60000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      })
      const response = once(req, 'response')
      req.end(JSON.stringify(data))
      const [res] = await response
      const chunks = []
      for await (const chunk of res) chunks.push(chunk)
      assert.equal(res.statusCode, status)
      return JSON.parse(Buffer.concat(chunks))
    }
    const recent = async (port, id = 'imported/desk') =>
      (await call('invoke', { id, port, action: 'recent', input: {} })).output
    async function waiting(name, target, input) {
      const jobs = (await call('deliveries')).filter((j) => j.status === 'waiting')
      assert.equal(jobs.length, 1)
      const [job] = jobs
      assert.equal(job.name, 'imported/' + name)
      assert.equal(job.target, 'imported/desk.' + target)
      assert.equal(job.obsolete, false)
      assert.equal(job.attempts, 0)
      assert.deepEqual(job.input, input)
      assert.deepEqual(await call('dispatch'), [])
      return job
    }
    async function approve({ id }) {
      const decision = { id, decision: 'approve' }
      await call('decide', decision, planner, 403)
      assert.deepEqual(await call('dispatch'), [])
      await call('decide', decision)
      assert.deepEqual(await call('dispatch'), [{ id, status: 'done' }])
      await call('reconcile')
    }
    return await use({ call, recent, waiting, approve, planner })
  } finally {
    if (hub.pid) hub.kill()
    await closed
  }
}

// Both controlled trials use the same staged-file checks, separate local
// identities and review steps. Preparing the receiver never starts the Hub.
export async function prepareReceiver(options, profile) {
  const { runtime, recipient, checks, checkoutFile, commit } = options
  assert([runtime, recipient, checks, checkoutFile].every(local))
  assert.match(commit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  const checkout = (await bytes(checkoutFile)).toString().trimEnd()
  assert(local(checkout) && (await lstat(checkout)).isDirectory())
  const cli = join(runtime, 'bin/orgkit.js')
  const processOptions = {
    cwd: recipient,
    windowsHide: true,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: recipient,
      TEMP: recipient,
      TMP: recipient,
      TMPDIR: recipient,
    },
  }
  const run = (args, refusal) => command(cli, processOptions, args, refusal)
  const { root, activation, plan, ids, checkedAdapterFiles, proofs } = await install(
    options,
    run,
    profile,
  )
  await save(join(recipient, 'hub.json'), hubConfig(activation, profile))
  const launch = (use) => withHub(cli, processOptions, use)
  async function deploy(call, planner) {
    const proposal = await call('plan', { root, propose: true }, planner)
    assert.equal(proposal.dualControl, true)
    const proposals = await call('proposals')
    assert.equal(proposals.length, 1)
    assert.equal(proposals[0].review, proposal.review)
    assert.deepEqual(proposals[0].changes.map((c) => c.id).sort(), ids)
    assert(proposals[0].changes.every((c) => c.operation === 'create'))
    return call('apply', { review: proposal.review })
  }
  return { launch, deploy, plan, checkedAdapterFiles, proofs }
}

export async function operateProject(options) {
  let phase = 'verified installation and activation'
  try {
    const { commit } = options
    const { launch, deploy, checkedAdapterFiles } = await prepareReceiver(options, {
      providers,
      routes,
      actions,
    })
    const head = { project: 'project-demo', commit }
    const ticket = { ...head, number: 1 }
    const text = head.project + ' · Review ticket #1 opened for commit ' + commit + '.'
    const message = { ...ticket, text }
    phase = 'proposal and ticket approval'
    const { review, pending } = await launch(async ({ call, planner, recent, waiting, approve }) => {
      const deployed = await deploy(call, planner)
      assert.deepEqual(deployed.outputs.head, head)
      assert.deepEqual(await recent('queue'), [])
      const review = await waiting('review', 'queue.open', head)
      await approve(review)
      assert.deepEqual(await recent('queue'), [ticket])
      assert.deepEqual(await recent('channel'), [])
      return { review, pending: await waiting('notify', 'channel.post', message) }
    })
    phase = 'restart and separate notice approval'
    await launch(async ({ call, recent, waiting, approve }) => {
      assert.deepEqual(await waiting('notify', 'channel.post', message), pending)
      assert.deepEqual(await recent('queue'), [ticket])
      assert.deepEqual(await recent('channel'), [])
      await approve(pending)
      const notice = { text, reference: 'local-' + pending.id }
      assert.deepEqual(await recent('channel'), [notice])
      await call('reconcile')
      assert.deepEqual(await call('dispatch'), [])
      const jobs = await call('deliveries')
      assert.deepEqual(jobs.map((j) => j.id).sort(), [review.id, pending.id].sort())
      assert(jobs.every((j) => j.status === 'done' && j.attempts === 1 && j.approver === 'operator'))
      assert.deepEqual(await recent('queue'), [ticket])
      assert.deepEqual(await recent('channel'), [notice])
    })
    return {
      checks: 3,
      checkedAdapterFiles,
      activationChecked: true,
      plannerDenied: true,
      restarted: true,
      approvals: 2,
      tickets: 1,
      notices: 1,
      duplicatesAfterReconcile: 0,
    }
  } catch (error) {
    const line = error.stack?.match(/project-receiver\.mjs:(\d+):/)?.[1]
    throw Error('Project receiver failed at ' + phase + (line ? ' (line ' + line + ')' : ''))
  }
}
