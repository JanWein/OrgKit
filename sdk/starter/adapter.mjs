// Edit handlers.mjs to implement the component. The operator grants actions separately.
import { readFileSync } from 'node:fs'
import { failure, runProvider } from './provider.mjs'
import * as handlers from './handlers.mjs'

const routes = JSON.parse(readFileSync(new URL('./routes.json', import.meta.url), 'utf8'))

function checked(handler) {
  return async (request) => {
    if (request.package !== routes.name) throw failure('Unexpected component package')
    const { op, port, action } = request
    // JavaScript property lookups can coerce arrays into string keys.
    if (op === 'invoke' && (typeof port !== 'string' || typeof action !== 'string'))
      throw failure('Invalid action')
    const result = await handler(request)
    // An action's return value is business data, wrapped in output by the SDK.
    if (op !== 'invoke' && Object.hasOwn(result ?? {}, 'events')) {
      if (op !== 'apply' || !Array.isArray(result.events)) throw failure('Unexpected events')
      for (const { port, event } of result.events) {
        if (
          typeof port !== 'string' ||
          !Object.hasOwn(routes.events, port) ||
          !routes.events[port].includes(event)
        )
          throw failure('Undeclared event')
      }
    }
    return result
  }
}

const actions = Object.create(null)
const invoke = checked(handlers.invoke)
for (const [port, names] of Object.entries(routes.actions)) {
  const operations = Object.create(null)
  for (const name of names) operations[name] = invoke
  actions[port] = operations
}

await runProvider({
  apply: checked(handlers.apply),
  status: checked(handlers.status),
  destroy: checked(handlers.destroy),
  snapshot: typeof handlers.snapshot === 'function' ? checked(handlers.snapshot) : undefined,
  actions,
})
