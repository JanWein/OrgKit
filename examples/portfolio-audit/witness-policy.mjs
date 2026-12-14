// SPDX-License-Identifier: MIT
import { check, fields, fileBytes, hex, parseJSON, sha } from './files.mjs'

export const policyStep = 'check the local witness policy and approved signer fingerprints'

// Neither the checkpoint nor the caller's claimed signer can supply trust.
// Check every signer against the same operator-pinned bytes on each invocation.
export async function checkWitnessPolicy(signers) {
  const { ORGKIT_WITNESS_POLICY: path, ORGKIT_WITNESS_POLICY_SHA256: expected } = process.env
  if (path === undefined && expected === undefined) return
  try {
    check(
      typeof path === 'string' &&
        path.trim() &&
        !/[\u0000-\u001f]/.test(path) &&
        !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(path) &&
        hex(expected),
    )
    const bytes = await fileBytes(path)
    check(sha(bytes) === expected)
    const policy = parseJSON(bytes)
    fields(policy, 'version', 'allowed', 'revoked')
    check(policy.version === 1)
    const { allowed, revoked } = policy
    for (const list of [allowed, revoked])
      check(Array.isArray(list) && list.length <= 256 && list.every(hex))
    // The union must be disjoint, including duplicates within either list.
    check(new Set([...allowed, ...revoked]).size === allowed.length + revoked.length)
    for (const signer of signers) check(allowed.includes(signer) && !revoked.includes(signer))
  } catch {
    // Do not expose paths, JSON fragments, digests or signer identities.
    throw Error(policyStep)
  }
}
