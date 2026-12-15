// SPDX-License-Identifier: MIT
import { isAbsolute } from 'node:path'
import { ensure, file, parse, sha } from './json.mjs'

export const reviewerError =
  'Reviewer policy rejected. Check the trusted file, digest, expiry and authorized reviewer. Discard any pending output.'

const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

// Only the operator's process can select this policy. The per-command pin and
// the proof signature are still required, even if the signer is authorized.
export async function reviewerPolicy(fingerprint) {
  const { ORGKIT_REVIEWER_POLICY: path, ORGKIT_REVIEWER_POLICY_SHA256: pin } = process.env
  const unchanged = () =>
    process.env.ORGKIT_REVIEWER_POLICY === path && process.env.ORGKIT_REVIEWER_POLICY_SHA256 === pin

  async function recheck() {
    try {
      ensure(unchanged())
      if (path === undefined && pin === undefined) return
      ensure(
        hash(pin) &&
          typeof path === 'string' &&
          isAbsolute(path) &&
          !/[\u0000-\u001f]/.test(path) &&
          !/^[\\/]{2}/.test(path) &&
          (process.platform !== 'win32' || /^[a-z]:[\\/][^:]+$/i.test(path)),
      )
      const bytes = await file(path, 64 * 1024)
      ensure(unchanged() && sha(bytes) === pin)
      const policy = parse(bytes)
      const { version, expires, allowed, revoked } = policy
      ensure(version === 1 && Object.keys(policy).length === 4)
      for (const list of [allowed, revoked])
        ensure(Array.isArray(list) && list.length <= 256 && list.every(hash))
      ensure(new Set([...allowed, ...revoked]).size === allowed.length + revoked.length)
      ensure(allowed.includes(fingerprint) && !revoked.includes(fingerprint))
      ensure(
        typeof expires === 'string' &&
          expires.length === 24 &&
          new Date(expires).toISOString() === expires &&
          Date.now() < Date.parse(expires),
      )
      return { sha256: pin, expires }
    } catch {
      // Never pass paths, key fingerprints or policy contents to the caller.
      throw Error(reviewerError)
    }
  }

  return { summary: await recheck(), recheck }
}
