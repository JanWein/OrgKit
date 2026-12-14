// SPDX-License-Identifier: MIT
import { createPublicKey, verify } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { check, encode, fields, fileBytes, hex, load, pinned, save, sha } from './files.mjs'
import { checkStageReview, prepareStage } from './stage-review.mjs'
import { captureStage } from './stage-capture.mjs'
import { checkStagedRemote, stagedRecords, stagedRequests } from './readback.mjs'

// A decommissioned installation can no longer be inspected. Compare the
// externally visible identities and final decisions before service readback.
function compareDecisions(before, after) {
  check(after.events >= before.events && after.chain.rows > before.chain.rows)
  for (const team of before.deliveries) {
    const records = after.deliveries.find((row) => row.id === team.id).records
    const byCommit = new Map(records.map((record) => [record.commit, record]))
    for (const old of team.records) {
      const current = byCommit.get(old.commit)
      check(current && current.review === old.review)
      if (old.reviewState === 'waiting') continue
      if (old.notifyState === 'waiting') {
        check(
          current.reviewState === 'done' &&
            current.number === old.number &&
            current.notify === old.notify,
        )
      } else check(same(current, old))
    }
  }
}

export function checkCheckpoint(checkpoint, prior) {
  fields(
    checkpoint,
    'apiVersion',
    'reviewSha256',
    'review',
    'chain',
    'events',
    'deliveries',
    'retained',
    'connections',
  )
  const { review, chain, events, deliveries } = checkpoint
  fields(chain, 'rows', 'head')
  check(
    checkpoint.apiVersion === 'orgkit/portfolio-checkpoint-v1' &&
      sha(encode(review)) === checkpoint.reviewSha256 &&
      hex(checkpoint.retained) &&
      hex(checkpoint.connections) &&
      Number.isSafeInteger(events) &&
      events >= 0 &&
      events <= 20000 &&
      Number.isSafeInteger(chain.rows) &&
      chain.rows > 0 &&
      chain.rows <= 100000 &&
      hex(chain.head),
  )
  const { active } = checkStageReview(review, prior)
  check(
    Array.isArray(deliveries) &&
      same(
        active.map((t) => t.id),
        deliveries.map((t) => t.id),
      ),
  )
  stagedRecords(review.targets.teams, deliveries)
  if (prior) {
    check(prior.checkpoint.connections === checkpoint.connections)
    compareDecisions(prior.checkpoint, checkpoint)
  }
  const counts = { revision: review.revision, teams: active.length, pairs: 0, waiting: 0, rejected: 0 }
  let jobs = 0
  for (const team of deliveries)
    for (const record of team.records) {
      for (const state of [record.reviewState, record.notifyState]) {
        if (state) jobs++
        if (state === 'waiting' || state === 'rejected') counts[state]++
      }
      if (record.notifyState === 'done') counts.pairs++
    }
  check(events >= jobs)
  return counts
}

// Witnesses sign the entire canonical file, including the final newline.
// Trust comes from independently supplied digests, never from bundled keys.
export async function witness([file, sha256, keyPath, signer, signaturePath], prior) {
  check(hex(signer))
  const checkpoint = await pinned(file, sha256)
  const pem = await fileBytes(keyPath)
  const key = createPublicKey(pem)
  check(
    key.asymmetricKeyType === 'ed25519' &&
      key.export({ type: 'spki', format: 'pem' }) === pem.toString('utf8').replaceAll('\r\n', '\n') &&
      sha(key.export({ type: 'spki', format: 'der' })) === signer,
  )
  const signature = await fileBytes(signaturePath)
  check(signature.length === 64 && verify(null, encode(checkpoint), key, signature))
  const counts = checkCheckpoint(checkpoint, prior)
  check(signer !== checkpoint.review.targets.publisher)
  return { checkpoint, signer, sha256, counts }
}

export async function stageCommand(command, args, stage) {
  const count = { 'plan-stage': 3, 'capture-stage': 4, 'verify-stage': 7 }[command]
  check(args.length === count || args.length === count + 5)
  stage('check the original checkpoint, digest, witness key and signature')
  const prior = args.length > count ? await witness(args.slice(count)) : undefined
  if (command === 'plan-stage') {
    stage('check the pending proposal against the approved targets and prior stage')
    const result = prepareStage(await load(args[0]), await load(args[1]), prior)
    const { active } = checkStageReview(result, prior)
    stage('choose a new private review file')
    return { sha256: await save(args[2], result), revision: result.revision, teams: active.length }
  }
  if (command === 'capture-stage') {
    stage('check the original review and its expected digest')
    const review = await pinned(args[1], args[2])
    const checkpoint = await captureStage(resolve(args[0]), review, args[2], prior, stage)
    stage('check the retained decisions and active teams')
    const counts = checkCheckpoint(checkpoint, prior)
    stage('choose a new private checkpoint file within the size limit')
    return { sha256: await save(args[3], checkpoint), ...counts }
  }
  stage('check the checkpoint, signature, witness fingerprint and original review digest')
  const { checkpoint, counts } = await witness(args.slice(0, 5), prior)
  check(hex(args[6]) && checkpoint.reviewSha256 === args[6])
  stage('check the approved local accounts and service destinations')
  const requests = await stagedRequests(
    checkpoint.review.targets.teams,
    checkpoint.deliveries,
    await load(args[5]),
    dirname(resolve(args[5])),
  )
  for (const [index, [reader, record]] of requests.entries()) {
    stage('check the service records for ticket ' + (index + 1))
    await checkStagedRemote(reader, record)
  }
  return counts
}
