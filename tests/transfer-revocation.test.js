import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { checkRevocations, recordRevocations } from '../core/baseline.js'
import { write } from '../core/io.js'
import { packBlueprint, unpackBlueprint } from '../core/transfer.js'
import { scratch } from './support.js'

async function reviewed(t) {
  const saved = process.env.ORGKIT_REVOCATIONS
  delete process.env.ORGKIT_REVOCATIONS
  t.after(() => {
    if (saved === undefined) delete process.env.ORGKIT_REVOCATIONS
    else process.env.ORGKIT_REVOCATIONS = saved
  })
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const sample = 'examples/project-transfer/sample/'
  const archive = sample + 'review.json'
  const sha256 = (await readFile(sample + 'SHA256.txt', 'utf8')).trim()
  const initial = [sample + 'trust.json', archive, file('original'), sha256]
  const { output, root, adapters, releases } = await unpackBlueprint(
    ...initial,
    (await unpackBlueprint(...initial)).review,
  )
  const stale = await readFile(output)
  const copy = file('copy.json')
  const received = file('received')
  const pack = [output, root, copy, adapters]
  const unpack = [output, archive, received, sha256]
  const send = await packBlueprint(...pack)
  const receive = await unpackBlueprint(...unpack)
  assert.equal(send.sha256, sha256)
  const baseline = file('revocations.json')
  async function denied(reason) {
    process.env.ORGKIT_REVOCATIONS = baseline
    for (const [operation, args, preview] of [
      [packBlueprint, pack, send],
      [unpackBlueprint, unpack, receive],
    ]) {
      await assert.rejects(operation(...args, preview.review), reason)
      await assert.rejects(operation(...args), reason)
      assert.equal(existsSync(args[2]), false)
    }
    assert.deepEqual(await readFile(output), stale)
  }
  return { file, output, releases, baseline, denied }
}

for (const [kind, ref] of [
  ['Component', 'forge/tickets@1.0.0'],
  ['Adapter', 'lab/check-adapter@1.0.0'],
]) {
  test('a new ' + kind + ' revocation blocks both reviewed transfers under stale policy', async (t) => {
    const { file, output, releases, baseline, denied } = await reviewed(t)
    const item = releases.find((r) => r.ref === ref)
    assert.equal(item.kind, kind)
    const notice = file('notice.json')
    await write(notice, {
      namespace: ref.split('/')[0],
      fingerprint: item.signer,
      revoked: [item.sha256],
    })
    const args = [output, notice, baseline]
    const preview = await recordRevocations(...args)
    assert.deepEqual(preview.affectedReferences, [{ ref, sha256: item.sha256 }])
    await recordRevocations(...args, preview.review)
    await denied({ message: 'Revoked release ' + ref })
    const [impact] = (await checkRevocations(output)).publishers
    assert.deepEqual(impact.affectedReferences, preview.affectedReferences)
    assert.deepEqual(impact.affectedGrants, [])
  })
}

test('a missing configured revocation baseline prevents both transfer writes', async (t) => {
  const { baseline, denied } = await reviewed(t)
  await denied(/Missing revocation baseline/)
  assert.equal(existsSync(baseline), false)
})
