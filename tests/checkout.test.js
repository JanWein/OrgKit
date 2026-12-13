import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scratch } from './support.js'
import { examples, scaffold } from '../core/setup.js'
import { generate } from '../core/openapi.js'
import { treeDigest } from '../core/artifacts.js'
import { read, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'

// Exercise Git's actual clean and checkout conversions without a commit or user config.
async function checkout(folder) {
  const home = resolve(folder, '..')
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ATTR_NOSYSTEM: '1',
  }
  const git = (...args) =>
    promisify(execFile)('git', ['-c', 'core.autocrlf=true', ...args], {
      cwd: folder,
      windowsHide: true,
      env,
    })
  await git('init', '--quiet')
  await git('add', '--', '.')
  await git('checkout-index', '--all', '--prefix=../copy/')
  await access(resolve(home, 'copy/.gitattributes'))
  return resolve(home, 'copy')
}

test('Git with autocrlf preserves signed starter releases and the locked provider', async (t) => {
  const dir = await scratch(t)
  const starter = await scaffold('acme/notice', resolve(dir, 'source'))
  const original = await openCatalog(starter.policy)
  const { lock } = await compose(original, await read(starter.blueprint))
  await write(resolve(starter.folder, 'deployment/state.json'), { example: true })
  await writeFile(resolve(starter.folder, 'access.secret'), 'test')
  const copy = await checkout(starter.folder)
  await assert.rejects(access(resolve(copy, 'keys/acme.key')), { code: 'ENOENT' })
  await assert.rejects(access(resolve(copy, 'access.secret')), { code: 'ENOENT' })
  await assert.rejects(access(resolve(copy, 'deployment/state.json')), { code: 'ENOENT' })
  const catalog = await openCatalog(resolve(copy, 'policy.json'))
  assert.deepEqual(catalog.packages, original.packages)
  const plan = await compose(catalog, await read(resolve(copy, 'blueprint.json')), {}, lock)
  const engine = runtime(catalog, resolve(copy, 'deployment'))
  assert.equal((await engine.apply(plan)).outputs.value, 'Hello from acme')
  await engine.destroy()
})

test('Git with autocrlf preserves generated OpenAPI bundle pins and excludes secrets', async (t) => {
  const dir = await scratch(t)
  const folder = resolve(dir, 'reader')
  const mapping = await read(resolve(examples, 'openapi/gitea-mapping.json'))
  delete mapping.contract
  await generate(resolve(examples, 'openapi/gitea.json'), mapping, folder)
  // An author may already have reviewed files with CRLF before staging.
  await writeFile(resolve(folder, 'build/README.md'), 'Gitea version reader\r\n')
  const pin = await treeDigest(resolve(folder, 'build'))
  await writeFile(resolve(folder, 'test.secret'), 'test')
  const copy = await checkout(folder)
  await assert.rejects(access(resolve(copy, 'test.secret')), { code: 'ENOENT' })
  assert.equal(await treeDigest(resolve(copy, 'build')), pin)
})
