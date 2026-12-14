// SPDX-License-Identifier: MIT
import { realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { loadPolicy } from './baseline.js'
import { checkedJSON, digest, ensure, MAX_BYTES, pretty, regularBytes, sha } from './io.js'

// The request strings matter. Two different requests can select different
// versions of the same contract even within one approved snapshot.
export function selectionDigest(selections) {
  ensure(
    selections && typeof selections === 'object' && !Array.isArray(selections),
    'Invalid project activation selections',
  )
  return digest(
    Object.keys(selections)
      .sort()
      .map((ref) => {
        ensure(
          typeof selections[ref]?.version === 'string' && typeof selections[ref]?.sha256 === 'string',
          'Invalid project activation selection',
        )
        const { version, sha256 } = selections[ref]
        return [ref, version, sha256]
      }),
  )
}

// Bind relative connection references to the original operator directory.
// These digests are operator configuration, never a publisher credential.
export async function activationDigest(file, policy, { installation, blueprint, selections }) {
  const path = resolve(file)
  const parent = await realpath(dirname(path))
  return digest([
    'orgkit/activation-v1',
    installation,
    blueprint,
    selections,
    path,
    parent,
    digest(policy),
  ])
}

export async function candidateDocument(file) {
  try {
    const bytes = await regularBytes(file, MAX_BYTES, 'Activation policy changed')
    return checkedJSON(bytes, 'Activation policy')
  } catch {
    throw Error('Invalid activation policy')
  }
}

export async function projectPolicy(file, activation) {
  if (!activation) return loadPolicy(file)
  // Reject a substituted document before using its key paths, locations or
  // credential references. Verify this same object after the baseline too.
  const check = async (policy) => {
    ensure(
      activation.review === (await activationDigest(file, policy, activation)),
      'Project activation policy changed',
    )
    return policy
  }
  const policy = await loadPolicy(file, async (path) => check(await candidateDocument(path)))
  return check(policy)
}

export function checkActivationRoot(activation, root) {
  if (activation)
    ensure(
      root && sha(pretty(root)) === activation.blueprint,
      'Blueprint differs from project activation',
    )
}

export function checkActivationLock(activation, lock) {
  if (activation)
    ensure(
      lock?.selections && selectionDigest(lock.selections) === activation.selections,
      'Selections differ from project activation',
    )
}
