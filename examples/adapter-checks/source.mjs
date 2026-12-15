// SPDX-License-Identifier: MIT
// Export only the Git snapshot checked by prepare(). The caller checks the
// reviewer's proof and obtains approval before asking us to save any bytes.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { digest, ensure, sha } from './json.mjs'

const pretty = (value) => JSON.stringify(value, null, 2) + '\n'
const names = {
  node: ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json'],
  python: ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json'],
}

function snapshot({ plan, review, component, bytes }, source, license) {
  const reason = 'Expected a reviewed adapter at a complete Git commit'
  const { statement } = plan
  const { revision, entry, language } = statement.predicate
  ensure(
    typeof revision?.commit === 'string' &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision.commit) &&
      /^[a-f0-9]{64}$/.test(revision.componentFile) &&
      digest(statement) === plan.approval &&
      Object.hasOwn(names, language) &&
      review.language === language &&
      review.entry === entry &&
      entry === names[language][1] &&
      review.handlerChanged === true,
    reason,
  )

  // The registry signs the normalized component. The original blob hash
  // remains in the reviewed statement even when its whitespace differed.
  const manifest = pretty(component)
  const componentDigest = sha(manifest)
  ensure(
    component.kind === 'Component' &&
      component.provider === component.name &&
      review.component === component.name + '@' + component.version &&
      review.componentDigest === componentDigest,
    reason,
  )
  ensure(bytes.size === names[language].length, reason)
  const bundle = new Map()
  for (const name of names[language]) {
    const data = bytes.get(name)
    ensure(Buffer.isBuffer(data), reason)
    // Copy before the first await so later worktree or buffer changes
    // cannot affect what is written to the publisher's new directory.
    bundle.set(name, Buffer.from(data))
  }
  const files = [...bundle].map(([name, data]) => [name, sha(data)])
  const inventory = digest(files)
  ensure(
    isDeepStrictEqual(files, review.files) &&
      inventory === review.inventory &&
      isDeepStrictEqual(statement.subject, [
        { name: review.component, digest: { sha256: componentDigest } },
        { name: 'adapter', digest: { sha256: inventory } },
      ]),
    reason,
  )

  // Public provenance is supplied explicitly. Never infer a remote URL
  // (which may contain credentials) or a handler license from the SDK.
  ensure(
    typeof source === 'string' &&
      source.length <= 500 &&
      /^https:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:\/[A-Za-z0-9._~-]+)+\/?$/.test(source) &&
      URL.canParse(source) &&
      new URL(source).href === source,
    'Expected a public HTTPS repository URL without credentials, query or fragment',
  )
  ensure(
    typeof license === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+-]{0,127}$/.test(license),
    'Expected a license identifier for this bundle',
  )
  const provenance = {
    entry,
    source,
    revision: revision.commit,
    builder: 'orgkit-adapter-checks',
    license,
  }
  const summary = { component: review.component, componentDigest, inventory, provenance }
  return { summary, manifest, bundle }
}

export function sourcePlan(prepared, source, license) {
  return snapshot(prepared, source, license).summary
}

export async function saveSource(prepared, directory, source, license) {
  const { summary, manifest, bundle } = snapshot(prepared, source, license)
  const exclusive = { flag: 'wx', mode: 0o600 }
  const adapter = join(directory, 'adapter')
  await mkdir(directory, { mode: 0o700 })
  await mkdir(adapter, { mode: 0o700 })
  for (const [name, data] of bundle) await writeFile(join(adapter, name), data, exclusive)
  await writeFile(join(directory, 'component.json'), manifest, exclusive)
  await writeFile(join(directory, 'provenance.json'), pretty(summary.provenance), exclusive)
  return summary
}
