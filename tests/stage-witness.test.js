// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { digest, encode, sha } from '../examples/portfolio-audit/files.mjs'
import { witness, checkCheckpoint } from '../examples/portfolio-audit/stages.mjs'
import { retained } from '../examples/portfolio-audit/stage-capture.mjs'
import { scratch } from './support.js'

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
