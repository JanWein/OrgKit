import { copyFile, readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initStack } from '../../core/stack.js'
import { read, write, sha, ensure } from '../../core/io.js'
import { keygen, publish, executionPin } from '../../core/registry.js'
import { serviceURL } from '../../core/http.js'

// Bootstrap only a fresh installation. The existing task calendar is operator-owned.
export async function calendarStack(dir, destination, credential, port = 4330) {
  const at = (name) => resolve(dir, name)
  ensure(
    serviceURL(destination).href === destination && destination.endsWith('/'),
    'Use the canonical CalDAV collection URL with a trailing slash',
  )
  const secret = resolve(credential)
  ensure((await stat(secret)).isFile(), 'Provide a mounted credential file')
  const stack = await initStack(dir, Number(port))
  const config = await read(at('hub.json'))
  const project = config.projects.sales
  project.dualControl = true
  delete project.deliverySeconds
  delete project.reconcileSeconds
  // The planner can propose teardown but has no right to execute it.
  config.identities.planner.projects.sales.permissions.push('destroy')
  await write(at('hub.json'), config)
  const { privateKey } = await keygen(at('publisher/keys/calendar'))
  const manifest = await read(new URL('./calendar.json', import.meta.url))
  const release = await publish(manifest, at('publisher/registries/calendar'), privateKey)
  const file = at('publisher/caldav.py')
  await copyFile(new URL('./caldav.py', import.meta.url), file)
  const shared = {
    sha256: sha(await readFile(file)),
    packages: [manifest.name],
    releases: [release.sha256],
    actions: ['north/queue#open'],
    flows: [],
    destination,
  }
  const worker = await read(at('publisher/policy.json'))
  worker.sources.calendar = { location: 'registries/calendar', publicKey: 'keys/calendar.pub' }
  const grant = { ...shared, runner: 'python', file: 'caldav.py', secretFiles: { CREDENTIAL: secret } }
  worker.providers[manifest.provider] = grant
  await write(at('publisher/policy.json'), worker)
  const operator = await read(at('policy.json'))
  operator.sources.calendar = {
    location: 'publisher/registries/calendar',
    publicKey: 'publisher/keys/calendar.pub',
  }
  const { endpoint, tokenEnv } = operator.providers['north/tasks']
  operator.providers[manifest.provider] = {
    ...shared,
    runner: 'remote',
    endpoint,
    tokenEnv,
    workerPin: executionPin(grant),
  }
  await write(at('policy.json'), operator)
  const root = await read(new URL('../follow-up.json', import.meta.url))
  root.nodes.inbox.use = 'calendar/tasks@1.0.0'
  root.workflows.followup.attempts = 1
  await write(at('sales.json'), root)
  return stack
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [folder, url, secret, port] = process.argv.slice(2)
  if (!folder || !url || !secret)
    throw Error('Use calendar-stack.mjs <new-directory> <collection-url> <credential-file> [port]')
  const stack = await calendarStack(folder, url, secret, port)
  console.log(
    'Prepared a new team deployment on port ' +
      stack.port +
      '. Review both policies before starting the services.',
  )
}
