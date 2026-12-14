// SPDX-License-Identifier: MIT
import { writeFile, lstat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { check, fields, fileBytes, hex, parseJSON, sha } from './files.mjs'
import { checkTeams, prepare } from './review.mjs'
import { capture } from './capture.mjs'
import { checkRemote, validReference } from './readback.mjs'

const usage = [
  'Portfolio Audit 1.0.0 for OrgKit 1.15.0 · Node.js 24',
  'node audit.mjs prepare PROPOSAL TARGETS NEW-REVIEW',
  'node audit.mjs capture INSTALLATION REVIEW REVIEW-SHA256 NEW-RECEIPT',
  'node audit.mjs verify RECEIPT RECEIPT-SHA256 ACCESS REVIEW-SHA256',
  'Only verify accesses the network. Supply your own private access file.',
].join('\n')
const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const load = async (path) => parseJSON(await fileBytes(path))
async function pinned(path, expected) {
  check(hex(expected))
  const bytes = await fileBytes(path)
  check(sha(bytes) === expected)
  const data = parseJSON(bytes)
  check(bytes.equals(encode(data)))
  return data
}
async function save(path, data) {
  const bytes = encode(data)
  check(bytes.length <= 1024 * 1024)
  await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
  return sha(bytes)
}

export async function verificationRequests(receipt, access, base) {
  fields(receipt, 'apiVersion', 'reviewSha256', 'review', 'chain', 'deliveries')
  const { review, deliveries, chain } = receipt
  fields(review, 'apiVersion', 'teams', 'proposal', 'expires', 'revision', 'lock')
  fields(chain, 'rows', 'head')
  check(
    receipt.apiVersion === 'orgkit/portfolio-receipt-v1' &&
      review.apiVersion === 'orgkit/portfolio-review-v1' &&
      sha(encode(review)) === receipt.reviewSha256 &&
      Number.isSafeInteger(review.expires) &&
      [chain.head, review.lock, review.proposal, review.revision].every(hex) &&
      Number.isSafeInteger(chain.rows) &&
      chain.rows > 0,
  )
  const { teams } = review
  checkTeams(teams)
  fields(access, 'teams')
  check(
    Array.isArray(deliveries) &&
      deliveries.length === teams.length &&
      Array.isArray(access.teams) &&
      access.teams.length === teams.length,
  )
  const files = new Set(),
    jobs = new Set(),
    requests = []
  function reserve(set, id) {
    check(!set.has(id))
    set.add(id)
  }
  // Complete all bindings before even the first request. No URL or file from
  // a receipt is used as a credential destination without local confirmation.
  for (const team of teams) {
    const local = access.teams.find((t) => t.id === team.id)
    fields(local, 'id', 'gitea', 'matrix')
    const reader = { ...team }
    for (const service of ['gitea', 'matrix']) {
      fields(local[service], 'url', 'credentialFile')
      const { url, credentialFile } = local[service]
      check(
        url === team[service].url &&
          typeof credentialFile === 'string' &&
          credentialFile.trim() &&
          !/^[\\/]{2}|[\x00-\x1f]/.test(credentialFile),
      )
      const path = resolve(base, credentialFile)
      const info = await lstat(path, { bigint: true })
      check(info.isFile() && info.size > 0 && info.size <= 8192)
      reserve(files, info.dev + '/' + info.ino)
      reader[service] = { ...team[service], url, credentialFile: path }
    }
    const delivery = deliveries.find((d) => d.id === team.id)
    fields(delivery, 'id', 'records')
    check(Array.isArray(delivery.records) && delivery.records.length > 0)
    const commits = new Set(),
      issues = new Set(),
      events = new Set()
    for (const record of delivery.records) {
      fields(record, 'commit', 'number', 'review', 'notify', 'reference')
      check(
        typeof record.commit === 'string' &&
          /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(record.commit) &&
          Number.isSafeInteger(record.number) &&
          record.number > 0 &&
          validReference(record.reference) &&
          hex(record.review) &&
          hex(record.notify),
      )
      reserve(jobs, record.review)
      reserve(jobs, record.notify)
      reserve(commits, record.commit)
      reserve(issues, record.number)
      reserve(events, record.reference)
      requests.push([reader, record])
    }
  }
  check(requests.length <= 1000)
  return requests
}

async function main([command, ...args], stage) {
  const [a, b, c, d] = args
  if (command === 'prepare' && args.length === 3) {
    stage('check the unexpired initial proposal and expected project destinations')
    const review = prepare(await load(a), await load(b))
    stage('choose a new private review file')
    return { sha256: await save(c, review), teams: review.teams.length }
  }
  if (command === 'capture' && args.length === 4) {
    stage('check the review and its expected SHA-256')
    const receipt = await capture(resolve(a), await pinned(b, c), c, stage)
    stage('choose a new private receipt file within the size limit')
    return {
      sha256: await save(d, receipt),
      teams: receipt.review.teams.length,
      pairs: receipt.deliveries.reduce((n, t) => n + t.records.length, 0),
    }
  }
  if (command === 'verify' && args.length === 4) {
    stage('check the receipt and its expected SHA-256')
    const receipt = await pinned(a, b)
    stage('check the original review SHA-256')
    check(hex(d) && receipt.reviewSha256 === d)
    stage('check the exact local destinations, accounts and credential files')
    const requests = await verificationRequests(receipt, await load(c), dirname(resolve(c)))
    for (const [index, [reader, record]] of requests.entries()) {
      stage('check the service records for pair ' + (index + 1))
      try {
        await checkRemote(reader, record)
      } catch (error) {
        if (
          [
            'Cannot confirm Gitea repository identity',
            'Cannot confirm Gitea ticket',
            'Cannot confirm Matrix notice',
          ].includes(error.message)
        )
          stage('check pair ' + (index + 1) + ' (' + error.message + ')')
        throw Error()
      }
    }
    return { teams: receipt.review.teams.length, pairs: requests.length }
  }
  throw Error()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let reason = usage
  if (process.argv.length === 3 && process.argv[2] === '--help') console.log(usage)
  else
    try {
      console.log(
        JSON.stringify(
          await main(process.argv.slice(2), (step) => {
            reason = 'Portfolio audit failed. Please ' + step + '.'
          }),
        ),
      )
    } catch {
      console.error(reason)
      process.exitCode = 1
    }
}
