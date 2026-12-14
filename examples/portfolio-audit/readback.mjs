// SPDX-License-Identifier: MIT
// Targets and credentials come only from the reader's private configuration.
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { check, fileBytes, hex, parseJSON } from './files.mjs'

// Keep event IDs to one path segment, including URL-safe hashes in modern rooms.
export function validReference(value) {
  return typeof value === 'string' && /^\$[A-Za-z0-9._~+:-]{1,399}$/.test(value)
}

async function token(file) {
  check(isAbsolute(file))
  const bytes = await fileBytes(file)
  check(bytes.length <= 8192)
  const text = bytes.toString('latin1')
  check(/^[\x21-\x7e]+(?:\r?\n)?$/.test(text))
  return text.trim()
}

async function get(url, authorization) {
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
  let message = 'Invalid readback settings or receipt'
  try {
    const { project, gitea, matrix } = team
    const { commit, number, review, notify, reference } = record
    check(
      typeof commit === 'string' &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) &&
        Number.isSafeInteger(number) &&
        number > 0 &&
        hex(review) &&
        hex(notify) &&
        notify !== review &&
        validReference(reference),
    )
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
    const gitToken = await token(gitea.credentialFile)
    const chatToken = await token(matrix.credentialFile)
    check(gitToken !== chatToken)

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
        issue.number === number &&
        issue.title === 'Review ' + project + ' at ' + commit.slice(0, 12) &&
        issue.body === 'Review Git commit ' + commit + '.\n\norgkit-delivery-' + review,
    )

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
