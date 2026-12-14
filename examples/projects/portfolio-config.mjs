// SPDX-License-Identifier: MIT
// Validate operator-owned connections locally. Do not fetch a URL or open a token.
import { readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function fields(value, ...names) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  )
}

function localPath(value) {
  return (
    typeof value === 'string' &&
    value.trim() &&
    !/[\u0000-\u001f]/.test(value) &&
    !/^[\\/]{2}/.test(value) &&
    (process.platform !== 'win32' || !/^[A-Za-z]:($|[^\\/])/.test(value))
  )
}

// Follow links for identity checks but keep the operator's stable path for rotation.
const identity = (info) => info.dev + '/' + info.ino
async function credential(base, file, used) {
  const missing = 'Expected an existing regular credential file'
  check(localPath(file), missing)
  const path = resolve(base, file)
  const info = await stat(path, { bigint: true }).catch(() => null)
  check(info?.isFile(), missing)
  const key = identity(info)
  check(!used.has(key), 'Use separate credential files for every role and project')
  used.add(key)
  return path
}

function destination(value, matrix, used) {
  const error = matrix
    ? 'Expected a canonical Matrix room URL'
    : 'Expected a canonical Gitea repository URL'
  const url = typeof value === 'string' && value.length <= 512 && URL.parse(value)
  // The exact serialization excludes userinfo, fragments, empty queries, default
  // ports, alternative spellings of loopback, and normalized dot segments.
  check(
    url &&
      url.href === value &&
      value === url.origin + url.pathname &&
      !url.hostname.endsWith('.') &&
      url.port !== '0' &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
    error,
  )
  const path = url.pathname
  let key
  if (matrix) {
    // Match the room ID used in the project examples. Compare the decoded
    // spelling so that !room:host and %21room%3Ahost cannot be shared.
    const match =
      /^((?:\/[\w.~-]+)*\/_matrix\/client\/v3\/rooms\/)((?:!|%21)[\w.~-]+)(?:(?::|%3A)([\w.-]+)(?:(?::|%3A)(\d{1,5}))?)?\/$/.exec(
        path,
      )
    check(match, error)
    const [, prefix, room, host, port] = match
    check(!host || (!host.endsWith('.') && !host.startsWith('.') && !host.includes('..')), error)
    check(!port || (/^[1-9]\d*$/.test(port) && Number(port) <= 65535), error)
    key =
      url.origin +
      prefix +
      decodeURIComponent(room) +
      (host ? ':' + host.toLowerCase() : '') +
      (port ? ':' + port : '')
  } else {
    const match = /^((?:\/[\w.~-]+)*\/api\/v1\/repos\/)([\w.-]+\/[\w.-]+)\/$/.exec(path)
    check(match, error)
    key = url.origin + match[1] + match[2].toLowerCase()
  }
  check(
    !used.has(key),
    matrix
      ? 'Use a distinct Matrix room for each project'
      : 'Use a distinct Gitea repository for each project',
  )
  used.add(key)
}

async function teamList(file, publicOnly = false) {
  const invalid = 'Expected a local UTF-8 portfolio configuration up to 1 MiB'
  check(localPath(file), invalid)
  const path = resolve(file)
  const info = await stat(path, { bigint: true }).catch(() => null)
  check(info?.isFile() && info.size <= 1048576n, invalid)
  let config, source
  let members = 0
  try {
    const bytes = await readFile(path)
    check(bytes.length <= 1048576, invalid)
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    config = JSON.parse(source, (_, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value))
        members += Object.keys(value).length
      return value
    })
  } catch {
    // Native errors may include a private path or part of the JSON document.
    throw new Error(invalid)
  }
  // Every key needs a separator. JSON.parse retains only the last occurrence,
  // including escaped aliases. Colons inside strings belong to URLs, paths or rules.
  const separators = source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length - 1
  check(members === separators, 'Duplicate JSON property in portfolio configuration')
  check(
    fields(config, 'teams') &&
      Array.isArray(config.teams) &&
      config.teams.length >= 1 &&
      config.teams.length <= 12,
    'Supply a portfolio with one to twelve teams',
  )
  const ids = new Set(['constructor', 'prototype'])
  const projects = new Set()
  for (const team of config.teams) {
    if (publicOnly) {
      check(
        fields(team, 'id', 'project'),
        'Only team IDs and project codes may be supplied for publication',
      )
    } else {
      check(
        fields(team, 'id', 'project', 'gitea', 'commitStatus', 'matrix'),
        'Expected id, project, gitea, commitStatus and matrix for each team',
      )
    }
    const { id, project } = team
    check(
      typeof id === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(id) && !ids.has(id),
      'Invalid or duplicate team ID',
    )
    check(
      typeof project === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project) &&
        !projects.has(project),
      'Invalid or duplicate project code',
    )
    ids.add(id)
    projects.add(project)
  }
  return { config, path, info }
}

// Publishing only needs public design inputs. Reject a connection file instead
// of silently accepting a document that belongs on the operator's machine.
export async function publicProjects(file) {
  const { config } = await teamList(file, true)
  return config.teams
}

export const subsetError =
  'Choose distinct initial team IDs covering at least one but not all configured teams'
export function initialTeams(teams, initial) {
  check(Array.isArray(initial) && initial.length > 0 && initial.length < teams.length, subsetError)
  const first = teams.filter(({ id }) => initial.includes(id))
  check(first.length === initial.length, subsetError)
  return first
}

export async function portfolioConfig(file) {
  const { config, path, info } = await teamList(file)
  const destinations = new Set()
  const credentials = new Set([identity(info)])
  for (const team of config.teams) {
    const { gitea, commitStatus, matrix } = team
    check(
      fields(gitea, 'url', 'credentialFile') && fields(matrix, 'url', 'credentialFile'),
      'Expected url and credentialFile for Gitea and Matrix',
    )
    destination(gitea.url, false, destinations)
    destination(matrix.url, true, destinations)
    check(
      fields(commitStatus, 'context', 'creator', 'credentialFile') &&
        typeof commitStatus.context === 'string' &&
        /^[\x20-\x7e]{1,100}$/.test(commitStatus.context) &&
        commitStatus.context === commitStatus.context.trim() &&
        typeof commitStatus.creator === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(commitStatus.creator),
      'Commit status requires a context, creator and separate read credential',
    )
    for (const role of [gitea, commitStatus, matrix])
      role.credentialFile = await credential(dirname(path), role.credentialFile, credentials)
  }
  return config
}
