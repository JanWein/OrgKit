// SPDX-License-Identifier: MIT
import { isDeepStrictEqual as same } from 'node:util'
import { check, digest, fields, hex } from './files.mjs'

const matches = (s, re) => typeof s === 'string' && re.test(s)
export const uuid = (id) => matches(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)

function unique(set, item) {
  check(!set.has(item))
  set.add(item)
}

function destination(text, pattern) {
  const u = typeof text === 'string' && text.length <= 512 && URL.parse(text)
  check(
    u &&
      u.href === text &&
      text === u.origin + u.pathname &&
      !u.hostname.endsWith('.') &&
      u.port !== '0' &&
      pattern.test(u.pathname) &&
      (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1')),
  )
  const [, prefix, identifier, host, port] = pattern.exec(u.pathname)
  if (identifier.includes('/')) return u.origin + prefix + identifier.toLowerCase()
  check(!host || (!host.endsWith('.') && !host.startsWith('.') && !host.includes('..')))
  check(!port || (/^[1-9]\d*$/.test(port) && Number(port) <= 65535))
  return (
    u.origin +
    prefix +
    decodeURIComponent(identifier) +
    (host ? ':' + host.toLowerCase() : '') +
    (port ? ':' + port : '')
  )
}

// Operator-supplied expectations. Never infer a user's identity from a delivered message.
export function checkTeams(teams) {
  check(Array.isArray(teams) && teams.length >= 1 && teams.length <= 12)
  const ids = new Set(['constructor', 'prototype']),
    codes = new Set(),
    urls = new Set()
  for (const team of teams) {
    fields(team, 'id', 'project', 'gitea', 'matrix', 'commitStatus')
    const { id, project, gitea, matrix, commitStatus } = team
    check(matches(id, /^[a-z][a-z0-9-]{0,47}$/) && matches(project, /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/))
    unique(ids, id)
    unique(codes, project)
    fields(gitea, 'url', 'repositoryId', 'author')
    fields(matrix, 'url', 'sender')
    fields(commitStatus, 'context', 'creator')
    const login = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
    check(
      Number.isSafeInteger(gitea.repositoryId) && gitea.repositoryId > 0 && matches(gitea.author, login),
    )
    check(
      matches(matrix.sender, /^@[a-z0-9_.=\/+-]+:[a-zA-Z0-9.-]+(?::\d{1,5})?$/) &&
        matrix.sender.length <= 255,
    )
    check(
      matches(commitStatus.creator, login) &&
        matches(commitStatus.context, /^[\x20-\x7e]{1,100}$/) &&
        commitStatus.context.trim() === commitStatus.context,
    )
    unique(urls, destination(gitea.url, /^((?:\/[\w.~-]+)*\/api\/v1\/repos\/)([\w.-]+\/[\w.-]+)\/$/))
    unique(
      urls,
      destination(
        matrix.url,
        /^((?:\/[\w.~-]+)*\/_matrix\/client\/v3\/rooms\/)((?:!|%21)[\w.~-]+)(?:(?::|%3A)([\w.-]+)(?:(?::|%3A)(\d{1,5}))?)?\/$/,
      ),
    )
  }
}

export function changesFor(teams) {
  return teams.flatMap(({ id, gitea, matrix }) =>
    [
      ['repo', 'gitea'],
      ['check', 'gitea-status'],
      ['desk/tracker', 'gitea-issues'],
      ['desk/team', 'matrix'],
    ].map(([path, name]) => ({
      id: 'projects/' + id + '/' + path,
      package: 'forge/' + name,
      version: '1.0.0',
      destination: name === 'matrix' ? matrix.url : gitea.url,
      operation: 'create',
    })),
  )
}

export function validateDesired({ root, inputs, lock, workflows }, teams, portfolio = '1.0.0') {
  fields(lock, 'apiVersion', 'root', 'connections', 'providers', 'selections')
  const releases = [
    'live-portfolio',
    'live-desk',
    'checked-project',
    'gitea',
    'gitea-status',
    'gitea-issues',
    'matrix',
    'revision',
    'commit-status',
    'queue',
    'channel',
  ]
  for (const slug of releases) {
    const version = slug === 'live-portfolio' ? portfolio : '1.0.0'
    const pin = lock.selections['forge/' + slug + '@' + version]
    fields(pin, 'sha256', 'version')
    check(hex(pin.sha256) && pin.version === version)
  }
  fields(root, 'apiVersion', 'kind', 'name', 'version', 'title', 'icon', 'nodes', 'provides', 'exports')
  fields(root.provides, ...teams.map((t) => t.id))
  check(
    root.name === 'recipient/company' &&
      root.version === '1.0.0' &&
      root.kind === 'Blueprint' &&
      root.apiVersion === 'orgkit/v1' &&
      same(root.nodes, { projects: { use: 'forge/live-portfolio@' + portfolio } }) &&
      same(inputs, {}) &&
      lock.apiVersion === 'orgkit/lock-v1' &&
      lock.root === digest({ root, inputs }),
  )
  check(
    Object.keys(lock.connections).length === teams.length * 4 &&
      Object.keys(lock.providers).length === 4 &&
      Object.keys(lock.selections).length === releases.length &&
      Object.keys(root.exports).length === teams.length,
  )
  for (const step of changesFor(teams)) {
    check(hex(lock.providers[step.package]) && hex(lock.connections[step.id]))
  }
  check(workflows.length === teams.length * 2)
  for (const { id, gitea, matrix } of teams) {
    check(root.exports[id] === 'projects.' + id && root.provides[id] === 'forge/commit-status@1.0.0')
    const prefix = 'projects/' + id + '/'
    const endpoint = (contract, slug, destination) => {
      const provider = 'forge/' + slug
      return {
        contract: 'forge/' + contract + '@1.0.0',
        provider,
        package: provider,
        version: '1.0.0',
        adapter: lock.providers[provider],
        destination,
        inputs: digest({}),
      }
    }
    const queue = endpoint('queue', 'gitea-issues', gitea.url)
    for (const [name, on, invoke, endpoints] of [
      [
        'review',
        'check.result.passed',
        'desk.queue.open',
        [endpoint('commit-status', 'gitea-status', gitea.url), queue],
      ],
      [
        'notify',
        'desk.queue.created',
        'desk.channel.post',
        [queue, endpoint('channel', 'matrix', matrix.url)],
      ],
    ]) {
      const expected = {
        name: prefix + name,
        on: prefix + on,
        invoke: prefix + invoke,
        approval: true,
        attempts: 1,
        endpoints,
      }
      check(
        same(
          workflows.find((w) => w.name === prefix + name),
          expected,
        ),
      )
    }
  }
}

export function prepare(input, targets) {
  fields(targets, 'teams')
  const { teams } = targets
  checkTeams(teams)
  if (Array.isArray(input)) check(input.length === 1)
  const proposal = Array.isArray(input) ? input[0] : input
  fields(
    proposal,
    'actor',
    'review',
    'destroy',
    'revision',
    'expires',
    'changes',
    'root',
    'inputs',
    'lock',
    'workflows',
  )
  const { actor, review, destroy, revision, expires, changes, root, inputs, lock, workflows } = proposal
  check(
    actor === 'planner' &&
      uuid(review) &&
      destroy === false &&
      revision === 0 &&
      Number.isSafeInteger(expires) &&
      expires > Date.now(),
  )
  const expected = changesFor(teams)
  check(
    changes.length === expected.length &&
      expected.every((c) =>
        same(
          changes.find((x) => x.id === c.id),
          c,
        ),
      ),
  )
  const desired = { root, inputs, lock, workflows }
  validateDesired(desired, teams)
  // The pending token authorizes a decision. Only its digest crosses this boundary.
  return {
    apiVersion: 'orgkit/portfolio-review-v1',
    teams,
    proposal: digest(review),
    expires,
    revision: digest(desired),
    lock: digest(lock),
  }
}
