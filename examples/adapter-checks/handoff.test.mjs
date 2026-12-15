// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cli, prepare, run, runtime } from './checks.mjs'
import { channelSuite, demo } from './demo.mjs'
import { read, sha } from './json.mjs'
import { endorse } from './proof.mjs'
import { reviewerError } from './reviewer-policy.mjs'

const handoff = fileURLToPath(new URL('./handoff.mjs', import.meta.url))
const save = (path, value) => writeFile(path, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
const component = 'willow/relay'
const adapter = 'labware/driver'
const team = 'group/team@1.0.0'

function commitStarter(project) {
  const env = { PATH: process.env.PATH, HOME: project, GIT_CONFIG_NOSYSTEM: '1' }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: project,
      env,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    }).trim()
  git('init', '--quiet', '--template=')
  git('add', '--', 'component.json', 'contracts.json', 'adapter')
  git(
    '-c',
    'user.name=OrgKit',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Review the relay',
  )
  return git('rev-parse', 'HEAD')
}

// Separate disposable identities, all controlled by this test. Only create
// signing keys after the adapter has finished its local behavioral checks.
async function identity(root, name) {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = join(root, name + '.pub')
  await writeFile(publicKey, keys.publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' })
  return {
    publicKey,
    fingerprint: sha(keys.publicKey.export({ type: 'spki', format: 'der' })),
    secret: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }
}

async function publish(root, name, args, extra = []) {
  const { publicKey, fingerprint, secret } = await identity(root, name)
  const location = join(root, name + '-registry')
  const key = join(root, name + '.key')
  await writeFile(key, secret, { flag: 'wx', mode: 0o600 })
  try {
    const entry = cli(...args, location, '--key', key, ...extra)
    assert.equal(entry.name.split('/')[0], name)
    return {
      location,
      publicKey,
      fingerprint,
      snapshot: { [entry.name + '@' + entry.version]: entry.sha256 },
    }
  } finally {
    await unlink(key)
  }
}

test('a Git-reviewed channel reaches a separately signed team and a grant-free recipient stage', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'orgkit relay '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const path = (...parts) => join(root, ...parts)
  const project = path('contributor')
  const original = path('sample/catalog/policy.json')
  const catalog = path('sample/catalog/releases.json')
  await demo(path('sample'), [])
  cli(
    'starter',
    'adapter',
    component,
    project,
    '--policy',
    original,
    '--from',
    'forge/channel-log@1.0.0',
    '--language',
    'node',
  )
  const handler = path('contributor/adapter/handlers.mjs')
  const code = (await readFile(new URL('./channel.mjs', import.meta.url), 'utf8')).replaceAll(
    'acme/channel',
    component,
  )
  await writeFile(handler, code)
  const commit = commitStarter(project)
  const prepared = await prepare(project, channelSuite, { policy: original, commit })
  const report = await run(prepared, { state: path('test'), approve: prepared.plan.approval })
  const reviewer = await identity(root, 'reviewer')
  const evidence = path('proof.json')
  await save(evidence, await endorse(runtime, prepared.plan, report, reviewer.secret))
  const pendingEdit = 'throw Error("uncommitted change")\n'
  await writeFile(handler, pendingEdit)

  // Model separate operator settings without changing the environment of the test runner.
  async function rules(name, allowed, revoked = []) {
    const file = path(name + '.json')
    const expires = new Date(Date.now() + 86400000).toISOString()
    const document = { version: 1, allowed, revoked, expires }
    await save(file, document)
    return { file, summary: { sha256: sha(JSON.stringify(document)), expires } }
  }
  const successor = await identity(root, 'successor')
  const authorized = await rules('authorized', [reviewer.fingerprint])
  const refreshed = await rules('overlap', [reviewer.fingerprint, successor.fingerprint])
  const rotated = await rules('rotated', [successor.fingerprint], [reviewer.fingerprint])
  const denied = { current: rotated, reject: reviewerError }

  function invoke(
    phase,
    args,
    {
      approval,
      signer = reviewer,
      proof = evidence,
      fingerprint = signer.fingerprint,
      current,
      reject,
    } = {},
  ) {
    const env = { ...process.env }
    delete env.ORGKIT_REVIEWER_POLICY
    delete env.ORGKIT_REVIEWER_POLICY_SHA256
    if (current) {
      env.ORGKIT_REVIEWER_POLICY = current.file
      env.ORGKIT_REVIEWER_POLICY_SHA256 = current.summary.sha256
    }
    const proc = spawnSync(
      process.execPath,
      [
        handoff,
        phase,
        project,
        channelSuite,
        '--policy',
        phase === 'source' ? original : catalog,
        '--commit',
        commit,
        '--evidence',
        proof,
        '--public-key',
        signer.publicKey,
        '--fingerprint',
        fingerprint,
        ...args,
        ...(approval ? ['--approve', approval] : []),
      ],
      { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 240000 },
    )
    assert.ifError(proc.error)
    assert.equal(proc.status, reject ? 1 : 0, phase + ': ' + proc.stderr)
    if (reject) {
      assert.equal(proc.stdout, '')
      if (typeof reject === 'string') assert.equal(proc.stderr.trim(), reject)
      else assert.match(proc.stderr, reject)
      return
    }
    const result = JSON.parse(proc.stdout)
    assert.deepEqual(result.reviewerPolicy, current?.summary)
    assert.equal(result.executed, false)
    assert.equal(result.providerGrantsAdded, 0)
    assert.equal(result.written, Boolean(approval))
    if (phase !== 'audit') assert.match(result.approval, /^[0-9a-f]{64}$/)
    if (approval) assert.equal(result.approval, approval)
    return result
  }

  const source = (repo) => [
    '--source',
    'https://example.org/team/' + repo,
    '--license',
    'MIT',
    '--out',
    path('release'),
  ]
  const release = invoke('source', source('project'), { current: authorized })
  invoke('source', source('project'), { ...denied, approval: release.approval })
  invoke('source', source('project'), {
    current: rotated,
    fingerprint: successor.fingerprint,
    reject: /Unexpected reviewer fingerprint/,
  })
  invoke('source', source('different'), {
    approval: release.approval,
    reject: /Review the current handoff/,
  })
  assert.equal(existsSync(path('release')), false)
  invoke('source', source('project'), { approval: release.approval, current: refreshed })
  assert.equal(await readFile(path('release/adapter/handlers.mjs'), 'utf8'), code)
  assert.equal(await readFile(handler, 'utf8'), pendingEdit)
  assert.equal((await read(path('release/provenance.json'))).revision, commit)

  const policy = await read(original)
  policy.sources.willow = await publish(root, 'willow', ['publish', path('release/component.json')])
  policy.sources.labware = await publish(
    root,
    'labware',
    ['bundle', adapter, '1.0.0', path('release/adapter')],
    ['--provenance', path('release/provenance.json')],
  )
  await save(catalog, policy)
  const refs = ['--adapter', adapter + '@1.0.0', '--team', team]
  const design = path('desk.json')
  const request = [...refs, '--out', design]
  const draft = invoke('team', request)
  invoke('team', request, { ...denied, approval: draft.approval })
  assert.equal(draft.publication.componentSigner, policy.sources.willow.fingerprint)
  assert.equal(draft.publication.adapterSigner, policy.sources.labware.fingerprint)
  assert.equal(existsSync(design), false)
  invoke('team', request, { approval: draft.approval, current: authorized })
  assert.equal(sha(await readFile(design)), draft.design.review)
  assert.equal((await read(design)).nodes.team.use, component + '@1.0.0')
  policy.sources.group = await publish(
    root,
    'group',
    ['publish', design],
    ['--review', draft.design.review],
  )
  async function share(ref, name, part = false) {
    const author = path('sample/catalog/' + name + '-author.json')
    await save(author, policy)
    const transfer = path(name + '.orgkit.json')
    const flags = part ? ['--part'] : []
    const pack = ['pack-blueprint', ref, transfer, ...flags, '--policy', author]
    const offer = cli(...pack)
    assert.equal(offer.releases.length, part ? 6 : 8)
    assert.deepEqual(offer.adapters, [])
    assert.equal(cli(...pack, '--review', offer.review).exported, true)
    // The executable and its publisher are only in the operator catalog.
    const trust = path('sample/catalog/' + name + '-trust.json')
    const recipient = structuredClone(policy)
    delete recipient.sources.labware
    delete recipient.sources.lab
    for (const source of Object.values(recipient.sources)) source.location = 'offline'
    await save(trust, recipient)
    const args = [...refs, '--transfer', transfer, '--trust', trust, '--sha256', offer.sha256, ...flags]
    return { author, args }
  }
  const part = await share(team, 'team', true)
  const stage = path('stage')
  const receive = (dir) => [...part.args, '--stage', dir]
  const preview = invoke('receive', receive(stage))
  invoke('receive', receive(stage), { ...denied, approval: preview.approval })
  assert.equal(preview.transfer.teamSigner, policy.sources.group.fingerprint)
  invoke('receive', receive(path('other')), {
    approval: preview.approval,
    reject: /Review the current handoff/,
  })
  assert.equal(existsSync(stage), false)
  assert.equal(existsSync(path('other')), false)
  // A legacy receipt has no reviewer policy digest. Refreshing the list must
  // preserve the exact receipt while both keys are allowed.
  const { installation, approval } = invoke('receive', receive(stage), { approval: preview.approval })
  const retained = [...receive(stage), '--received', approval]
  const receipt = invoke('audit', retained, { current: authorized })
  assert.equal(receipt.stagedVerified, true)
  assert.equal(receipt.receivedMatched, true)
  assert.deepEqual(invoke('audit', retained, { current: refreshed }), {
    ...receipt,
    reviewerPolicy: refreshed.summary,
  })
  invoke('audit', retained, denied)

  // The new signature authenticates the same report but cannot inherit the old decision.
  const proof = path('successor-proof.json')
  await save(proof, await endorse(runtime, prepared.plan, report, successor.secret))
  const replacement = { signer: successor, proof, current: rotated }
  const fresh = invoke('audit', receive(stage), replacement)
  assert.equal(fresh.stagedVerified, true)
  assert.equal(fresh.evidence.verifier, successor.fingerprint)
  assert.equal(fresh.receivedMatched, false)
  assert.notEqual(fresh.receiveApproval, approval)
  assert.deepEqual(fresh.publication, receipt.publication)
  invoke('audit', retained, { ...replacement, reject: /Expected the original approved receipt/ })
  assert.deepEqual(await readdir(stage), ['code'])
  assert.deepEqual(
    (await readdir(path('stage/code'))).sort(),
    prepared.review.files.map(([name]) => name),
  )
  for (const [name, hash] of prepared.review.files)
    assert.equal(sha(await readFile(path('stage/code', name))), hash)
  assert.deepEqual((await read(catalog)).providers, {})
  assert.equal(
    existsSync(path('sample/catalog/policy-' + installation.review.slice(0, 12) + '.json')),
    false,
  )

  // Another publisher adds the Git reader around the exact signed team.
  const parent = await read(new URL('./project.json', import.meta.url))
  parent.nodes.desk.use = team
  await save(path('draft.json'), parent)
  const preparedParent = path('project.json')
  const plan = cli('design', path('draft.json'), '--policy', part.author, '--save', preparedParent)
  assert.deepEqual(
    plan.workflows.map((w) => w.approval),
    [true, true],
  )
  policy.sources.workspace = await publish(
    root,
    'workspace',
    ['publish', preparedParent],
    ['--review', plan.review],
  )
  const projectRef = parent.name + '@' + parent.version
  const nested = await share(projectRef, 'project')
  const audit = invoke('audit', [...nested.args, '--stage', stage])
  assert.equal(audit.stagedVerified, true)
  assert.equal(audit.receivedMatched, false)
  // The same adapter files in another signed parent are not the approved handoff.
  invoke('audit', [...nested.args, '--stage', stage, '--received', approval], {
    reject: /Expected the original approved receipt/,
  })
  assert.equal(audit.transfer.root, projectRef)
  assert.equal(audit.transfer.definitions, 8)
  assert.equal(audit.transfer.teamDigest, draft.design.review)
  assert.deepEqual(audit.publication, draft.publication)

  // Only a separate, explicit runtime decision writes the local provider policy.
  const installed = cli(
    'install',
    component + '@1.0.0',
    adapter + '@1.0.0',
    stage,
    '--policy',
    catalog,
    '--review',
    installation.review,
  )
  assert.deepEqual(installed.grant.actions, [])
  assert.deepEqual(installed.grant.packages, [component])
  assert.equal(installed.grant.inventory, prepared.review.inventory)
  assert.deepEqual((await read(installed.output)).providers[component], installed.grant)
  await writeFile(path('stage/code/handlers.mjs'), pendingEdit)
  invoke('audit', receive(stage), { reject: /Expected exactly the reviewed adapter files/ })
})
