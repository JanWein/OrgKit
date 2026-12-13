import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { read } from '../core/io.js'
import { demo, examples } from '../core/setup.js'
import { openCatalog } from '../core/registry.js'
import { runtime } from '../core/runtime.js'

export async function scratch(t) {
  const base = await mkdtemp(resolve(tmpdir(), 'orgkit-test-'))
  t.after(() => rm(base, { force: true, recursive: true }))
  return base
}
export async function fixture(t) {
  const base = await scratch(t)
  const { policy } = await demo(base)
  const catalog = await openCatalog(policy)
  const state = resolve(base, 'deploy')
  const root = await read(resolve(examples, 'onboarding.json'))
  return { base, policy, catalog, state, engine: runtime(catalog, state), root }
}
