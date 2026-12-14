// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs, { writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { digest, encode, sha } from '../examples/portfolio-audit/files.mjs'
import { witness, checkCheckpoint, stageCommand } from '../examples/portfolio-audit/stages.mjs'
import { retained } from '../examples/portfolio-audit/stage-capture.mjs'
import { scratch } from './support.js'

const policyFile = 'ORGKIT_WITNESS_POLICY'
const policyHash = 'ORGKIT_WITNESS_POLICY_SHA256'
const denial = 'check the local witness policy and approved signer fingerprints'

beforeEach((t) => {
  for (const name of [policyFile, policyHash]) {
    const saved = process.env[name]
    delete process.env[name]
    t.after(() => {
      if (saved === undefined) delete process.env[name]
      else process.env[name] = saved
    })
  }
})

async function localPolicy(t) {
  const file = join(await scratch(t), 'private-marker.json')
  return async (data) => {
    const bytes = typeof data === 'string' ? data : JSON.stringify(data)
    await writeFile(file, bytes, { mode: 0o600 })
    process.env[policyFile] = file
    process.env[policyHash] = sha(bytes)
  }
}

const team = (id, index) => ({
  id,
  project: id,
  gitea: {
    repositoryId: index + 1,
    author: 'writer',
    url: 'https://git.example/api/v1/repos/demo/' + id + '/',
  },
  matrix: {
    sender: '@demo:room.example',
    url: 'https://room.example/_matrix/client/v3/rooms/%21' + id + '%3Aroom.example/',
  },
  commitStatus: { context: 'ci', creator: 'operator' },
})
const targets = {
  teams: ['alpha', 'beta'].map(team),
  initial: ['alpha'],
  publisher: digest('issuer'),
  versions: { '0.9.0': digest('first'), '1.0.0': digest('full') },
}
function sample(prior) {
  const revision = prior ? 2 : 1
  const review = {
    apiVersion: 'orgkit/portfolio-stage-review-v1',
    revision,
    targets: structuredClone(targets),
    proposal: digest(['proposal', revision]),
    expires: 1,
    desired: digest(['deployment', revision]),
    lock: digest(['lock', revision]),
    base: digest('fixed'),
    previous: prior ? { sha256: prior.sha256, signer: prior.signer } : null,
  }
  const rejected = { commit: 'a'.repeat(40), review: digest('rejected'), reviewState: 'rejected' }
  const pending = {
    commit: 'b'.repeat(40),
    review: digest('issued'),
    reviewState: 'done',
    number: 1,
    notify: digest('notice'),
    notifyState: 'waiting',
  }
  const deliveries = [{ id: 'alpha', records: [rejected, pending] }]
  if (prior) {
    Object.assign(pending, { notifyState: 'done', reference: '$original' })
    deliveries.push({ id: 'beta', records: [] })
  }
  return {
    apiVersion: 'orgkit/portfolio-checkpoint-v1',
    review,
    reviewSha256: sha(encode(review)),
    chain: { rows: revision * 20, head: digest(['head', revision]) },
    events: 5,
    connections: digest('connections'),
    deliveries,
    retained: digest(['retained', revision]),
  }
}
function examiner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    pem: publicKey.export({ type: 'spki', format: 'pem' }),
    signer: sha(publicKey.export({ type: 'spki', format: 'der' })),
    sign: (data) => sign(null, data, privateKey),
  }
}

async function signed(t, checkpoint, key = examiner(), bytes = encode(checkpoint)) {
  const dir = await scratch(t)
  const save = async (name, value) => {
    const file = join(dir, name)
    await writeFile(file, value, { flag: 'wx' })
    return file
  }
  return [
    await save('proof.json', bytes),
    sha(bytes),
    await save('reader.pub', key.pem),
    key.signer,
    await save('proof.sig', key.sign(bytes)),
  ]
}

test('two signed checkpoints allow separate examiners and bind the earlier key and bytes', async (t) => {
  const first = await signed(t, sample())
  const prior = await witness(first)
  const current = await signed(t, sample(prior))
  const { counts } = await witness(current, prior)
  assert.deepEqual(counts, { revision: 2, teams: 2, pairs: 1, waiting: 0, rejected: 1 })
  await assert.rejects(witness(current))
  await assert.rejects(witness(first, prior))
  // Even a valid second signature on the same first file cannot replace its original signer.
  const substituted = await witness(await signed(t, sample()))
  assert.equal(substituted.sha256, prior.sha256)
  await assert.rejects(witness(current, substituted))
  for (const index of [0, 1, 2, 3, 4]) {
    const mixed = first.slice()
    mixed[index] = current[index]
    await assert.rejects(witness(mixed))
  }
})

