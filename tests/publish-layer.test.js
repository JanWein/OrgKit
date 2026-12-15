// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, lstat, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { inventory } from '../core/artifacts.js'
import { pretty, read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { validatePolicy } from '../core/schema.js'
import { receive } from '../examples/project-directory/activate.mjs'
import { publishLayer } from '../examples/project-directory/publish-layer.mjs'
import { scratch } from './support.js'

const roles = ['forge', 'departments', 'organisations']
const missing = async (target) => assert.rejects(lstat(target), { code: 'ENOENT' })

async function identity(base, name) {
  const { publicKey, privateKey } = await keygen(resolve(base, 'private', name, 'signing'))
  return { signer: publicFingerprint(await readFile(publicKey)), key: privateKey }
}

function request(base, publisher, stage, issuer, previous, upstream) {
  const target = resolve(base, publisher + ' ' + stage)
  return { target, publisher, stage, signer: issuer.signer, previous, upstream }
}

async function release(input, key) {
  const preview = await publishLayer(input)
  assert.equal(preview.published, false)
  assert.match(preview.review, /^[0-9a-f]{64}$/)
  await missing(input.target)
  const { policy, sha256, ...accepted } = await publishLayer({ ...input, review: preview.review, key })
  assert.deepEqual(accepted, { ...preview, published: true })
  assert.equal(policy, resolve(await realpath(input.target), 'policy.json'))
  assert.equal(sha256, sha(await readFile(policy)))
  return { authority: { policy, sha256 }, catalog: await openCatalog(policy), preview }
}

async function refuse(input) {
  await assert.rejects(publishLayer(input))
  await missing(input.target)
}

test('each publisher signs only its additions and forwards the original release proofs', async (t) => {
  const base = await scratch(t)
  const identities = await Promise.all(roles.map((name) => identity(base, name)))
  const keys = await inventory(resolve(base, 'private'))
  const history = []
  for (const stage of [0, 1, 2]) {
    let upstream
    for (const [i, publisher] of roles.entries()) {
      const previous = history[i]
      const { signer, key } = identities[i]
      const input = request(
        base,
        publisher,
        stage,
        identities[i],
        previous?.authority,
        upstream?.authority,
      )
      const result = await release(input, key)
      if (publisher !== 'organisations')
        await assert.rejects(receive(result.authority, [0], { strict: true }), /three read-only sources/)
      const { catalog, preview } = result
      assert.equal(preview.signer, signer)
      assert.equal(preview.publisher, publisher)
      assert.equal(preview.stage, stage)
      assert.deepEqual(catalog.policy.providers, {})
      assert.equal(catalog.packages.size, 8 + (stage + 1) * (2 + i))
      const signers = Object.fromEntries(
        roles.slice(0, i + 1).map((role, j) => [role, identities[j].signer]),
      )
      assert.deepEqual(preview.signers, signers)
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(catalog.policy.sources).map(([role, source]) => [role, source.fingerprint]),
        ),
        signers,
      )
      const remaining = new Set(catalog.packages.keys())
      for (const source of [previous, upstream]) {
        if (!source) continue
        for (const [ref, proof] of source.catalog.proofs) {
          assert.deepEqual(catalog.proofs.get(ref), proof)
          remaining.delete(ref)
        }
      }
      assert.equal(preview.releases.length, i === 0 ? (stage ? 2 : 10) : 1)
      for (const { ref, sha256, manifest } of preview.releases) {
        assert(remaining.delete(ref))
        assert(ref.startsWith(publisher + '/'))
        assert.equal(sha(pretty(manifest)), sha256)
        assert.equal(catalog.packages.get(ref).signer, signer)
        assert.equal(catalog.packages.get(ref).sha256, sha256)
      }
      assert.equal(remaining.size, 0)
      for (const [path] of await inventory(input.target, true))
        assert.doesNotMatch(await readFile(resolve(input.target, path), 'utf8'), /PRIVATE KEY/)
      history[i] = result
      upstream = result
    }
    const accepted = await receive(upstream.authority, [0, 1, 2].slice(0, stage + 1), { strict: true })
    assert.deepEqual(accepted.proofs, upstream.catalog.proofs)
  }
  assert.deepEqual(await inventory(resolve(base, 'private')), keys)
})

