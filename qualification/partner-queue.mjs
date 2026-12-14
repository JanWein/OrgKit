// SPDX-License-Identifier: MIT
// A synthetic publisher implements the approved queue contract in Python.
// Only the two signed releases go into the public mirror.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const source = 'issues/tickets@1.0.0'
const component = 'partner/tickets'
const entry = 'adapter.py'
const handlerDigest = 'ef2e849961dfcedd167af4cc44009dee4344a43636f6e6a7449c5034f2aee527'
// Covers the entry point, SDK, license, generated routes and reviewed implementation.
const inventory = 'c87c98ab6e28f78e1168f27ff670375948e019f15073614ee0327e373ab12023'

export async function publishQueue({ runtime, run, git, workspace, publish, read, save, hash, policy }) {
  const { sources, providers } = await read(policy)
  assert.deepEqual(providers, {})
  const author = await workspace('partner')
  const repo = join(author, 'tickets')
  const starter = run(
    author,
    'starter',
    'adapter',
    component,
    repo,
    '--from',
    source,
    '--policy',
    policy,
    '--language',
    'python',
  )
  const handler = await readFile(join(runtime, 'examples/adapter-author/tickets.py'))
  assert.equal(hash(handler), handlerDigest)
  await writeFile(join(repo, 'adapter/handlers.py'), handler)
  const review = run(author, 'review-adapter', repo, '--policy', policy)
  assert.deepEqual(review.source, {
    ref: source,
    sha256: '159f3deaf81521cc6f57f0297b2ebe4dc671039c6a87de3ad6826f7978a382b5',
    signer: sources.issues.fingerprint,
  })
  assert.equal(review.source.sha256, sources.issues.snapshot[source])
  const port = (ref) => ({
    ref,
    request: ref,
    sha256: sources.forge.snapshot[ref],
    signer: sources.forge.fingerprint,
  })
  assert.deepEqual(review.requires, { head: port('forge/revision@1.0.0') })
  assert.deepEqual(review.provides, { queue: port('forge/queue@1.0.0') })
  assert.equal(review.component, component + '@1.0.0')
  assert.equal((await read(starter.manifest)).provider, component)
  assert.equal(review.componentDigest, hash(await readFile(starter.manifest)))
  assert.equal(review.language, 'python')
  assert.equal(review.entry, entry)
  assert.equal(review.handlerChanged, true)
  assert.equal(review.executed, false)
  assert.equal(review.providerGrantsAdded, 0)
  assert.equal(review.inventory, inventory)
  assert.equal(hash(JSON.stringify(review.files)), inventory)

  // Sign the reviewed bytes from a private Git tree, including every non-entry
  // file. The tree contains neither the publisher's key nor the operator's catalog.
  git(repo, 'init', '--quiet', '--template=')
  git(repo, 'add', '--', '.gitattributes', 'component.json', 'contracts.json', 'adapter')
  const revision = git(repo, 'write-tree').stdout.trim()
  const files = Object.fromEntries(review.files)
  const payload = {}
  for (const [path, digest] of review.files) {
    const bytes = Buffer.from(git(repo, 'show', revision + ':adapter/' + path).stdout)
    assert.equal(hash(bytes), digest)
    payload[path] = bytes.toString('base64')
  }
  const content = payload[entry]
  delete payload[entry]
  const path = join(author, 'reader.json')
  await save(path, {
    apiVersion: 'orgkit/v1',
    kind: 'Adapter',
    name: 'partner/reader',
    version: '1.0.0',
    title: 'Python ticket queue',
    runner: 'python',
    sha256: files[entry],
    content,
    metadata: {
      bundle: {
        entry,
        source: 'https://example.invalid/partner',
        revision,
        builder: 'synthetic-git-tree',
        license: 'MIT',
        files: review.files,
        inventory,
        payload,
      },
    },
  })
  await publish(author, 'partner', [{ path: starter.manifest }, { path }])
  return { files, entry }
}
