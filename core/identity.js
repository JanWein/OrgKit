import { createLocalJWKSet, createRemoteJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import { resolve } from 'node:path'
import { ensure, read } from './io.js'
import { bearer, matches, secret, serviceURL } from './http.js'
import { serviceFields } from './config.js'

const name = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const nonempty = z.string().min(1)
const permission = z.enum([
  'catalog',
  'plan',
  'deploy',
  'prune',
  'destroy',
  'status',
  'audit',
  'events',
  'reconcile',
  'history',
  'metrics',
  'deliveries',
  'write',
])
const grants = z.strictObject({
  permissions: z.array(permission),
  actions: z.array(z.string().regex(/^[a-z][a-z0-9/-]*\.[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/)).default([]),
})
const jwt = z.strictObject({
  issuer: nonempty,
  audience: nonempty,
  jwks: nonempty,
  algorithm: z.enum(['RS256', 'ES256', 'EdDSA']),
})
export const hubSchema = z.strictObject({
  apiVersion: z.literal('orgkit/hub-v1'),
  ...serviceFields,
  jwt: jwt.optional(),
  projects: z.record(
    name,
    z.strictObject({
      policy: nonempty,
      root: nonempty,
      indexes: nonempty.optional(),
      trustedLocal: z.boolean().default(false),
      dualControl: z.boolean().default(false),
      reconcileSeconds: z.number().int().min(5).max(86400).optional(),
      routes: z.record(z.string(), z.enum(['automatic', 'review'])).default({}),
      deliverySeconds: z.number().int().min(1).max(86400).optional(),
    }),
  ),
  identities: z.record(
    name,
    z.strictObject({
      tokenEnv: nonempty.optional(),
      subject: nonempty.optional(),
      clientId: nonempty.optional(),
      projects: z.record(name, grants),
    }),
  ),
})

export async function identityVerifier(config, base) {
  const staticTokens = [],
    subjects = new Map()
  for (const [id, principal] of Object.entries(config.identities)) {
    ensure(id !== 'controller' && id !== 'anonymous', 'Reserved identity')
    for (const project of Object.keys(principal.projects))
      ensure(Object.hasOwn(config.projects, project), 'Unknown project ' + project)
    const account = { id, projects: principal.projects }
    if (principal.tokenEnv) {
      ensure(!principal.subject && !principal.clientId, 'Use one identity source')
      const token = secret(principal.tokenEnv)
      ensure(!staticTokens.some((item) => matches(item.token, token)), 'Duplicate identity credential')
      staticTokens.push({ token, account })
    } else {
      ensure(config.jwt && principal.subject && principal.clientId, 'JWT subject and clientId required')
      const key = JSON.stringify([principal.subject, principal.clientId])
      ensure(!subjects.has(key), 'Duplicate JWT identity')
      subjects.set(key, account)
    }
  }
  const jwt = config.jwt
  let keys
  if (jwt) {
    if (/^https?:\/\//.test(jwt.jwks)) {
      const url = serviceURL(jwt.jwks)
      ensure(url.protocol === 'https:', 'JWT verification requires HTTPS or a local key set')
      keys = createRemoteJWKSet(url)
    } else keys = createLocalJWKSet(await read(resolve(base, jwt.jwks)))
  }
  return async (req) => {
    const token = bearer(req)
    if (!token) return
    const local = staticTokens.find((entry) => matches(token, entry.token))
    if (local) return local.account
    if (!jwt) return
    try {
      const { payload } = await jwtVerify(token, keys, {
        typ: 'at+jwt',
        issuer: jwt.issuer,
        audience: jwt.audience,
        algorithms: [jwt.algorithm],
        requiredClaims: ['exp', 'iat', 'sub', 'client_id', 'jti'],
        maxTokenAge: '1h',
      })
      return subjects.get(JSON.stringify([payload.sub, payload.client_id]))
    } catch {
      return undefined
    }
  }
}
