import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose'
import { resolve } from 'node:path'
import { z } from 'zod'
import { read, ensure } from './io.js'
import { serviceURL } from './http.js'

export const jwtSchema = z.strictObject({
  issuer: z.string().min(1),
  audience: z.string().min(1),
  jwks: z.string().min(1),
  algorithm: z.enum(['RS256', 'ES256', 'EdDSA']),
})

// Use separate resource audiences and principal mappings at Hub and worker.
export async function accessTokens(jwt, base, age) {
  let keys
  if (/^https?:\/\//.test(jwt.jwks)) {
    const url = serviceURL(jwt.jwks)
    ensure(url.protocol === 'https:', 'JWT verification requires HTTPS or a local key set')
    keys = createRemoteJWKSet(url)
  } else keys = createLocalJWKSet(await read(resolve(base, jwt.jwks)))
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, {
      typ: 'at+jwt',
      issuer: jwt.issuer,
      audience: jwt.audience,
      algorithms: [jwt.algorithm],
      requiredClaims: ['exp', 'iat', 'sub', 'client_id', 'jti'],
      maxTokenAge: age,
    })
    return payload
  }
}
