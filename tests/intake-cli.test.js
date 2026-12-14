import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { trust } from '../core/ecosystem.js'
import { checkedDocument, MAX_BYTES, read, sha, write } from '../core/io.js'
import { examples } from '../core/setup.js'
import { scratch } from './support.js'

const cli = async (cwd, ...args) => {
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
    cwd,
    windowsHide: true,
  })
  return stdout
}
const root = 'operations/tools@1.0.0'
const capability = 'inventory/version@1.0.0'
const component = 'readers/gitea@1.0.0'
const target = 'new workspace'
const indexes = ['--indexes', 'indexes.json']
const anchors = ['--anchors', 'anchors.json']
const request = ['intake', root, target, ...indexes]
const releases = ['--releases', 'bindings.json']
const digest = 'a'.repeat(64)

test('intake rejects ambiguous trust, non-exact releases and unrelated options before reading files', async (t) => {
  const dir = await scratch(t)
  assert.match(
    await cli(dir, '--help'),
    /intake .*--indexes .*--anchors .*--policy .*--releases .*--as .*--review/,
  )
  assert.match(await cli(dir, 'intake', '--help'), /orgkit intake/)
  for (const args of [
    request,
    [...request, ...anchors, '--policy', 'policy.json'],
    ['intake', root, target, ...anchors],
    ['intake', root, ...indexes, ...anchors],
    [...request, ...anchors, 'extra'],
    ['intake', 'operations/tools@^1.0.0', target, ...indexes, ...anchors],
    ['intake', 'operations/tools@01.0.0', target, ...indexes, ...anchors],
    [...request, '--policy='],
    [...request, ...anchors, ...indexes],
    [...request, ...anchors, ...releases, ...releases],
    [...request, ...anchors, '--as', 'team/tools@^1.0.0'],
    [...request, ...anchors, '--as', 'team/tools@1.0.0', '--as', 'team/new@1.0.0'],
    [...request, ...anchors, '--review', digest, '--review', digest],
    [...request, ...anchors, '--review', digest.toUpperCase()],
    [...request, ...anchors, '--catalog-only', ...releases],
    [...request, ...anchors, '--state', 'data'],
  ])
    await assert.rejects(cli(dir, ...args), /Use intake/)
  await assert.rejects(cli(dir, 'catalog', ...anchors), /Use --anchors with intake/)
  await assert.rejects(cli(dir, 'catalog', '--as', 'team/tools@1.0.0'), /Use --as with intake/)
  assert.deepEqual(await readdir(dir), [])
})

test('intake rejects malformed --suites lists in both modes before accessing any files', async (t) => {
  const dir = await scratch(t)
  const suite = 'test/queue@1.2.3'
  const other = 'test/chat@1.0.0'
  const regular = [...request, ...anchors]
  const catalog = [...regular, '--catalog-only']
  for (const args of [
    [...regular, '--suites='],
    [...catalog, '--suites', suite + ','],
    [...regular, '--suites', suite + ',,' + other],
    [...catalog, '--suites', suite + ', ' + other],
    [...regular, '--suites', suite + ',' + suite],
    [...catalog, '--suites', suite, '--suites', other],
    [...regular, '--suites', 'test/queue@^1.2.3'],
    [...catalog, '--suites', './private-marker.json'],
    [...regular, '--suites', Array.from({ length: 9 }, (_, i) => 'test/queue@1.0.' + i).join(',')],
  ]) {
    await assert.rejects(cli(dir, ...args), (error) => {
      assert.equal(error.code, 1)
      assert.equal(error.stdout, '')
      assert.match(error.stderr, /Use intake .*--suites/)
      assert.doesNotMatch(error.stderr, /private-marker/)
      return true
    })
  }
  await assert.rejects(cli(dir, 'catalog', '--suites', suite), /Use --suites only with intake/)
  assert.deepEqual(await readdir(dir), [])
})

test('intake accepts --by-output only once with one valid --suites list in either mode', async (t) => {
  const dir = await scratch(t)
  const regular = [...request, ...anchors]
  const catalog = [...regular, '--catalog-only']
  const suites = ['--suites', 'test/queue@1.2.3']
  assert.match(await cli(dir, 'intake', '--help'), /--by-output with --suites/)
  for (const args of [
    [...regular, '--by-output'],
    [...catalog, '--by-output'],
    [...regular, ...suites, '--by-output', '--by-output'],
    [...catalog, '--by-output', ...suites, ...suites],
    [...regular, '--by-output', '--suites='],
  ]) {
    await assert.rejects(cli(dir, ...args), (error) => {
      assert.equal(error.code, 1)
      assert.equal(error.stdout, '')
      assert.match(error.stderr, /Use intake .*--by-output/)
      return true
    })
  }
  await assert.rejects(cli(dir, 'catalog', '--by-output'), /Use --by-output only with intake --suites/)
  assert.deepEqual(await readdir(dir), [])
})