test('incomplete requests and substituted signing keys never create a publication', async (t) => {
  const base = await scratch(t)
  const forge = await identity(base, 'forge')
  const other = await identity(base, 'other')
  const input = request(base, 'forge', 0, forge)
  const { review } = await publishLayer(input)
  const approved = { ...input, review, key: forge.key }
  await refuse({ ...approved, target: resolve(base, 'redirected') })
  // A repeated flag must not silently replace the first review digest.
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          'examples/project-directory/publish-layer.mjs',
          'forge',
          '0',
          input.target,
          forge.signer,
          '--review',
          sha('stale'),
          '--review',
          review,
          '--key',
          forge.key,
        ],
        { windowsHide: true, stdio: 'pipe' },
      ),
    /Usage/,
  )
  await missing(input.target)
  for (const change of [
    { publisher: 'local' },
    { stage: -1 },
    { stage: 3 },
    { stage: 0.5 },
    { stage: 1 },
    { signer: 'x' },
    { review },
    { key: forge.key },
    { review, key: other.key },
    { review, ...other },
    { review: sha('different review'), key: forge.key },
  ])
    await refuse({ ...input, ...change })
  const { authority } = await release(input, forge.key)
  await assert.rejects(publishLayer(approved))
  const next = request(base, 'forge', 1, forge, authority)
  await refuse({ ...next, previous: { ...authority, sha256: sha('wrong policy') } })
  await refuse({ ...next, signer: other.signer })
  await refuse({ ...next, stage: 2 })
  await refuse({ ...next, upstream: authority })
  const alias = resolve(base, 'alias')
  await symlink(input.target, alias, process.platform === 'win32' ? 'junction' : 'dir')
  for (const folder of [alias, input.target])
    await refuse({ ...next, target: resolve(folder, 'nested') })
  const parent = request(base, 'departments', 0, other, undefined, authority)
  await refuse({ ...parent, signer: forge.signer })
  await refuse({ ...parent, upstream: undefined })
  await refuse({ ...parent, previous: authority })
  await refuse({ ...parent, publisher: 'organisations' })
  const proposal = await publishLayer(parent)
  const key = resolve(input.target, 'misplaced.key')
  await writeFile(key, await readFile(other.key), { flag: 'wx', mode: 0o600 })
  await refuse({ ...parent, review: proposal.review, key })
})

test('a later layer rejects changed trust, substituted catalogs and stale previews', async (t) => {
  const base = await scratch(t)
  const forge = await identity(base, 'forge')
  const department = await identity(base, 'departments')
  const first = await release(request(base, 'forge', 0, forge), forge.key)
  const previous = await release(
    request(base, 'departments', 0, department, undefined, first.authority),
    department.key,
  )
  const next = await release(request(base, 'forge', 1, forge, first.authority), forge.key)
  const input = request(base, 'departments', 1, department, previous.authority, next.authority)
  const { review } = await publishLayer(input)
  const approved = { ...input, key: department.key, review }
  await refuse({ ...input, upstream: first.authority })
  await refuse({ ...input, previous: first.authority })
  await refuse({ ...input, upstream: { ...input.upstream, sha256: first.authority.sha256 } })

  // Even a valid, signed publication from another source cannot replace the original signer.
  const second = await scratch(t)
  const replacement = await identity(second, 'forge')
  const zero = await release(request(second, 'forge', 0, replacement), replacement.key)
  const one = await release(request(second, 'forge', 1, replacement, zero.authority), replacement.key)
  await refuse({ ...input, upstream: one.authority })
  // Both sources are valid for a fresh department. A preview of one cannot release the other.
  const fresh = request(second, 'departments', 0, department, undefined, first.authority)
  const alternate = { ...fresh, upstream: zero.authority }
  const originalReview = (await publishLayer(fresh)).review
  assert.notEqual((await publishLayer(alternate)).review, originalReview)
  await refuse({ ...alternate, key: department.key, review: originalReview })

  const { policy } = input.upstream
  const original = await read(policy)
  for (const change of [
    (doc) => {
      doc.providers['forge/unapproved'] = {
        runner: 'node',
        file: 'adapter.mjs',
        sha256: sha('adapter'),
        packages: ['forge/matrix'],
      }
    },
    (doc) => {
      doc.sources.forge.expires = '2099-01-01T00:00:00Z'
    },
    (doc) => {
      doc.sources.forge.revoked = [sha('unrelated release')]
    },
    (doc) => {
      delete doc.sources.forge.snapshot['forge/channel@1.0.0']
    },
  ]) {
    const doc = structuredClone(original)
    change(doc)
    await write(policy, validatePolicy(doc))
    await refuse({ ...input, upstream: { policy, sha256: sha(await readFile(policy)) } })
  }
  await write(policy, original)
  const { location, snapshot } = original.sources.forge
  const path = resolve(dirname(policy), location, snapshot['forge/matrix@1.0.0'] + '.json')
  assert.equal((await publishLayer(input)).review, review)
  await appendFile(path, ' ')
  await refuse(approved)
})

test('a valid upstream signature cannot remove the required message approval', async (t) => {
  const base = await scratch(t)
  const forge = await identity(base, 'forge')
  const department = await identity(base, 'departments')
  const first = await release(request(base, 'forge', 0, forge), forge.key)
  const policy = resolve(base, 'changed', 'policy.json')
  const doc = await read(first.authority.policy)
  const source = doc.sources.forge
  const publicKey = await readFile(resolve(dirname(first.authority.policy), source.publicKey))
  const project = 'forge/engineering-gitea-ci-matrix@1.1.0'
  for (const [ref, record] of first.catalog.packages) {
    const manifest = structuredClone(record.manifest)
    if (ref === project) manifest.workflows.notify.approval = false
    const entry = await publish(manifest, resolve(dirname(policy), source.location), forge.key)
    source.snapshot[ref] = entry.sha256
  }
  await writeFile(resolve(dirname(policy), source.publicKey), publicKey, { flag: 'wx' })
  await write(policy, doc)
  const received = await openCatalog(policy)
  assert.equal(received.packages.get(project).manifest.workflows.notify.approval, false)
  const changed = { policy, sha256: sha(await readFile(policy)) }
  await refuse(request(base, 'departments', 0, department, undefined, changed))
})
