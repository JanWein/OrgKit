// SPDX-License-Identifier: MIT
// Targets and credentials come only from the reader's private configuration.
import { lstat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { check, fields, fileBytes, hex, parseJSON } from './files.mjs'
import { checkTeams } from './review.mjs'

// Keep event IDs to one path segment, including URL-safe hashes in modern rooms.
export function validReference(value) {
  return typeof value === 'string' && /^\$[A-Za-z0-9._~+:-]{1,399}$/.test(value)
}

export async function token(file) {
  check(isAbsolute(file))
  const bytes = await fileBytes(file)
  check(bytes.length <= 8192)
  const text = bytes.toString('latin1')
  check(/^[\x21-\x7e]+(?:\r?\n)?$/.test(text))
  return text.trim()
}

function reserve(set, id) {
  check(!set.has(id))
  set.add(id)
}

// Check even the inactive teams. The receipt cannot choose a token file or
// redirect a reader to an address missing from the local configuration.
export async function bindReaders(teams, access, base, { legacySingle = false } = {}) {
  try {
    checkTeams(teams)
    fields(access, 'teams')
    check(Array.isArray(access.teams) && access.teams.length === teams.length)
    const readers = new Map(),
      files = new Set(),
      credentials = new Set()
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
        // The original single-deployment profile requires distinct files,
        // with credential values checked within each pair at readback.
        if (!legacySingle) reserve(credentials, await token(path))
        reader[service] = { ...team[service], url, credentialFile: path }
      }
      readers.set(team.id, reader)
    }
    return readers
  } catch {
    // Filesystem errors can disclose the private access directory.
    throw Error('Invalid reader settings or credentials')
  }
}

function checkReview({ commit, review }) {
  check(typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) && hex(review))
}

function checkTicket({ number, review, notify, reference }, sent) {
  check(
    Number.isSafeInteger(number) &&
      number > 0 &&
      hex(notify) &&
      notify !== review &&
      (!sent || validReference(reference)),
  )
}

function stagedTicket(record) {
  const keys = ['commit', 'review', 'reviewState']
  checkReview(record)
  if (record.reviewState !== 'done') {
    fields(record, ...keys)
    check(record.reviewState === 'waiting' || record.reviewState === 'rejected')
    return false
  }
  const sent = record.notifyState === 'done'
  check(sent || record.notifyState === 'waiting' || record.notifyState === 'rejected')
  fields(record, ...keys, 'number', 'notify', 'notifyState', ...(sent ? ['reference'] : []))
  checkTicket(record, sent)
  return true
}

// The signed capture determines which teams are active. A decision without
// a completed ticket still consumes one record and a unique delivery ID.
export function stagedRecords(teams, deliveries) {
  checkTeams(teams)
  check(Array.isArray(deliveries) && deliveries.length <= teams.length)
  const ids = new Set(),
    jobs = new Set(),
    requests = []
  let count = 0
  for (const delivery of deliveries) {
    fields(delivery, 'id', 'records')
    const { id, records } = delivery
    reserve(ids, id)
    const team = teams.find((team) => team.id === id)
    check(team && Array.isArray(records))
    count += records.length
    check(count <= 1000)
    const commits = new Set(),
      issues = new Set(),
      events = new Set()
    for (const record of records) {
      const ticket = stagedTicket(record)
      reserve(commits, record.commit)
      reserve(jobs, record.review)
      if (!ticket) continue
      reserve(jobs, record.notify)
      reserve(issues, record.number)
      if (record.notifyState === 'done') reserve(events, record.reference)
      requests.push([team, record])
    }
  }
  return requests
}

export async function stagedRequests(teams, deliveries, access, base) {
  const records = stagedRecords(teams, deliveries)
  const readers = await bindReaders(teams, access, base)
  return records.map(([team, record]) => [readers.get(team.id), record])
}

