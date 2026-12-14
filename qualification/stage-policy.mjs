// SPDX-License-Identifier: MIT
// Disposable examiner configuration for the qualification runs. In operation,
// a separate administrator supplies the current file and authenticated digest.
import { writeFile } from 'node:fs/promises'
import { sha } from '../core/io.js'

export async function witnessSettings(path, allowed, revoked = []) {
  const bytes = Buffer.from(JSON.stringify({ version: 1, allowed, revoked }) + '\n')
  await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
  return { ORGKIT_WITNESS_POLICY: path, ORGKIT_WITNESS_POLICY_SHA256: sha(bytes) }
}
