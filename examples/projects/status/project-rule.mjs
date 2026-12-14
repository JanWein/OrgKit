// SPDX-License-Identifier: MIT
// Single-project issue policy. Keep the CI identity and destination outside planner inputs.
import { readRuleDocument, validateRule } from './provider.mjs'

function check(condition) {
  if (!condition) throw Error()
}

export function repositoryAt(destination) {
  const url = new URL(destination)
  const path = url.pathname.match(/\/api\/v1\/repos\/([^/]+)\/([^/]+)\/$/)
  check(
    path &&
      destination === url.origin + url.pathname &&
      !url.username &&
      !url.password &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
  )
  const parts = path.slice(1).map(decodeURIComponent)
  check(parts.every((part) => part.length && !/[/\\\u0000-\u001f\u007f]/.test(part)))
  return { url, repository: parts.join('/') }
}

export function settings(req) {
  const { config, members } = readRuleDocument(new URL('../rule.json', import.meta.url))
  const { id, destination, ...condition } = config
  check(
    members === 4 &&
      req.package === 'forge/gitea-issues' &&
      (id === 'tracker' || id === 'desk/tracker') &&
      req.id === id &&
      destination === process.env.ORGKIT_DESTINATION,
  )
  validateRule(condition)
  // The planner chooses a project code. The writer also requires the exact
  // (project, commit) pair recorded during apply before accepting a delivery.
  const project =
    req.op === 'apply'
      ? req.dependencies.head.project
      : req.op === 'invoke' && req.action === 'open'
        ? req.input.project
        : undefined
  if (req.op === 'apply' || req.action === 'open')
    check(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  return { ...repositoryAt(destination), condition, project }
}
