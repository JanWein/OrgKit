import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { writeFile, mkdir } from 'node:fs/promises'
import { scratch } from './support.js'
import { treeDigest } from '../core/artifacts.js'
import { executeLocal } from '../core/execute.js'

test('networkless, read-only container runs code with only a writable state directory', async (t) => {
  const dir = await scratch(t)
  const bundle = resolve(dir, 'bundle'),
    state = resolve(dir, 'state')
  await mkdir(bundle)
  await mkdir(state)
  const file = resolve(bundle, 'entry.mjs')
  await writeFile(
    file,
    `import {writeFileSync} from 'node:fs'
 import {networkInterfaces} from 'node:os'
 let locked=false
 try{writeFileSync('/bundle/changed','x')}catch{locked=true}
 writeFileSync('receipt','ok')
 console.log(JSON.stringify({ok:true,locked,uid:process.getuid(),network:Object.keys(networkInterfaces())}))`,
  )
  const result = await executeLocal(
    {
      runner: 'node',
      file,
      inventoryRoot: bundle,
      inventory: await treeDigest(bundle),
      container: process.env.ORGKIT_TEST_IMAGE,
    },
    {},
    state,
  )
  assert(result.locked)
  assert(result.uid > 0)
  assert(result.network.every((name) => name === 'lo'))
})
