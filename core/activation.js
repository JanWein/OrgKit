// SPDX-License-Identifier: MIT
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { verifyInstalled } from './install-blueprint.js'
import { digest, ensure, MAX_BYTES } from './io.js'
import { validatePolicy } from './schema.js'
import { reviewGrants } from './activation-grants.js'
import { activationDigest, candidateDocument, selectionDigest } from './activation-pin.js'

export async function reviewActivation(options) {
  const { candidate: file, approve, review: installation } = options
  ensure(typeof file === 'string' && file.trim(), 'Choose an activation policy')
  ensure(
    typeof installation === 'string' && /^[a-f0-9]{64}$/.test(installation),
    'Expected installation review digest',
  )
  ensure(
    approve === undefined || (typeof approve === 'string' && /^[a-f0-9]{64}$/.test(approve)),
    'Expected activation review digest',
  )
  const { result, catalog, graph, policy } = await verifyInstalled(options)
  ensure(
    dirname(resolve(file)) === catalog.base,
    'Keep the activation policy beside the installed policy',
  )
  let candidate
  try {
    candidate = validatePolicy(await candidateDocument(file))
  } catch {
    throw Error('Invalid activation policy')
  }

  // Never open a registry, key or executable named by a changed candidate.
  const { providers, ...other } = candidate
  ensure(
    isDeepStrictEqual({ ...other, providers: {} }, { ...policy, providers: {} }),
    'Activation catalog changed',
  )
  ensure(
    isDeepStrictEqual(Object.keys(providers).sort(), Object.keys(policy.providers).sort()),
    'Activated providers changed',
  )
  const rows = reviewGrants(catalog, graph, policy, candidate)
  const ready = rows.every(
    (p) =>
      !p.missing.length &&
      !p.unusedActions.length &&
      !p.ineffectiveReadOnly &&
      !p.outOfScopeLifecycle &&
      !p.unusedMigrations &&
      !p.unusedMigrationRoutes,
  )
  const binding = {
    installation,
    blueprint: result.blueprint,
    selections: selectionDigest(graph.selections),
  }
  const review = await activationDigest(file, candidate, binding)
  const report = {
    scope: 'activation-review',
    ...binding,
    withoutEvidence: result.withoutEvidence,
    policyDigest: digest(candidate),
    executed: false,
    credentialsChecked: false,
    providers: rows,
    ready,
    review,
  }
  if (approve !== undefined) {
    ensure(approve === review, 'Activation review changed')
    ensure(ready, 'Resolve missing, unused or ineffective permissions before approving activation')
    report.activation = { ...binding, review }
  }
  ensure(Buffer.byteLength(JSON.stringify(report)) <= 2 * MAX_BYTES, 'Activation report too large')
  return report
}
