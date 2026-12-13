import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createPublicKey } from 'node:crypto'
import { cp, lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { compose } from '../../core/compose.js'
import { inspectDirectory, trust, updateSnapshot } from '../../core/ecosystem.js'
import { MAX_BYTES, parse, read, sha, write } from '../../core/io.js'
import { acceptRelease, openCatalog } from '../../core/registry.js'
import { projects } from '../../examples/projects/setup.mjs'
import { launchOffice } from '../../tests/office-stack.js'

const [, , source, anchor] = process.argv
assert.match(anchor || '', /^[a-f0-9]{64}$/, 'Usage: node qualification/handoff/consume.mjs FILE ANCHOR')
const info = await lstat(source)
assert.ok(info.isFile() && info.size <= MAX_BYTES)
const bytes = await readFile(source)
// The expected digest arrives through a separate trusted channel. No registry
// location, policy, filesystem path or executable is taken from the envelope.
assert.equal(sha(bytes), anchor, 'Handoff differs from the producer output')
const envelope = parse(bytes)
if (process.env.GITHUB_ACTIONS === 'true') {
  assert.match(envelope.boot, /^[0-9a-f]{64}$/)
  assert.notEqual(
    envelope.boot,
    sha(await readFile('/proc/sys/kernel/random/boot_id')),
    'Expected a different kernel boot',
  )
}
const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-consumer-'))
const dir = resolve(temp, 'lab')
const file = (name) => resolve(dir, name)
const request = 'workshop/engineering@^1.0.0'
const original = file('reviewed.json')
const expanded = file('expanded.json')
const policy = file('policy.json')
const update = file('update.json')

async function setup() {
  const local = await projects(dir)
  const { contracts, initial, records } = envelope
  const offers = inspectDirectory([contracts, initial])
  assert.deepEqual(offers.errors, [])
  const find = (name) => offers.matches.find((m) => m.name === name).publisher.fingerprint
  const forge = find('forge/git'),
    workshop = find('workshop/engineering')
  assert.notEqual(forge, workshop)
  const one = file('forge.json'),
    two = file('workshop.json')
  await write(one, contracts)
  await write(two, initial)
  await write(update, envelope.update)
  await assert.rejects(trust(two, forge, original), /fingerprint/)
  const partial = file('forge-only.json')
  await trust(one, forge, partial, undefined, undefined, true)
  await trust(two, workshop, original, partial, undefined, true)
  const approved = await read(original)
  assert.deepEqual(approved.providers, {})
  assert.equal(Object.keys(approved.sources.forge.snapshot).length, 7)
  assert.deepEqual(Object.keys(approved.sources.workshop.snapshot), ['workshop/engineering@1.0.0'])

  const keys = new Map([
    ['forge', createPublicKey(contracts.publicKey)],
    ['workshop', createPublicKey(initial.publicKey)],
  ])
  assert.equal(records.length, 9)
  for (const { entry, manifest } of records) {
    const ns = entry.name.split('/')[0]
    assert.ok(keys.has(ns) && ['Component', 'Capability', 'Blueprint'].includes(manifest.kind))
    const args = [entry, file('received/' + ns), ns, keys.get(ns)]
    if (manifest.name === 'forge/git') {
      await assert.rejects(acceptRelease({ ...manifest, title: 'Changed' }, ...args), /digest mismatch/)
      await assert.rejects(
        acceptRelease(manifest, entry, args[1], ns, keys.get('workshop')),
        /Untrusted signature/,
      )
    }
    await acceptRelease(manifest, ...args)
  }
  // Serve freshly verified signed records locally. Use only provider grants,
  // executables, execution pins, credentials and Git data from this consumer.
  const worker = await read(file('publisher/policy.json'))
  const registry = await read(file('registry.json'))
  const operator = await read(policy)
  for (const ns of Object.keys(registry.namespaces)) {
    if (ns !== 'forge')
      await cp(file('publisher/registries/' + ns), file('received/' + ns), { recursive: true })
  }
  registry.storage = 'received'
  for (const [ns, s] of Object.entries(approved.sources)) {
    const localSource = { ...s, location: 'received/' + ns }
    approved.sources[ns] = localSource
    operator.sources[ns] = { ...localSource, tokenEnv: 'ORGKIT_READER' }
    registry.namespaces[ns] = { publicKey: s.publicKey, readTokenEnv: 'ORGKIT_READER' }
    if (ns === 'forge')
      worker.sources[ns] = {
        ...localSource,
        location: '../received/' + ns,
        publicKey: '../' + s.publicKey,
      }
  }
  const offline = file('read-only.json')
  await write(offline, approved)
  const catalog = await openCatalog(offline)
  const engineering = catalog.packages.get('workshop/engineering@1.0.0').manifest
  await assert.rejects(compose(catalog, engineering), /Provider denied/)
  // The consumer's bootstrap also contains the same component bytes signed
  // by a different key. Identical names and digests cannot replace the signer.
  const own = await openCatalog(file('publisher/policy.json'))
  const localGit = own.packages.get('forge/git@1.0.0')
  assert.equal(localGit.sha256, catalog.packages.get('forge/git@1.0.0').sha256)
  assert.notEqual(localGit.signer, forge)
  await assert.rejects(compose(own, engineering), /reviewed version, digest or signer/)
  assert.equal(catalog.packages.has('workshop/engineering@1.1.0'), false)
  const root = await read(file('enterprise.json'))
  root.name = 'partner/enterprise'
  root.nodes.engineering.use = request
  await write(file('enterprise.json'), root)
  await write(file('registry.json'), registry)
  await write(file('publisher/policy.json'), worker)
  await write(policy, operator)
  return local
}

function git(...args) {
  return execFileSync('git', ['-C', file('sample-git'), ...args], {
    windowsHide: true,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim()
}

async function consume({ api, apply }) {
  const planner = api('planner', 'enterprise'),
    owner = api('operator', 'enterprise'),
    agent = api('agent', 'enterprise')
  const { root } = await owner('workspace')
  const latest = async () => (await owner('workspace')).lock.selections[request].version
  const recent = async (port) =>
    (await agent('invoke', { id: 'engineering', port, action: 'recent', input: {} })).output
  async function approve(head, number) {
    for (const action of ['queue.open', 'channel.post']) {
      const waiting = (await owner('deliveries')).filter((j) => j.status === 'waiting')
      assert.equal(waiting.length, 1)
      const [job] = waiting
      assert.equal(job.target, 'engineering/desk.' + action)
      assert.equal(job.input.commit, head.commit)
      assert.deepEqual(await owner('dispatch', {}), [])
      const decision = { id: job.id, decision: 'approve' }
      await assert.rejects(agent('decide', decision), /403/)
      await owner('decide', decision)
      assert.deepEqual(await owner('dispatch', {}), [{ id: job.id, status: 'done' }])
      await owner('reconcile', {})
    }
    const tickets = await recent('queue'),
      notices = await recent('channel')
    assert.deepEqual(tickets[0], { ...head, number })
    assert.equal(
      notices[0].text,
      head.project + ' · Review ticket #' + number + ' opened for commit ' + head.commit + '.',
    )
    assert.equal(tickets.length, number)
    assert.equal(notices.length, number)
  }
  const first = await apply('enterprise', root)
  assert.equal(first.resources.length, 13)
  assert.equal(first.outputs.head.commit, git('rev-parse', 'HEAD'))
  assert.equal(first.outputs.overview.review, 1)
  assert.equal(await latest(), '1.0.0')
  await approve(first.outputs.head, 1)
  const firstNotice = (await recent('channel'))[0]

  const preview = await updateSnapshot(original, update, expanded)
  assert.deepEqual(
    preview.additions.map((m) => m.name + '@' + m.version),
    ['workshop/engineering@1.1.0'],
  )
  await updateSnapshot(original, update, expanded, preview.review)
  const config = await read(policy)
  config.sources.workshop.snapshot = (await read(expanded)).sources.workshop.snapshot
  await write(policy, config)
  assert.deepEqual((await planner('plan', { root })).upgrades, [])
  assert.equal(await latest(), '1.0.0')
  const offer = await planner('plan', { root, upgrade: true, propose: true })
  assert.deepEqual(offer.upgrades, [{ request, from: '1.0.0', to: '1.1.0' }])
  assert.equal(await latest(), '1.0.0')
  await owner('apply', { review: offer.review, confirm: 'enterprise' })
  assert.equal(await latest(), '1.1.0')
  assert.deepEqual(await recent('queue'), [{ ...first.outputs.head, number: 1 }])
  assert.deepEqual(await recent('channel'), [firstNotice])
  assert.equal((await owner('deliveries')).length, 2)
  git(
    '-c',
    'user.name=Partner',
    '-c',
    'user.email=partner@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m',
    'Consumer-only revision',
  )
  root.nodes.engineering.inputs = { project: 'partner' }
  const second = await apply('enterprise', root)
  assert.equal(second.outputs.head.project, 'partner')
  assert.equal(second.outputs.head.commit, git('rev-parse', 'HEAD'))
  assert.notEqual(second.outputs.head.commit, first.outputs.head.commit)
  await approve(second.outputs.head, 2)
  assert.deepEqual((await recent('queue'))[1], { ...first.outputs.head, number: 1 })
  assert.deepEqual((await recent('channel'))[1], firstNotice)
  assert.equal((await owner('deliveries')).length, 4)
  const healthy = (await owner('status')).filter((r) => r.healthy).length
  assert.equal(healthy, 13)
  assert.equal((await apply('enterprise')).removed.length, 13)
  return {
    controlled: true,
    differentBoot: process.env.GITHUB_ACTIONS === 'true',
    healthy,
    upgrade: offer.upgrades[0],
    retainedTickets: 2,
    localNotices: 2,
    verifiedCommits: 2,
    rejected: [
      'wrong-key',
      'tampered-manifest',
      'wrong-signature',
      'different-signer-for-identical-bytes',
      'ungranted-provider',
      'agent-approval',
    ],
  }
}

try {
  const stack = await launchOffice(dir, undefined, setup)
  try {
    console.log(JSON.stringify(await consume(stack)))
  } finally {
    await stack.close()
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 5 })
}
