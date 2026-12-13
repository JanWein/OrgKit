import { z } from 'zod'
import { jwtSchema } from './access.js'
const text = z.string().min(1)
const identifier = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
const env = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
export const serviceFields = {
  storage: text,
  host: text.optional(),
  port: z.number().int().min(0).max(65535).optional(),
  tls: z.strictObject({ key: text, cert: text }).optional(),
}
export const registrySchema = z.strictObject({
  apiVersion: z.literal('orgkit/registry-v1'),
  ...serviceFields,
  namespaces: z.record(
    identifier,
    z.union([
      z.strictObject({
        publicKey: text,
        previousKeys: z.array(text).optional(),
        public: z.literal(true),
        writeTokenEnv: env.optional(),
      }),
      z.strictObject({
        publicKey: text,
        previousKeys: z.array(text).optional(),
        readTokenEnv: env,
        writeTokenEnv: env.optional(),
      }),
    ]),
  ),
})
export const workerSchema = z.strictObject({
  apiVersion: z.literal('orgkit/worker-v1'),
  ...serviceFields,
  jwt: jwtSchema.extend({ revoked: text.optional() }).optional(),
  clients: z.record(
    identifier,
    z.union([
      z.strictObject({ tokenEnv: env, policy: text }),
      z.strictObject({ subject: text, clientId: text, policy: text }),
    ]),
  ),
})
