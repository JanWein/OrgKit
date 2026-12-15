// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function browserPublishLayer(browser) {
  const page = await browser.newPage()
  const url = pathToFileURL(resolve('examples/project-directory/publish.html')).href
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route(/^https?:/, async (route) => {
    errors.push('Unexpected request')
    await route.abort()
  })
  const roles = ['forge', 'departments', 'organisations']
  const signer = '1'.repeat(64)
  const upstream = '2'.repeat(64)
  const previous = '3'.repeat(64)
  const review = 'a'.repeat(64)
  const disabled = async () => {
    assert(await page.isDisabled('#confirm'))
    assert.equal(await page.inputValue('#review'), '')
    assert.equal(await page.isChecked('#confirm'), false)
    assert(await page.isHidden('#publishCommand'))
    assert.equal(await page.textContent('#publishCommand'), '')
  }
  const authorise = async () => {
    await page.fill('#review', review)
    assert(await page.isHidden('#publishCommand'))
    await page.check('#confirm')
    assert(await page.isVisible('#publishCommand'))
  }
  try {
    await page.goto(url + '#de')
    assert.equal(await page.inputValue('#language'), 'de')
    await page.selectOption('#language', 'en')
    for (const [language, width] of [
      ['en', 1440],
      ['de', 320],
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await page.selectOption('#language', language)
      assert.equal(await page.getAttribute('html', 'lang'), language)
      const guide = language === 'de' ? 'getrennte-herausgeber' : 'publisher-layers'
      assert.equal(await page.getAttribute('#guide', 'href'), '../../docs/' + guide + '.md')
      for (const [index, role] of roles.entries()) {
        await page.selectOption('#publisher', role)
        assert.equal(await page.textContent('li[aria-current=step] strong'), role)
        assert.equal(
          await page.textContent('#fingerprint'),
          'node bin/orgkit.js fingerprint ../vault/' + role + '.pub',
        )
        for (const stage of [0, 1, 2]) {
          await page.selectOption('#stage', String(stage))
          assert.equal(await page.inputValue('#signer'), '')
          assert.equal(await page.isDisabled('#review'), true)
          assert.equal(await page.isVisible('#setup'), stage === 0)
          assert.equal(
            await page.textContent('#keygen'),
            stage === 0 ? 'node bin/orgkit.js keygen ../vault/' + role : '',
          )
          assert.equal(await page.isVisible('#upstream'), index > 0)
          assert.equal(await page.isVisible('#previous'), stage > 0)
          assert.equal(await page.textContent('#preview'), '')
          await disabled()
          await page.fill('#signer', signer)
          let preview =
            'node examples/project-directory/publish-layer.mjs ' +
            role +
            ' ' +
            stage +
            ' ../' +
            role +
            '-' +
            stage +
            ' ' +
            signer
          if (index) {
            assert(await page.isHidden('#preview'))
            await page.fill('#upstream', upstream)
            preview +=
              ' --upstream ../' +
              roles[index - 1] +
              '-' +
              stage +
              '/policy.json --upstream-sha256 ' +
              upstream
          }
          if (stage) {
            assert(await page.isHidden('#preview'))
            await page.fill('#previous', previous)
            preview +=
              ' --previous ../' + role + '-' + (stage - 1) + '/policy.json --previous-sha256 ' + previous
          }
          assert.equal(await page.textContent('#preview'), preview)
          assert(await page.isVisible('#preview'))
          await authorise()
          assert.equal(
            await page.textContent('#publishCommand'),
            preview + ' --review ' + review + ' --key ../vault/' + role + '.key',
          )
          assert(
            (await page.textContent('#share')).includes(
              String(
                [
                  [10, 12, 14],
                  [11, 14, 17],
                  [12, 16, 20],
                ][index][stage],
              ),
            ),
          )
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        }
      }
    }

    await page.fill('#review', review.toUpperCase())
    assert(await page.isDisabled('#confirm'))
    assert.equal(await page.textContent('#publishCommand'), '')
    await authorise()
    await page.fill('#review', 'b'.repeat(64))
    assert.equal(await page.isChecked('#confirm'), false)
    assert(await page.isHidden('#publishCommand'))
    for (const [field, value, invalid] of [
      ['signer', signer, signer + '0'],
      ['upstream', upstream, 'F'.repeat(64)],
      ['previous', previous, '1'.repeat(63) + '\n'],
    ]) {
      await authorise()
      await page.fill('#' + field, invalid)
      await disabled()
      assert.equal(await page.getAttribute('#' + field, 'aria-invalid'), 'true')
      assert(await page.isHidden('#preview'))
      assert.equal(await page.textContent('#preview'), '')
      await page.fill('#' + field, value)
      assert(await page.isVisible('#preview'))
      await disabled()
    }
    await authorise()
    await page.fill('#previous', '4'.repeat(64))
    assert(await page.isVisible('#preview'))
    await disabled()
    await authorise()
    await page.click('#clear')
    await disabled()
    assert(await page.isHidden('#preview'))
    assert.deepEqual(errors, [])
    console.log('Offline publishing helper checked all nine layer commands in English and German')
  } finally {
    await page.close()
  }
}
