// SPDX-License-Identifier: MIT
// Portfolio-only entry point. The worker pins this directory, including rule.json.
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { runProvider } from './sdk.mjs'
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

function settings(req) {
  check(req.package === 'forge/gitea-issues')
  const { config, members } = readRuleDocument(new URL('./rule.json', import.meta.url))
  const { rules } = config
  check(Object.keys(config).length === 1 && rules && typeof rules === 'object' && !Array.isArray(rules))
  const entries = Object.entries(rules)
  check(entries.length <= 12 && members === 1 + entries.length * 5)
  const byId = new Map(entries.map(([id, rule]) => [id, writerRule(id, rule)]))
  const { project, url, repository, condition } = byId.get(req.id)
  check(url.href === process.env.ORGKIT_DESTINATION)
  return { project, url, repository, condition }
}

const file = 'project.sqlite'
const unpack = (row) => JSON.parse(row.data)
const revision = (input, rule) => {
  check(input.project === rule.project && typeof input.commit === 'string')
  check(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.commit))
  return input.project + '@' + input.commit
}

async function request(url, path, body, timeout = 4500) {
  const token = process.env.ORGKIT_SECRET_TOKEN
  check(token && !/\s/.test(token))
  const response = await fetch(new URL(path, url), {
    method: body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: 'token ' + token,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  check(response.status === 200 || (body && response.status === 201))
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= 1024 * 1024)
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function withStore(req, fn) {
  const rule = settings(req)
  const initialize = req.op === 'apply'
  if (req.op === 'status' && !existsSync(file)) return { healthy: false }
  if (!initialize) check(existsSync(file))
  const db = new DatabaseSync(file)
  try {
    if (initialize)
      db.exec(`
      CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY,operation TEXT,data TEXT);
      CREATE TABLE IF NOT EXISTS observed(key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,data TEXT);
      CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,request TEXT,data TEXT,emitted INTEGER DEFAULT 0);
    `)
    const previous = db.prepare('SELECT * FROM state WHERE id=1').get()
    if (!initialize) check(previous)
    return await fn(db, rule, previous)
  } finally {
    db.close()
  }
}

async function apply(req) {
  return withStore(req, async (db, rule, previous) => {
    const key = revision(req.dependencies.head, rule)
    check(typeof req.operationId === 'string' && req.operationId)
    if (previous?.operation === req.operationId) return unpack(previous)
    check(Array.isArray(await request(rule.url, 'issues?limit=1&type=issues')))
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT OR IGNORE INTO observed VALUES(?)').run(key)
    const events = []
    for (const row of db
      .prepare('SELECT * FROM receipts WHERE emitted=0 ORDER BY rowid LIMIT 100')
      .all()) {
      const ticket = unpack(row)
      const text =
        ticket.project +
        ' · Review ticket #' +
        ticket.number +
        ' opened for commit ' +
        ticket.commit +
        '.'
      events.push({ port: 'queue', event: 'created', data: { ...ticket, text } })
      db.prepare('UPDATE receipts SET emitted=1 WHERE id=?').run(row.id)
    }
    const opened = db.prepare('SELECT count(*) AS n FROM receipts').get().n
    const response = { outputs: { queue: { opened } }, events }
    db.prepare('INSERT OR REPLACE INTO state VALUES(1,?,?)').run(
      req.operationId,
      JSON.stringify(response),
    )
    db.exec('COMMIT')
    return response
  })
}

async function open(req) {
  return withStore(req, async (db, rule) => {
    const { input, delivery } = req
    const key = revision(input, rule)
    check(typeof delivery === 'string' && /^[a-f0-9]{64}$/.test(delivery))
    check(db.prepare('SELECT 1 FROM observed WHERE key=?').get(key))
    const { project, commit } = input
    const encoded = JSON.stringify(input)
    const receipt = db.prepare('SELECT * FROM receipts WHERE id=?').get(delivery)
    if (receipt) {
      check(receipt.request === encoded)
      return unpack(receipt)
    }
    const { url, repository, condition } = rule
    const title = 'Review ' + project + ' at ' + commit.slice(0, 12)
    const body = 'Review Git commit ' + commit + '.\n\norgkit-delivery-' + delivery
    const matches = (record) =>
      record?.body === body &&
      record.title === title &&
      Number.isSafeInteger(record.number) &&
      record.number > 0
    const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(delivery)
    let issue
    if (attempt) {
      // A lost response permits readback only, even after HEAD or CI moves.
      check(attempt.data === encoded)
      for (let page = 1; page <= 10; page++) {
        const rows = await request(url, 'issues?state=all&type=issues&limit=50&page=' + page)
        check(Array.isArray(rows))
        issue = rows.find(matches)
        if (issue || !rows.length) break
      }
      check(issue)
    } else {
      // Bound the two fresh reads within the 15 s worker budget. No SQL
      // transaction spans a request. Insert the marker before any possible POST.
      const page = await request(url, 'commits?limit=1&page=1', undefined, 2000)
      check(Array.isArray(page) && page.length === 1 && page[0].sha === commit)
      check((await observe(url, repository, commit, condition, 2000)) === 'success')
      db.prepare('INSERT INTO attempts VALUES(?,?)').run(delivery, encoded)
      issue = await request(url, 'issues', { title, body })
      check(matches(issue))
      const readback = await request(url, 'issues/' + issue.number)
      check(matches(readback) && readback.number === issue.number)
    }
    const ticket = { project, commit, number: issue.number }
    db.prepare('INSERT INTO receipts(id,request,data) VALUES(?,?,?)').run(
      delivery,
      encoded,
      JSON.stringify(ticket),
    )
    return ticket
  })
}

await runProvider({
  apply,
  status(req) {
    return withStore(req, async (db, rule) => ({
      healthy:
        Array.isArray(await request(rule.url, 'issues?limit=1&type=issues')) &&
        db.prepare('PRAGMA quick_check').get().quick_check === 'ok',
    }))
  },
  destroy(req) {
    settings(req)
    // Keep local receipts and all remote issues on disconnect.
    return {}
  },
  actions: {
    queue: {
      open,
      recent(req) {
        return withStore(req, (db) =>
          db.prepare('SELECT data FROM receipts ORDER BY rowid DESC LIMIT 20').all().map(unpack),
        )
      },
    },
  },
})
