// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { invoke } from './invoke.mjs'

// Each batch gets a new process. Group setup writes and invalid inputs to
// exercise the handlers directly without hundreds of interpreter startups.
const scripts = {
  node: `
    import { readFileSync } from 'node:fs'
    import * as handlers from './handlers.mjs'
    const results = JSON.parse(readFileSync(0,'utf8')).batch.map(request => {
      try { return handlers[request.op](request) }
      catch (error) {
        if (error.message === 'Invalid channel request or history') return 'rejected'
        if (error.code === 'ERR_SQLITE_ERROR' && error.message === 'interrupted') return 'storage failure'
        throw error
      }
    })
    console.log(JSON.stringify({ok:true,results}))
  `,
  python: `
import handlers, json, sys
results = []
for request in json.load(sys.stdin)["batch"]:
    try:
        results.append(getattr(handlers, request["op"])(request))
    except ValueError as error:
        results.append({"Invalid channel request": "rejected",
                        "Channel store unavailable": "storage failure"}[str(error)])
print(json.dumps({"ok": True, "results": results}))
`,
}

async function fixture(t, language) {
  const root = await mkdtemp(join(tmpdir(), 'orgkit channel history '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const bundle = join(root, 'bundle')
  const cwd = join(root, 'state')
  await mkdir(bundle)
  await mkdir(cwd)
  const node = language === 'node'
  const ext = node ? '.mjs' : '.py'
  const entry = join(bundle, 'adapter' + ext)
  await copyFile(new URL('./history-channel' + ext, import.meta.url), join(bundle, 'handlers' + ext))
  await writeFile(entry, scripts[language])
  const apiVersion = 'orgkit/provider-v1'
  const resource = {
    apiVersion,
    id: 'ops/team',
    package: node ? 'acme/channel' : 'partner/channel',
    version: '1.1.0',
  }
  async function run(...requests) {
    const batch = requests.map((request) => ({ ...resource, ...request }))
    const { results } = await invoke({ language, entry, cwd, request: { apiVersion, batch } })
    assert.equal(results.length, batch.length)
    return results
  }
  function sql(statement) {
    const db = new DatabaseSync(join(cwd, 'channel-' + language + '.sqlite'))
    try {
      db.exec(statement)
    } finally {
      db.close()
    }
  }
  return { run, sql, cwd }
}

const project = 'Engineering'
const port = { port: 'history', contract: 'records/channel-history@1.0.0' }
const snapshot = { op: 'snapshot', ...port }
const recent = { op: 'invoke', port: 'channel', action: 'recent', input: {} }
const apply = (operationId, history, opened = 24) => ({
  op: 'apply',
  operationId,
  inputs: { project },
  dependencies: { queue: { opened } },
  ...(history && { migration: { ...port, snapshot: history } }),
})
const applied = (messages) => ({
  outputs: { channel: { tickets: 24, messages }, history: { retained: messages } },
  events: [],
})
function post(number, name = project) {
  const delivery = number.toString(16).padStart(64, '0')
  const commit = delivery.slice(number % 2 ? -40 : -64)
  const text = name + ' · Review ticket #' + number + ' opened for commit ' + commit + '.'
  return {
    op: 'invoke',
    port: 'channel',
    action: 'post',
    delivery,
    input: { project: name, commit, number, text },
  }
}

for (const [from, to] of [
  ['node', 'python'],
  ['python', 'node'],
]) {
  test(
    from + ' to ' + to + ' preserves receipts beyond the last 20 posts and recovers a failed import',
    async (t) => {
      const source = await fixture(t, from)
      const target = await fixture(t, to)
      const posts = Array.from({ length: 24 }, (_, i) => post(i + 1))
      const [started, ...refs] = await source.run(apply('start'), ...posts)
      assert.deepEqual(started, applied(0))
      assert.equal(new Set(refs).size, posts.length)
      const notices = posts.map(({ delivery, input: { commit, number } }, i) => ({
        delivery,
        commit,
        number,
        reference: refs[i],
      }))
      const history = { project, notices }
      const latest = posts
        .map(({ input }, i) => ({ text: input.text, reference: refs[i] }))
        .reverse()
        .slice(0, 20)
      const [full, page] = await source.run(snapshot, recent)
      assert.equal(JSON.stringify(full), JSON.stringify({ snapshot: history }))
      assert.deepEqual(page, latest)

      // Fail after the last receipt has been written, just before the transaction commits.
      const prefix = { project, notices: notices.slice(0, 1) }
      assert.deepEqual(await target.run(apply('seed', prefix)), [applied(1)])
      const table = to === 'node' ? 'notices' : 'receipts'
      target.sql(`CREATE TRIGGER stop BEFORE INSERT ON operations
        WHEN (SELECT count(*) FROM ${table}) = 24 BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
      const transfer = apply('transfer', history)
      assert.deepEqual(await target.run(transfer), ['storage failure'])
      target.sql('DROP TRIGGER stop')
      assert.deepEqual(await target.run(snapshot), [{ snapshot: prefix }])
      assert.deepEqual(await target.run(transfer), [applied(24)])
      const [copied, recentPosts, retry] = await target.run(snapshot, recent, posts[0])
      assert.equal(JSON.stringify(copied), JSON.stringify(full))
      assert.deepEqual(recentPosts, latest)
      assert.equal(retry, refs[0])

      const fork = { project, notices: notices.with(0, { ...notices[0], reference: 'other' }) }
      const refused = [
        apply('fork', fork),
        apply('shorter', prefix),
        apply('transfer', fork),
        apply('transfer'),
        { ...apply('missing'), migration: port },
        { ...transfer, operationId: undefined },
        { ...transfer, migration: { ...transfer.migration, port: 'channel' } },
        { ...posts[1], delivery: posts[0].delivery },
        post(25, 'Other'),
      ]
      assert.deepEqual(
        await target.run(...refused),
        refused.map(() => 'rejected'),
      )
      const [next, replayed, expanded] = await target.run(
        post(25),
        apply('transfer', history, 25),
        snapshot,
      )
      assert.deepEqual(replayed, applied(24))
      assert.match(next, /^[!-~]{1,128}$/)
      assert.equal(refs.includes(next), false)
      assert.equal(expanded.snapshot.notices.length, 25)
      assert.equal(expanded.snapshot.notices.at(-1).reference, next)
      assert.deepEqual(await source.run(snapshot), [full])
      assert.deepEqual(await source.run(apply('return', expanded.snapshot), post(25), snapshot), [
        applied(25),
        next,
        expanded,
      ])

      // A broken sequence cannot silently turn into a smaller, valid history.
      target.sql(
        to === 'node' ? 'DELETE FROM notices WHERE sequence=2' : 'DELETE FROM receipts WHERE n=2',
      )
      assert.deepEqual(await target.run(snapshot, { op: 'status' }), ['rejected', { healthy: false }])
    },
  )

  test(
    from + ' rejects legacy or malformed history before any receipt or operation is committed',
    async (t) => {
      const { run, cwd } = await fixture(t, from)
      const [absent, status, legacy] = await run(
        snapshot,
        { op: 'status' },
        { ...apply('legacy'), previousVersion: '1.0.0' },
      )
      assert.ok(absent === 'rejected' || absent === 'storage failure')
      assert.deepEqual(status, { healthy: false })
      assert.equal(legacy, 'rejected')
      const notices = Array.from({ length: 513 }, (_, i) => {
        const {
          delivery,
          input: { commit, number },
        } = post(i + 1)
        return { delivery, commit, number, reference: 'ref-' + number }
      })
      const [first, second] = notices
      const changes = [
        { delivery: first.delivery },
        { reference: first.reference },
        { commit: 'F'.repeat(40) },
        { number: 0 },
        { reference: ' ' },
        { delivery: 'xyz' },
        { reference: 'a'.repeat(129) },
        { text: 'undeclared' },
      ]
      const invalid = [
        { project: 'Other', notices: [] },
        { project },
        { project, notices },
        { project, notices: [{ reference: 'r', ...first }] },
        ...changes.map((change) => ({ project, notices: [first, { ...second, ...change }] })),
      ].map((history) => apply('import', history))
      assert.deepEqual(
        await run(...invalid),
        invalid.map(() => 'rejected'),
      )
      const full = { project, notices: notices.slice(0, 512) }
      assert.deepEqual(await run(apply('import', full), post(513), post(1), snapshot), [
        applied(512),
        'rejected',
        first.reference,
        { snapshot: full },
      ])
      await writeFile(join(cwd, from === 'node' ? 'notices.sqlite' : 'channel.sqlite'), 'legacy')
      assert.deepEqual(await run(apply('legacy-file')), ['rejected'])
    },
  )
}