test('catalog-only intake accepts only distinct exact roots and excludes deployment options', async (t) => {
  const dir = await scratch(t)
  const options = [target, '--catalog-only', ...indexes, ...anchors]
  assert.match(await cli(dir, 'intake', '--help'), /--catalog-only/)
  for (const args of [
    [...options],
    [root, root, ...options],
    [root, 'readers/gitea@^1.0.0', ...options],
    [...Array.from({ length: 33 }, (_, i) => 'inventory/version@1.0.' + i), ...options],
    [root, component, ...options, '--as', 'team/tools@1.0.0'],
    [root, ...options, '--policy', 'policy.json'],
    [root, ...options, '--catalog-only'],
    [root, ...options, '--review', digest, '--review', digest],
    [root, ...options, '--review', digest.toUpperCase()],
    [root, component, target, ...indexes, ...anchors],
  ])
    await assert.rejects(cli(dir, 'intake', ...args), /Use intake/)
  assert.deepEqual(await readdir(dir), [])
})

async function signedSample(t) {
  const dir = await scratch(t)
  const path = (name) => resolve(dir, name)
  const sample = resolve(examples, 'public-catalog')
  const { fingerprints } = await read(resolve(sample, 'fingerprints.json'))
  const publishers = {}
  const sources = {}
  let policy
  for (const [ns, fingerprint] of Object.entries(fingerprints)) {
    const location = resolve(sample, 'sample', ns)
    const file = resolve(location, 'listing.json')
    publishers[ns] = { fingerprint, location }
    sources[ns] = { file }
    const next = path(ns + '.json')
    await trust(file, fingerprint, next, policy, undefined, true, true)
    policy = next
  }
  const adapters = {
    'readers/gitea': 'readers/gitea-code@1.0.0',
    'readers/nextcloud': 'readers/nextcloud-code@1.0.0',
  }
  const config = { apiVersion: 'orgkit/intake-v1', publishers }
  await write(path('anchors.json'), config)
  await write(path('bindings.json'), adapters)
  await write(path('indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes: sources })
  await write(path('combined.json'), { ...config, adapters })
  const catalog = async (refs, ...args) =>
    JSON.parse(await cli(dir, 'intake', ...refs, target, '--catalog-only', ...indexes, ...args))
  return { dir, path, policy, adapters, catalog }
}

test('catalog-only intake previews a shared dependency once and saves a grant-free starter catalog', async (t) => {
  const { dir, path, policy, catalog: run } = await signedSample(t)
  const refs = [capability, component, root]
  const initial = await readdir(dir)
  const before = await readFile(policy)
  const options = ['--policy', policy]
  const one = await run([component], ...options)
  assert.equal(one.ready, true)
  assert.deepEqual(one.roots, [component])
  assert.deepEqual(
    one.releases.map((r) => r.name),
    [capability, component],
  )
  const preview = await run(refs, ...anchors)
  assert.equal(preview.scope, 'authoring')
  assert.deepEqual(preview.roots, refs)
  assert.equal(preview.ready, true)
  assert.deepEqual(preview.issues, [])
  assert.equal(preview.executed, false)
  assert.equal(preview.providerGrantsAdded, 0)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  for (const key of ['draft', 'bindings', 'output']) assert.equal(Object.hasOwn(preview, key), false)
  assert.deepEqual(
    preview.releases.map(({ name, kind }) => [name, kind]),
    [
      [capability, 'Capability'],
      [root, 'Blueprint'],
      [component, 'Component'],
      ['readers/nextcloud@1.0.0', 'Component'],
    ],
  )
  // The blueprint alone would select the same packages. Approval also binds
  // which of those packages were explicitly requested.
  await assert.rejects(run([root], ...anchors, '--review', preview.review), /review/i)
  assert.deepEqual(await readdir(dir), initial)
  const saved = await run(refs, ...anchors, '--review', preview.review)
  const output = resolve(dir, target, 'policy.json')
  assert.deepEqual(saved, { ...preview, output })
  const imported = await read(output)
  assert.deepEqual(imported.providers, {})
  const snapshot = Object.assign({}, ...Object.values(imported.sources).map((source) => source.snapshot))
  assert.deepEqual(snapshot, Object.fromEntries(preview.releases.map((r) => [r.name, r.sha256])))
  for (const file of ['draft.json', 'bindings.json'])
    await assert.rejects(readFile(resolve(dir, target, file)), { code: 'ENOENT' })
  const starter = JSON.parse(
    await cli(
      dir,
      'starter',
      'blueprint',
      'team/portal',
      'portal',
      '--policy',
      output,
      '--from',
      component,
    ),
  )
  assert.equal(starter.from, component)
  const manifest = await read(starter.manifest)
  assert.equal(manifest.nodes.source.use, component)
  assert.deepEqual(manifest.provides, { data: capability })
  const guide = await readFile(path('portal/README.md'), 'utf8')
  const selected = preview.releases.find((r) => r.name === component)
  assert(guide.includes(selected.sha256) && guide.includes(selected.signer))
  assert.deepEqual(await readFile(policy), before)
})

test('catalog-only intake refuses adapter maps and withholds approval for unsupported or missing roots', async (t) => {
  const { dir, catalog: run } = await signedSample(t)
  const before = await readdir(dir)
  await assert.rejects(run([root], '--anchors', 'combined.json'), /adapter/i)
  const adapter = 'readers/gitea-code@1.0.0'
  const invalid = await run([component, adapter], ...anchors)
  assert.equal(invalid.ready, false)
  assert(invalid.issues.some((i) => i.code === 'wrong-kind' && i.ref === adapter))
  assert(!invalid.releases.some((r) => r.kind === 'Adapter'))
  const refs = Array.from({ length: 32 }, (_, i) => 'inventory/version@1.0.' + i)
  const partial = await run(refs, ...anchors)
  assert.deepEqual(partial.roots, refs)
  assert.equal(partial.ready, false)
  assert.equal(partial.issues.filter((i) => i.code === 'release-missing').length, 31)
  for (const report of [partial, invalid]) {
    assert.equal(Object.hasOwn(report, 'review'), false)
    assert.equal(Object.hasOwn(report, 'output'), false)
  }
  await assert.rejects(run(refs, ...anchors, '--review', digest), /review/i)
  assert.deepEqual(await readdir(dir), before)
})

test('intake previews missing adapters and requires a fresh review for an offline workspace', async (t) => {
  const { dir, policy, adapters } = await signedSample(t)
  const before = await readFile(policy)
  const initial = (await readdir(dir)).sort()
  const run = async (...args) => JSON.parse(await cli(dir, ...request, ...args))
  const missing = await run(...anchors)
  assert.equal(missing.ready, false)
  assert.equal(Object.hasOwn(missing, 'review'), false)
  assert.equal(Object.hasOwn(missing, 'output'), false)
  assert.deepEqual(
    missing.issues
      .filter((i) => i.code === 'adapter-required')
      .map((i) => i.provider)
      .sort(),
    Object.keys(adapters),
  )
  await assert.rejects(run(...anchors, '--review', digest), /review/i)
  await assert.rejects(run('--anchors', 'combined.json', ...releases), /adapter mappings in one place/)
  const identity = 'team/tools@1.2.0'
  const selected = ['--policy', policy, ...releases, '--as', identity]
  const ready = await run(...selected)
  assert.deepEqual(ready.issues, [])
  assert.equal(ready.ready, true)
  assert.equal(ready.draft.name, identity)
  assert.match(ready.review, /^[a-f0-9]{64}$/)
  await assert.rejects(run('--policy', policy, ...releases, '--review', ready.review), /review/i)
  assert.deepEqual((await readdir(dir)).sort(), initial)
  await run(...selected, '--review', ready.review)
  const draftFile = resolve(dir, target, 'draft.json')
  const draft = await read(draftFile)
  const pins = draft.metadata['orgkit.dependencies'].selections
  assert.equal(draft.name + '@' + draft.version, identity)
  assert.equal(pins[root].version, '1.0.0')
  assert.equal(Object.keys(pins).length, ready.draft.dependencies)
  assert.equal(sha(await readFile(draftFile)), ready.draft.sha256)
  await assert.rejects(run(...selected, '--review', ready.review), /EEXIST/)
  assert.equal(sha(await readFile(draftFile)), ready.draft.sha256)
  assert.deepEqual(await readFile(policy), before)
})

test('checked documents bound reads and reject invalid UTF-8 and duplicate escaped members', async (t) => {
  const file = resolve(await scratch(t), 'input.json')
  const load = () => checkedDocument(file, 'Intake document')
  const data = { value: 'quoted "key": value', nested: [{ ok: true }] }
  const text = JSON.stringify(data)
  await writeFile(file, text.padEnd(MAX_BYTES))
  assert.deepEqual(await load(), data)
  await writeFile(file, text.padEnd(MAX_BYTES + 1))
  await assert.rejects(load(), /Message too large/)
  await writeFile(file, Buffer.from([0x22, 0xff, 0x22]))
  await assert.rejects(load(), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
  await writeFile(file, '{"nested":{"key":1,"k\\u0065y":2}}')
  await assert.rejects(load(), /Duplicate key in intake document/)
})
