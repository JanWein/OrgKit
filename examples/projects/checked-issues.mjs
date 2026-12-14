// SPDX-License-Identifier: MIT
// Portfolio-only entry point. The worker pins this directory, including rule.json.
import { runProjectProvider } from './provider.mjs'
import { observe, readRuleDocument, validateRule } from './status/provider.mjs'

function check(condition) {
  if (!condition) throw Error()
}

function writerRule(id, { project, destination, ...condition }) {
  const key = /^projects\/([a-z][a-z0-9-]{0,47})\/desk\/tracker$/.exec(id)
  check(key && !['constructor', 'prototype'].includes(key[1]))
  check(typeof project === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/.test(project))
  validateRule(condition)
  const url = typeof destination === 'string' && destination.length <= 512 && URL.parse(destination)
  check(
    url &&
      url.href === destination &&
      destination === url.origin + url.pathname &&
      !url.hostname.endsWith('.') &&
      url.port !== '0' &&
      (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')),
  )
  const path = /^(?:\/[\w.~-]+)*\/api\/v1\/repos\/([\w.-]+\/[\w.-]+)\/$/.exec(url.pathname)
  check(path)
  return { project, url, repository: path[1], condition }
}

function prepareWriter(req) {
  const { config, members } = readRuleDocument(new URL('./rule.json', import.meta.url))
  const { rules } = config
  check(Object.keys(config).length === 1 && rules && typeof rules === 'object' && !Array.isArray(rules))
  const entries = Object.entries(rules)
  check(entries.length <= 12 && members === 1 + entries.length * 5)
  const byId = new Map(entries.map(([id, rule]) => [id, writerRule(id, rule)]))
  const { project, url, repository, condition } = byId.get(req.id)
  check(url.href === process.env.ORGKIT_DESTINATION)
  if (req.op === 'apply') check(req.dependencies.head.project === project)
  if (req.op === 'invoke' && req.action === 'open') check(req.input.project === project)

  // Leave time in the 15 s worker budget for the POST and its readback.
  // Both reads use the issue account in this same repository.
  return async (commits) => {
    const { commit } = req.input
    check(typeof commit === 'string')
    const page = await commits(2000)
    check(Array.isArray(page) && page.length === 1 && page[0].sha === commit)
    check((await observe(url, repository, commit, condition, 2000)) === 'success')
  }
}

await runProjectProvider(prepareWriter)
