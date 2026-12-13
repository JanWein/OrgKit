import { readFile } from 'node:fs/promises'
import { ensure, pretty } from './io.js'

const source = (path) => readFile(new URL(path, import.meta.url), 'utf8')

// Only routes.json varies with the selected component. Copy the SDK and its
// license from this installation so the finished bundle needs no OrgKit import.
export async function adapterFiles(language, routes) {
  ensure(language === 'node' || language === 'python', 'Choose node or python')
  const sdk = language === 'node' ? 'provider.mjs' : 'orgkit_provider.py'
  const extension = language === 'node' ? '.mjs' : '.py'
  const entry = 'adapter' + extension
  const handlers = 'handlers' + extension
  const { name, actions, events } = routes
  return {
    LICENSE: await source('../LICENSE'),
    [sdk]: await source('../sdk/' + sdk),
    'routes.json': pretty({ name, actions, events }),
    [entry]: await source('../sdk/starter/' + entry),
    [handlers]: await source('../sdk/starter/' + handlers),
  }
}
