import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { compose } from '../core/compose.js'
import { publishAdapter } from '../core/distribution.js'
import { install } from '../core/ecosystem.js'
import { openCatalog, publish } from '../core/registry.js'
import { runtime } from '../core/runtime.js'
import { scaffold } from '../core/setup.js'
import { scratch } from './support.js'

test('install and replacement preserve repeated input slots but grant each contract request once', async (t) => {
  const base = await scratch(t)
  const { policy, folder } = await scaffold('sample/text', resolve(base, 'project'))
  const registry = resolve(folder, 'registries/sample')
  const key = resolve(folder, 'keys/sample.key')
  const exact = 'sample/text-value@1.0.0'
  const range = 'sample/text-value@^1.0.0'
  const requires = { left: exact, separator: range, right: exact }
  const join = {
    apiVersion: 'orgkit/v1',
    kind: 'Component',
    name: 'sample/join',
    version: '1.0.0',
    title: 'Join text',
    provider: 'sample/join',
    requires,
    provides: { value: exact },
  }
  await publish(join, registry, key)
  const adapter = resolve(base, 'join.mjs')
  await writeFile(
    adapter,
    `import { readFileSync } from 'node:fs'
const req = JSON.parse(readFileSync(0, 'utf8'))
if (req.op === 'apply') {
  const { left, separator, right } = req.dependencies
  console.log(JSON.stringify({ ok: true, outputs: { value: left + separator + right } }))
} else console.log(JSON.stringify({ ok: req.op === 'destroy' }))
`,
  )
  await publishAdapter('sample/adapter', '1.0.0', adapter, registry, key)
  const use = 'sample/join@1.0.0'
  let active = policy
  for (const replace of [false, true]) {
    const dir = resolve(base, replace ? 'replacement' : 'first')
    const args = [active, use, 'sample/adapter@1.0.0', dir]
    const preview = await install(...args, undefined, replace)
    assert.deepEqual(preview.inputs, requires)
    const { output, grant } = await install(...args, preview.review, replace)
    assert.deepEqual(grant.flows, [exact, range])
    active = output
  }

  const text = (message) => ({ use: 'sample/text@1.0.0', inputs: { message } })
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'consumer/text',
    version: '1.0.0',
    title: 'Text',
    nodes: {
      a: text('one'),
      b: text('two'),
      gap: text(' + '),
      join: { use, bindings: { left: 'a.value', separator: 'gap.value', right: 'b.value' } },
    },
    provides: join.provides,
    exports: { value: 'join.value' },
  }
  const catalog = await openCatalog(active)
  const engine = runtime(catalog, resolve(base, 'state'))
  assert.equal((await engine.apply(await compose(catalog, root))).outputs.value, 'one + two')
  await engine.destroy()
  catalog.policy.providers[join.provider].flows = []
  await assert.rejects(compose(catalog, root), /Data flow denied/)
})