test('a pinned policy allows two examiners and a fresh second signature after rotation', async (t) => {
  const setPolicy = await localPolicy(t)
  const first = await signed(t, sample())
  const second = examiner()
  await setPolicy({ version: 1, allowed: [first[3], second.signer], revoked: [] })
  const prior = await witness(first)
  const checkpoint = sample(prior)
  const old = await signed(t, checkpoint, second)
  assert.equal((await witness(old, prior)).signer, second.signer)

  const replacement = examiner()
  const fresh = await signed(t, checkpoint, replacement)
  await assert.rejects(witness(fresh, prior), { message: denial })
  await setPolicy({ version: 1, allowed: [prior.signer, replacement.signer], revoked: [second.signer] })
  await assert.rejects(witness(old, prior), { message: denial })
  assert.equal((await witness(fresh, prior)).signer, replacement.signer)
  // Authorizing the new key cannot rewrite the signer named by the second checkpoint.
  const substituted = await witness(await signed(t, sample(), replacement))
  assert.equal(substituted.sha256, prior.sha256)
  await assert.rejects(witness(fresh, substituted))
})

test('withdrawing either signer stops the chain before any evidence, output or service access', async (t) => {
  const setPolicy = await localPolicy(t)
  const first = await signed(t, sample())
  const prior = await witness(first)
  const checkpoint = sample(prior)
  const second = await signed(t, checkpoint)
  const dir = await scratch(t)
  const missing = join(dir, 'private-marker-missing')
  const output = join(dir, 'result.json')
  const verify = ['verify-stage', ...second, missing, checkpoint.reviewSha256, ...first]
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected service request'))
  const stat = t.mock.method(fs, 'lstat')
  syncBuiltinESMExports()
  async function blocked([command, ...args]) {
    const steps = []
    await assert.rejects(
      stageCommand(command, args, (step) => steps.push(step)),
      { message: denial },
    )
    assert.deepEqual(steps, [denial])
  }
  try {
    await setPolicy({ version: 1, allowed: [second[3]], revoked: [prior.signer] })
    await assert.rejects(witness(first), { message: denial })
    // The verified prior predates revocation and must still be rechecked.
    await assert.rejects(witness(second, prior), { message: denial })
    await blocked(['plan-stage', missing, missing, output, ...first])
    await blocked(['capture-stage', missing, missing, first[1], output, ...first])
    await blocked(verify)
    await setPolicy({ version: 1, allowed: [prior.signer], revoked: [second[3]] })
    await blocked(verify)
    assert(stat.mock.callCount() > 0)
    for (const call of stat.mock.calls) assert.equal(call.arguments[0], process.env[policyFile])
  } finally {
    stat.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(fetch.mock.callCount(), 0)
  assert(!existsSync(output))

  const cli = fileURLToPath(new URL('../examples/portfolio-audit/audit.mjs', import.meta.url))
  await assert.rejects(
    promisify(execFile)(process.execPath, [cli, ...verify], { windowsHide: true }),
    (error) => {
      assert.equal(error.code, 1)
      assert.equal(error.stdout, '')
      assert.equal(error.stderr.trim(), 'Portfolio audit failed. Please ' + denial + '.')
      return true
    },
  )
})

test('witness policy pins exact bytes and rejects partial settings or ambiguous membership', async (t) => {
  const setPolicy = await localPolicy(t)
  const proof = await signed(t, sample())
  const signer = proof[3]
  const policy = { version: 1, allowed: [signer], revoked: [] }
  const reject = () => assert.rejects(witness(proof), { message: denial })
  const many = Array.from({ length: 256 }, (_, i) => digest(i))
  const revoked = many.map((id) => digest(id))
  await setPolicy({ ...policy, allowed: [signer, ...many.slice(1)], revoked })
  assert.equal((await witness(proof)).signer, signer)
  for (const invalid of [
    { ...policy, allowed: [] },
    { ...policy, version: 2 },
    { ...policy, extra: true },
    { version: 1, allowed: [signer] },
    { ...policy, allowed: [signer, signer] },
    { ...policy, revoked: [signer] },
    { ...policy, revoked: [many[0], many[0]] },
    { ...policy, allowed: [signer, ...many] },
    { ...policy, revoked: [...revoked, many[0]] },
    { ...policy, allowed: [signer, 'A'.repeat(64)] },
    { ...policy, revoked: ['not-a-hash'] },
    JSON.stringify(policy).replace('{', '{"version":1,'),
    '{"private-marker":',
  ]) {
    await setPolicy(invalid)
    await reject()
  }
  await setPolicy(policy)
  const path = process.env[policyFile]
  const expected = process.env[policyHash]
  await writeFile(path, JSON.stringify(policy) + '\n')
  await reject()
  await setPolicy(policy)
  delete process.env[policyHash]
  await reject()
  delete process.env[policyFile]
  process.env[policyHash] = expected
  await reject()
  delete process.env[policyHash]
  assert.equal((await witness(proof)).signer, signer)
})

test('the publisher cannot endorse its own checkpoint and the signature covers the final newline', async (t) => {
  const key = examiner()
  const self = sample()
  self.review.targets.publisher = key.signer
  self.reviewSha256 = sha(encode(self.review))
  await assert.rejects(witness(await signed(t, self, key)))
  const data = encode(sample())
  const noncanonical = data.subarray(0, data.length - 1)
  await assert.rejects(witness(await signed(t, sample(), key, noncanonical)))
  const proof = await signed(t, sample(), key)
  await writeFile(proof[4], key.sign(noncanonical))
  await assert.rejects(witness(proof))
})

test('a later signature cannot erase a decision, reassign a ticket or change a reserved connection', async (t) => {
  const prior = await witness(await signed(t, sample()))
  for (const mutate of [
    (c) => c.deliveries[0].records.shift(),
    (c) => (c.deliveries[0].records[0].reviewState = 'waiting'),
    (c) => c.deliveries[0].records[1].number++,
    (c) => (c.deliveries[0].records[1].notify = digest('other')),
    (c) => (c.connections = digest('changed writer')),
    (c) => c.events--,
    (c) => (c.chain.rows = prior.checkpoint.chain.rows),
    (c) => c.review.targets.teams[1].gitea.repositoryId++,
    (c) => (c.review.targets.teams[1].matrix.sender = '@substitute:room.example'),
  ]) {
    const changed = sample(prior)
    mutate(changed)
    changed.reviewSha256 = sha(encode(changed.review))
    assert.throws(() => checkCheckpoint(changed, prior))
  }
})

test('the existing job and receipt history survives a pending decision and detects replacements', () => {
  const cp = sample()
  const [rejected, pending] = cp.deliveries[0].records
  const evidence = {
    entries: Array.from({ length: 5 }, (_, i) => ({ seq: i + 1, envelope: 'event-' + i })),
    stream: 'stream',
    revisions: [{ fingerprint: 'revision' }],
    jobs: [
      { id: rejected.review, status: 'rejected' },
      { id: pending.review, status: 'done' },
      { id: pending.notify, input: 'message', signature: 'binding', status: 'waiting' },
    ],
    routes: [{ name: 'projects/alpha/notify', epoch: 'original' }],
    resources: [{ id: 'projects/alpha/desk/team', remote: { instance: 'original' } }],
    workers: [
      {
        delivery: { id: 'alpha' },
        tickets: [{ id: pending.review, data: 'ticket' }],
        attempts: [{ id: pending.review, data: 'intent' }],
        notices: [],
      },
    ],
  }
  const before = retained(cp, evidence)
  evidence.entries.push({ seq: 6, envelope: 'added' })
  evidence.jobs[2].status = 'done'
  evidence.workers[0].notices.push({ id: pending.notify, data: 'message' })
  evidence.revisions.push({ fingerprint: 'next' })
  assert.equal(retained(cp, evidence), before)
  for (const mutate of [
    (e) => (e.revisions[0].fingerprint = 'other'),
    (e) => e.entries[0].seq++,
    (e) => (e.stream = 'other'),
    (e) => (e.jobs[0].status = 'done'),
    (e) => (e.jobs[2].input = 'changed'),
    (e) => (e.routes[0].epoch = 'replaced'),
    (e) => (e.resources[0].remote.instance = 'new'),
    (e) => (e.workers[0].tickets[0].data = 'changed'),
    (e) => (e.workers[0].attempts.length = 0),
  ]) {
    const changed = structuredClone(evidence)
    mutate(changed)
    assert.notEqual(retained(cp, changed), before)
  }
  evidence.jobs.pop()
  assert.throws(() => retained(cp, evidence))
})
