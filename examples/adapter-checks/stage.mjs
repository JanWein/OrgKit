// SPDX-License-Identifier: MIT
// The operator controls the parent directories throughout staging and review.
// Only the first phase of install runs here. It writes code without a grant.
import { lstat, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { cli } from './checks.mjs'
import { digest, ensure, file, parse, sha } from './json.mjs'

const changed = 'Expected exactly the reviewed adapter files in the staging directory'
const failed = 'Adapter staging failed. Check the new directory, policy and verified publication.'
const hash = /^[a-f0-9]{64}$/

function inventory({ review, bytes }, publication) {
  const names =
    review.language === 'node'
      ? ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json']
      : ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json']
  const files = names.map((name) => [name, sha(bytes.get(name))])
  ensure(
    ['python', 'node'].includes(review.language) &&
      bytes.size === names.length &&
      review.entry === names[1] &&
      isDeepStrictEqual(files, review.files) &&
      digest(files) === review.inventory &&
      publication.component === review.component &&
      publication.componentDigest === review.componentDigest &&
      publication.entry === review.entry &&
      publication.inventory === review.inventory,
    changed,
  )
  return names
}

async function snapshot(path, directory) {
  const stat = await lstat(path, { bigint: true })
  ensure(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1n, changed)
  if (process.geteuid) ensure(stat.uid === BigInt(process.geteuid()), changed)
  const { dev, ino, size, nlink, ctimeNs, mtimeNs } = stat
  return { dev, ino, size, nlink, ctimeNs, mtimeNs }
}

export async function checkStage(prepared, publication, stage) {
  try {
    const root = resolve(stage)
    const code = join(root, 'code')
    const names = inventory(prepared, publication)
    const initial = new Map()
    for (const [dir, expected] of [
      [root, ['code']],
      [code, names],
    ]) {
      initial.set(dir, await snapshot(dir, true))
      ensure(isDeepStrictEqual((await readdir(dir)).sort(), expected), changed)
    }
    for (const name of names) {
      const path = join(code, name)
      const expected = prepared.bytes.get(name)
      initial.set(path, await snapshot(path, false))
      ensure((await file(path, expected.length)).equals(expected), changed)
    }
    for (const [path, before] of initial) {
      ensure(isDeepStrictEqual(before, await snapshot(path, path === root || path === code)), changed)
    }
    return true
  } catch {
    throw Error(changed)
  }
}

export async function stageReviewed(prepared, publication, stage, policy) {
  try {
    inventory(prepared, publication)
    const { component, review, plan } = prepared
    const commit = plan.statement.predicate.revision?.commit
    const { adapter, componentDigest, componentSigner, adapterSigner, release } = publication
    ensure(
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) &&
        [componentDigest, componentSigner, adapterSigner, release].every((id) => hash.test(id)) &&
        review.component === component.name + '@' + component.version &&
        component.provider === component.name &&
        typeof adapter === 'string' &&
        !adapter.startsWith('-'),
      failed,
    )
    const root = resolve(stage)
    ensure((await lstat(dirname(root))).isDirectory(), failed)
    const existing = await lstat(root).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    ensure(!existing, failed)
    const document = await file(policy)
    const trusted = parse(document)
    ensure(isDeepStrictEqual(trusted.providers, {}), failed)
    const result = cli('install', review.component, adapter, root, '--policy', resolve(policy))
    const { review: approval, ...summary } = result
    const { provenance, policyDigest } = summary
    // A configured revocation baseline contributes to the effective policy.
    ensure(
      document.equals(await file(policy)) &&
        hash.test(policyDigest) &&
        (process.env.ORGKIT_REVOCATIONS !== undefined || policyDigest === digest(trusted)) &&
        approval === digest(summary) &&
        provenance?.revision === commit &&
        isDeepStrictEqual(summary, {
          policyDigest,
          component: review.component,
          adapter,
          componentDigest,
          componentSigner,
          adapterSigner,
          release,
          provider: component.provider,
          runner: review.language,
          inputs: component.requires || {},
          outputs: component.provides || {},
          files: review.files,
          actions: [],
          secrets: [],
          provenance,
        }),
      failed,
    )
    await checkStage(prepared, publication, root)
    return result
  } catch {
    throw Error(failed)
  }
}
