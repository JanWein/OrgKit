import { createPublicKey } from 'node:crypto'
import { ensure, sha } from './io.js'

export const fingerprint = (key) => sha(key.export({ type: 'spki', format: 'der' }))
export function publicFingerprint(bytes) {
  const expected = 'Expected one PEM-encoded Ed25519 public key (SPKI)'
  ensure(bytes.length <= 4096, expected)
  const pem = bytes.toString('utf8').trim().replaceAll('\r\n', '\n')
  // createPublicKey also accepts private keys and ignores trailing PEM objects.
  const match = /^-----BEGIN PUBLIC KEY-----\n([A-Za-z0-9+/\n]+={0,2})\n-----END PUBLIC KEY-----$/.exec(
    pem,
  )
  ensure(match, expected)
  let key
  try {
    key = createPublicKey(pem)
  } catch {
    throw new Error(expected)
  }
  ensure(key.asymmetricKeyType === 'ed25519', expected)
  ensure(
    key.export({ type: 'spki', format: 'der' }).toString('base64') === match[1].replaceAll('\n', ''),
    expected,
  )
  return fingerprint(key)
}