export async function get(url, authorization) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: authorization },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    cache: 'no-store',
  })
  if (response.status !== 200) {
    await response.body?.cancel()
    throw Error()
  }
  const chunks = []
  let bytes = 0
  for await (const part of response.body) {
    bytes += part.length
    check(bytes <= 1024 * 1024)
    chunks.push(part)
  }
  return parseJSON(Buffer.concat(chunks))
}

function address(value) {
  const url = new URL(value)
  check(
    value === url.origin + url.pathname &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
  )
  return url.pathname
}

export async function checkRemote(team, record) {
  return readback(team, record, false)
}

export async function checkStagedRemote(team, record) {
  return readback(team, record, true)
}

// A verification with pinned identities only uses the credential snapshot
// supplied by its caller. Never fall back to a second read of a token file.
export async function readback(team, record, staged, session) {
  let message = 'Invalid readback settings or receipt'
  try {
    const { project, gitea, matrix } = team
    const { commit, number, review, notify, reference } = record
    if (staged) check(stagedTicket(record))
    else {
      checkReview(record)
      checkTicket(record, true)
    }
    const sent = !staged || record.notifyState === 'done'
    const [, fullName] = /\/api\/v1\/repos\/([\w.-]+\/[\w.-]+)\/$/.exec(address(gitea.url))
    const [, room] = /\/_matrix\/client\/v3\/rooms\/([^/]+)\/$/.exec(address(matrix.url))
    const roomId = decodeURIComponent(room)
    check(/^![\w.~-]+(?::[\w.-]+(?::\d+)?)?$/.test(roomId))
    check(Number.isSafeInteger(gitea.repositoryId) && gitea.repositoryId > 0)
    check(
      typeof gitea.author === 'string' &&
        gitea.author &&
        typeof matrix.sender === 'string' &&
        matrix.sender,
    )

    message = 'Expected distinct Gitea and Matrix reader credentials'
    const gitToken = session ? session.gitea : await token(gitea.credentialFile)
    const chatToken = session ? session.matrix : await token(matrix.credentialFile)
    check(gitToken && (!sent || chatToken) && gitToken !== chatToken)

    message = 'Cannot confirm Gitea repository identity'
    const matches = (repo) => repo?.id === gitea.repositoryId && repo.full_name === fullName
    const gitAuth = 'token ' + gitToken
    check(matches(await get(gitea.url.slice(0, -1), gitAuth)))

    message = 'Cannot confirm Gitea ticket'
    const issue = await get(gitea.url + 'issues/' + number, gitAuth)
    check(
      matches(issue.repository) &&
        issue.pull_request === null &&
        issue.user.login === gitea.author &&
        (!session || session.separateAuthor(issue.user.id)) &&
        issue.number === number &&
        issue.title === 'Review ' + project + ' at ' + commit.slice(0, 12) &&
        issue.body === 'Review Git commit ' + commit + '.\n\norgkit-delivery-' + review,
    )

    if (!sent) return
    message = 'Cannot confirm Matrix notice'
    const event = await get(matrix.url + 'event/' + encodeURIComponent(reference), 'Bearer ' + chatToken)
    const unsigned = event.unsigned === undefined ? {} : event.unsigned
    const relations = unsigned['m.relations'] === undefined ? {} : unsigned['m.relations']
    const body = project + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
    // Matrix may omit the transaction ID for a different client. Always check
    // the event ID from the worker receipt and reject visible edits/redactions.
    check(
      event.event_id === reference &&
        event.room_id === roomId &&
        event.sender === matrix.sender &&
        event.type === 'm.room.message' &&
        Number.isSafeInteger(event.origin_server_ts) &&
        event.origin_server_ts >= 0 &&
        !('state_key' in event) &&
        !Array.isArray(unsigned) &&
        !('redacted_because' in unsigned) &&
        !Array.isArray(relations) &&
        !('m.replace' in relations) &&
        (!('transaction_id' in unsigned) || unsigned.transaction_id === notify) &&
        isDeepStrictEqual(event.content, { msgtype: 'm.text', body, 'm.mentions': {} }),
    )
  } catch {
    // Never echo network errors, token paths, response data or identifiers.
    throw Error(message)
  }
}
