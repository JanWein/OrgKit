// OrgKit v1 adapter SDK. Bundle this module with a trusted deployment or use
// it directly from the locally installed orgkit/provider export.
import { readFileSync } from 'node:fs'

export async function dispatch(handlers, request) {
  if (request?.apiVersion !== 'orgkit/provider-v1') throw Error('Unsupported request version')
  const { op } = request
  const handler = op === 'invoke' ? handlers.actions?.[request.port]?.[request.action] : handlers[op]
  if (
    !['apply', 'status', 'destroy', 'invoke', 'snapshot'].includes(op) ||
    typeof handler !== 'function'
  )
    throw Error('Unsupported operation')
  const result = await handler(request)
  if (op === 'invoke') return { ok: true, output: result }
  if (op === 'snapshot' && !Object.hasOwn(result || {}, 'snapshot')) throw Error('Missing snapshot')
  if (op === 'apply' && (!result?.outputs || typeof result.outputs !== 'object'))
    throw Error('apply must return outputs')
  if (op === 'status' && typeof result?.healthy !== 'boolean') throw Error('status must return healthy')
  return { ...result, ok: true }
}
export async function runProvider(handlers) {
  let reply
  try {
    reply = await dispatch(handlers, JSON.parse(readFileSync(0, 'utf8')))
  } catch (e) {
    reply = { ok: false, error: e.publicMessage || 'Provider operation failed' }
  }
  process.stdout.write(JSON.stringify(reply))
}
export function failure(message) {
  const error = new Error(message)
  error.publicMessage = message
  return error
}
