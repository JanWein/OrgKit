// SPDX-License-Identifier: MIT
// Account expectations are private operator input, independent of signed
// checkpoints, expected writers and the credentials stored beside this file.
import { lstat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { check, fields, fileBytes, hex, parseJSON, sha } from './files.mjs'
import { get, readback, token } from './readback.mjs'
import { checkTeams } from './review.mjs'

const settings = 'check the local reader file, its SHA-256, accounts and credential files'
const services = ['gitea', 'matrix']
const matches = (s, re) => typeof s === 'string' && re.test(s)
const positive = (n) => Number.isSafeInteger(n) && n > 0

function unique(set, value) {
  check(!set.has(value))
  set.add(value)
}

function filename(name) {
  return (
    matches(name, /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/) &&
    !name.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)
  )
}

function matrixId(user) {
  check(matches(user, /^@[a-z0-9_.=\/+-]+:[a-zA-Z0-9.-]+(?::\d{1,5})?$/) && user.length <= 255)
  const [, host, port] = user.split(':')
  check(host.split('.').every((label) => label && !label.startsWith('-') && !label.endsWith('-')))
  check(!port || (/^[1-9]\d*$/.test(port) && Number(port) <= 65535))
  return user.toLowerCase()
}

// Derive the account route from the independently approved service prefix,
// preserving reverse proxy paths. checkTeams validates the entire URL first.
function endpoint(url, service) {
  const marker = service === 'gitea' ? '/api/v1/repos/' : '/_matrix/client/v3/rooms/'
  const at = url.lastIndexOf(marker)
  check(at >= 0)
  return url.slice(0, at) + (service === 'gitea' ? '/api/v1/user' : '/_matrix/client/v3/account/whoami')
}

function bindings(teams, access, file) {
  checkTeams(teams)
  fields(access, 'apiVersion', 'teams')
  check(access.apiVersion === 'orgkit/portfolio-readers-v1')
  check(Array.isArray(access.teams) && access.teams.length === teams.length)
  const names = new Set([basename(file).toLowerCase()])
  const ids = new Set(),
    logins = new Set(),
    users = new Set()
  // Do not let a different team's writer serve as an observer on the same origin.
  for (const { gitea, matrix, commitStatus } of teams) {
    const origin = new URL(gitea.url).origin
    for (const writer of [gitea.author, commitStatus.creator])
      logins.add(origin + '/' + writer.toLowerCase())
    users.add(matrixId(matrix.sender))
  }
  const plan = new Map()
  for (const team of teams) {
    const reader = access.teams.find((t) => t.id === team.id)
    fields(reader, 'id', 'gitea', 'matrix')
    const { gitea, matrix } = reader
    fields(gitea, 'url', 'credentialFile', 'userId', 'login')
    fields(matrix, 'url', 'credentialFile', 'userId')
    for (const service of services) {
      const { url, credentialFile } = reader[service]
      check(url === team[service].url && filename(credentialFile))
      unique(names, credentialFile.toLowerCase())
    }
    const origin = new URL(gitea.url).origin
    check(positive(gitea.userId) && matches(gitea.login, /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/))
    unique(ids, origin + '/' + gitea.userId)
    unique(logins, origin + '/' + gitea.login.toLowerCase())
    unique(users, matrixId(matrix.userId))
    plan.set(team, {
      reader,
      required: new Set(),
      session: { separateAuthor: (id) => positive(id) && !ids.has(origin + '/' + id) },
    })
  }
  return plan
}

// Detect accidental replacement while reading. Only the original bytes are
// used for requests. This assumes a protected local directory and launcher.
async function stamp(path) {
  const info = await lstat(path, { bigint: true })
  check(info.isFile() && info.nlink === 1n && info.size > 0n && info.size <= 8192n)
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('/')
}
async function credentials(plan, directory, prior) {
  const seen = new Set(),
    files = new Map()
  for (const { reader, session } of plan.values()) {
    for (const service of services) {
      const path = join(directory, reader[service].credentialFile)
      const before = await stamp(path)
      const secret = await token(path)
      check(before === (await stamp(path)))
      unique(seen, secret)
      if (prior) check(prior.get(path) === before && secret === session[service])
      else session[service] = secret
      files.set(path, before)
    }
  }
  return files
}

async function confirm(plan, stage) {
  for (const { reader, required, session } of plan.values()) {
    for (const service of required) {
      const { url, login, userId } = reader[service]
      const git = service === 'gitea'
      stage(git ? 'confirm the Gitea reader account' : 'confirm the Matrix reader account')
      const user = await get(endpoint(url, service), (git ? 'token ' : 'Bearer ') + session[service])
      if (git) check(user.id === userId && user.login === login)
      else check(user.user_id === userId && (user.is_guest === undefined || user.is_guest === false))
    }
  }
}

// An explicit check-readers probes every configured account. An empty
// verification batch is different: it must not contact either service.
export async function verifyReaders({ teams, access, digest, records, staged = false, stage, recheck }) {
  stage(settings)
  check(hex(digest))
  const file = resolve(access)
  const directory = dirname(file)
  check((await lstat(directory)).isDirectory())
  const bytes = await fileBytes(file)
  check(sha(bytes) === digest && !bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])))
  const plan = bindings(teams, parseJSON(bytes), file)
  const probe = records === undefined
  if (probe) {
    for (const entry of plan.values()) entry.required = new Set(services)
  } else {
    for (const [team, record] of records) {
      const { required } = plan.get(team)
      required.add('gitea')
      if (!staged || record.notifyState === 'done') required.add('matrix')
    }
  }

  const readers = { gitea: 0, matrix: 0 }
  for (const { required } of plan.values()) for (const service of required) readers[service]++
  const snapshot = await credentials(plan, directory)
  async function unchanged() {
    stage(settings)
    check(sha(await fileBytes(file)) === digest)
    await credentials(plan, directory, snapshot)
    if (recheck) await recheck()
  }
  await unchanged()
  await confirm(plan, stage)
  await unchanged()
  if (!probe && records.length) {
    for (const [index, [team, record]] of records.entries()) {
      stage('check the service records for ticket ' + (index + 1))
      await readback(team, record, staged, plan.get(team).session)
    }
    await unchanged()
    await confirm(plan, stage)
    await unchanged()
  }
  return readers
}
