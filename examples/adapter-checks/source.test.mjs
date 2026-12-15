// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { digest, read, sha } from './json.mjs'
import { saveSource, sourcePlan } from './source.mjs'

const source = 'https://code.example.org/community/notices.git'
const license = 'Apache-2.0'
function prepared(language = 'node') {
  const component = {
    apiVersion: 'orgkit/v1',
    kind: 'Component',
    name: 'community/notices',
    version: '1.0.1',
    provider: 'community/notices',
  }
  const names =
    language === 'node'
      ? ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json']
      : ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json']
  const bytes = new Map(names.map((name) => [name, Buffer.from(name + '\r\n')]))
  const files = [...bytes].map(([name, data]) => [name, sha(data)])
  const entry = names[1]
  const review = {
    component: 'community/notices@1.0.1',
    language,
    entry,
    componentDigest: sha(JSON.stringify(component, null, 2) + '\n'),
    handlerChanged: true,
    files,
    inventory: digest(files),
  }
  const revision = {
    commit: 'a'.repeat(language === 'node' ? 40 : 64),
    componentFile: sha(JSON.stringify(component)),
  }
  const statement = {
    subject: [
      { name: review.component, digest: { sha256: review.componentDigest } },
      { name: 'adapter', digest: { sha256: review.inventory } },
    ],
    predicate: { language, entry, revision },
  }
  return { component, bytes, review, plan: { statement, approval: digest(statement) } }
}

for (const language of ['node', 'python']) {
  test('exports the reviewed ' + language + ' bytes exclusively with explicit provenance', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'orgkit export '))
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
    const target = join(root, 'release')
    const input = prepared(language)
    const plan = sourcePlan(input, source, license)
    assert.deepEqual(plan, {
      component: input.review.component,
      componentDigest: input.review.componentDigest,
      inventory: input.review.inventory,
      provenance: {
        entry: input.review.entry,
        source,
        revision: input.plan.statement.predicate.revision.commit,
        builder: 'orgkit-adapter-checks',
        license,
      },
    })
    assert.notEqual(plan.componentDigest, input.plan.statement.predicate.revision.componentFile)
    assert.deepEqual(await readdir(root), [])
    const pending = saveSource(input, target, source, license)
    input.component.title = 'changed after approval'
    input.bytes.get(input.review.entry).fill(0)
    input.plan.statement.predicate.revision.commit = 'b'.repeat(40)
    assert.deepEqual(await pending, plan)
    assert.deepEqual((await readdir(target)).sort(), ['adapter', 'component.json', 'provenance.json'])
    assert.deepEqual(await read(join(target, 'provenance.json')), plan.provenance)
    assert.equal(sha(await readFile(join(target, 'component.json'))), plan.componentDigest)
    const adapter = join(target, 'adapter')
    const expected = prepared(language)
    assert.deepEqual((await readdir(adapter)).sort(), [...expected.bytes.keys()])
    for (const [name, data] of expected.bytes)
      assert.deepEqual(await readFile(join(adapter, name)), data)
    await assert.rejects(saveSource(expected, target, source, 'MIT'), { code: 'EEXIST' })
    assert.deepEqual(await read(join(target, 'provenance.json')), plan.provenance)
  })
}

test('rejects altered, unpinned and mismatched releases before creating any files', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'orgkit export '))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  for (const change of [
    ({ plan }) => delete plan.statement.predicate.revision,
    ({ plan }) => (plan.statement.predicate.revision.commit = 'b'.repeat(40)),
    ({ plan }) => {
      plan.statement.predicate.revision.commit = 'main'
      plan.approval = digest(plan.statement)
    },
    ({ plan }) => {
      plan.statement.subject[1].digest.sha256 = 'f'.repeat(64)
      plan.approval = digest(plan.statement)
    },
    ({ component }) => (component.version = '1.0.2'),
    ({ review }) => (review.entry = 'handlers.mjs'),
    ({ review }) => (review.files[0][0] = '../LICENSE'),
    ({ bytes }) => bytes.set('handlers.mjs', Buffer.from('edited')),
    ({ bytes }) => bytes.delete('LICENSE'),
    ({ bytes }) => bytes.set('../extra', Buffer.from('extra')),
  ]) {
    const input = prepared()
    change(input)
    await assert.rejects(saveSource(input, join(root, 'new'), source, license), /Expected a reviewed/)
  }
  assert.deepEqual(await readdir(root), [])
})

test('source metadata excludes credentials and requires a bundle license', () => {
  const input = prepared()
  for (const url of [
    undefined,
    'file:///local/repo',
    'http://example.org/repo',
    'https://person:token@example.org/repo',
    'https://example.org//',
    'https://example.org/../repo',
    'https://example.org/re%20po',
    source + '?token=private',
    source + '#fragment',
    source + '\n',
    source + 'a'.repeat(500),
  ])
    assert.throws(() => sourcePlan(input, url, license), /HTTPS/)
  for (const value of [undefined, '', 'MIT\n', 'invalid license', {}])
    assert.throws(() => sourcePlan(input, source, value), /license/)
})
