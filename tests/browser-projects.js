// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { read, write } from '../core/io.js'
import { openCatalog } from '../core/registry.js'
import { projects } from '../examples/projects/setup.mjs'
import { browserOrganisation } from './browser-organisation.js'

export async function browserProjects(base, browser) {
  const page = await browser.newPage({ acceptDownloads: true })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.name))
  await page.route(/^https?:/, async (route) => {
    errors.push('Unexpected request')
    await route.abort()
  })
  const url = pathToFileURL(resolve('examples/projects/configure.html')).href
  const select = (id, value) => page.selectOption('#' + id, value)
  const fill = (id, value) => page.fill('#' + id, value)
  async function exported(filename) {
    assert(await page.isEnabled('#download'))
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')])
    try {
      assert.equal(download.suggestedFilename(), filename)
      return await read(await download.path())
    } finally {
      await download.delete()
    }
  }
  async function fits(width) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert(await page.locator('#pack').evaluate((command) => command.scrollWidth <= command.clientWidth))
  }
  try {
    await page.goto(url + '#de')
    assert.equal(await page.inputValue('#language'), 'de')
    await page.goto('about:blank')
    await page.goto(url)
    assert.equal(await page.inputValue('#language'), 'en')
    await fill('checkout', '')
    assert(await page.isDisabled('#download'))
    assert(await page.isVisible('#pack'))
    assert.equal(await page.getAttribute('#catalogGuide', 'href'), '../project-directory/README.md')
    assert.match(await page.textContent('#packReview'), /preview writes no file.*--review/s)
    await fill('checkout', 'existing checkout')
    const first = await exported('connections.json')
    await select('language', 'de')
    assert.deepEqual(await exported('verbindungen.json'), first)
    assert.equal(await page.getAttribute('#catalogGuide', 'href'), '../project-directory/START-DE.md')
    assert((await page.getAttribute('#organisation', 'href')).endsWith('/configure.html#de'))
    await fits(320)
    await select('source', 'gitea')
    for (const invalid of [
      'https://code.example.org/' + 'a'.repeat(500) + '/api/v1/repos/acme/web/',
      'https://user:example@code.example.org/api/v1/repos/acme/web/',
      'https://code.example.org/api/v1/repos/acme/web/?private=1',
      'https://code.example.org/api/v1/repos/acme%2Fother/web/',
      'http://code.example.org/api/v1/repos/acme/web/',
    ]) {
      await fill('giturl', invalid)
      assert(await page.isDisabled('#download'))
    }
    const git = 'https://code.example.org/api/v1/repos/acme/web/'
    const room = 'https://chat.example.org/_matrix/client/v3/rooms/%21room%3Aexample.org/'
    await fill('giturl', git)
    await page.check('#ci')
    await fill('creator', 'two users')
    assert(await page.isDisabled('#download'))
    await fill('creator', 'test-ci')
    await fill('context', 'ci/main')
    await select('channel', 'matrix')
    assert(await page.isDisabled('#download'))
    await select('layer', 'desk')
    assert.match(await page.textContent('#pack'), /forge\/desk-gitea-issues-matrix@1\.1\.0 .* --part$/)
    assert.match(await page.textContent('#layerHint'), /--part.*Git-Revision/)
    assert.match(await page.textContent('#packReview'), /Vorschau schreibt keine Datei.*--review/s)
    await fits(320)
    await select('layer', 'organisations')
    assert.match(await page.textContent('#layerHint'), /vollständigen Blueprint/)
    await fill('matrixurl', room)
    await fits(390)
    await fits(320)
    await select('language', 'en')
    await fits(320)
    await fits(1440)
    await mkdir(resolve(base, 'existing checkout'), { recursive: true })
    await mkdir(resolve(base, 'secrets'))
    for (const name of ['git', 'ci', 'matrix'])
      await writeFile(resolve(base, 'secrets', name + '.secret'), 'synthetic-' + name, { mode: 0o600 })
    const settings = resolve(base, 'connections.json')
    const seen = new Set()
    const directory = await openCatalog(resolve('examples/project-directory/sample/policy.json'))
    const offered = new Set()
    for (const layout of ['engineering', 'project']) {
      await select('layout', layout)
      for (const source of ['ordered', 'tip', 'gitea', 'checked']) {
        const checked = source === 'checked'
        const hosted = checked || source === 'gitea'
        await select('source', hosted ? 'gitea' : source)
        if (hosted) await page.locator('#ci').setChecked(checked)
        for (const channel of ['local', 'matrix']) {
          await select('channel', channel)
          const config = await exported('connections.json')
          if (!hosted) assert.match(await page.textContent('#files'), /relative to the configuration/)
          if (checked) assert.match(await page.textContent('#inspect'), /issues\/rule.json/)
          assert.deepEqual(config, {
            layout,
            ...(hosted
              ? { gitea: { url: git, credentialFile: 'secrets/git.secret' } }
              : { checkout: 'existing checkout' }),
            ...(source === 'ordered' && { ordered: true }),
            ...(checked && {
              commitStatus: {
                context: 'ci/main',
                creator: 'test-ci',
                credentialFile: 'secrets/ci.secret',
              },
            }),
            ...(channel === 'matrix' && {
              matrix: { url: room, credentialFile: 'secrets/matrix.secret' },
            }),
          })
          const name = await page.textContent('#name')
          for (const layer of ['desk', 'forge', 'departments', 'organisations']) {
            await select('layer', layer)
            const ref = await page.textContent('#selectedRelease')
            const release = directory.packages.get(ref)?.manifest
            assert.equal(release?.kind, 'Blueprint')
            assert.equal(
              await page.textContent('#starter'),
              'node bin/orgkit.js starter blueprint agency/rollout ../rollout --policy examples/project-directory/sample/policy.json --from ' +
                ref,
            )
            assert.equal((await page.textContent('#design')).includes('--part'), layer === 'desk')
            const part = layer === 'desk'
            const filename = part ? 'team.orgkit.json' : 'blueprint.orgkit.json'
            assert.equal(
              await page.textContent('#pack'),
              'node bin/orgkit.js pack-blueprint ' +
                ref +
                ' ../' +
                filename +
                ' --policy examples/project-directory/sample/policy.json' +
                (part ? ' --part' : ''),
            )
            assert.equal(await page.isVisible('#parentContract'), part)
            assert.equal((await page.textContent('#layerHint')).includes('--part'), part)
            if (layer === 'desk') {
              assert.equal(release.requires.head, 'forge/revision@1.0.0')
              assert.equal(await page.textContent('#parentContract'), 'head=' + release.requires.head)
              assert.equal(ref, (await page.textContent('#deskpin')).replace('@1.0.0', '@1.1.0'))
            } else {
              assert.equal(
                ref,
                name
                  .replace('forge/', layer + '/')
                  .replace('@1.0.0', layer === 'forge' ? '@1.1.0' : '@1.0.0'),
              )
              assert.deepEqual(release.inputs.required, ['project'])
            }
            assert.equal(
              await page.isVisible('#operate'),
              ref === 'organisations/engineering-gitea-ci-matrix@1.0.0',
            )
            offered.add(ref)
          }
          assert(!seen.has(name))
          seen.add(name)
          await write(settings, config)
          const stack = resolve(base, 'stack-' + seen.size)
          await projects(stack, settings)
          const { packages } = await openCatalog(resolve(stack, 'publisher/policy.json'))
          const { projects: installed } = await read(resolve(stack, 'hub.json'))
          assert.deepEqual(Object.keys(installed), [layout])
          assert.equal(installed[layout].protectDeliveries, true)
          const root = await read(resolve(stack, installed[layout].root))
          assert.deepEqual(packages.get(name)?.manifest, { ...root, name: name.split('@')[0] })
          if (layout === 'engineering') {
            assert.equal(root.nodes.desk.use, await page.textContent('#deskpin'))
            assert(packages.has(root.nodes.desk.use))
          }
        }
      }
    }
    assert.equal(seen.size, 16)
    assert.equal(offered.size, 52)
    console.log('Project catalog matched 52 signed blueprints at four layers')
    assert.deepEqual(errors, [])
    console.log(
      'Offline project configurator installed 16 signed layouts from English and German inputs',
    )
  } finally {
    await page.close()
  }
  await browserOrganisation(resolve(base, 'recipient'), browser)
}
