// SPDX-License-Identifier: MIT
// A one-time transfer belongs to the operator. Keep the four canonical
// blueprints unchanged and never send these temporary copies to a recipient.
import assert from 'node:assert/strict'
import { createPublicKey } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cli } from './checks.mjs'
import { file, sha } from './json.mjs'

const ref = (m) => m.name + '@' + m.version
const pins = (m) => m.metadata['orgkit.dependencies'].selections
const bytes = (m) => Buffer.from(JSON.stringify(m, null, 2) + '\n')

// Only the Hub's operator owns this private trial registry. Every replacement
// is derived from the exact signed child selected by its original parent.
export async function cutover(root, catalog, editions) {
  const entries = cli('catalog', '--policy', catalog)
  const records = new Map(entries.map((r) => [ref(r.manifest), r]))
  const version = '1.1.0'
  for (const [i, id] of ['company/engineering@1.0.0', 'company/engineering@1.1.0'].entries()) {
    assert.deepEqual(editions[i].blueprint, records.get(id).manifest)
    assert.equal(sha(bytes(editions[i].blueprint)), records.get(id).sha256)
  }
  const path = (name) => join(root, name)
  const { publicKey, privateKey } = cli('keygen', path('cutover'))
  try {
    const key = createPublicKey(await file(publicKey))
    const signer = sha(key.export({ type: 'spki', format: 'der' }))
    const source = { publicKey, location: path('local'), fingerprint: signer, snapshot: {} }
    const replacements = new Map()
    // Work outwards. A team is nested three times, so relocating it changes
    // both the immediate node and the dependency pins of all three parents.
    for (const [original, local, node] of [
      ['group/team', 'team', 'team'],
      ['workspace/engineering', 'project', 'desk'],
      ['division/engineering', 'division', 'project'],
      ['company/engineering', 'company', 'division'],
    ]) {
      const id = original + '@' + version
      const draft = structuredClone(records.get(id).manifest)
      const child = draft.nodes[node]
      assert.equal(child.transfer, undefined)
      if (local === 'team') {
        assert.equal(child.use, 'partner/channel@1.1.0')
        child.transfer = 'history'
      } else {
        child.use = replacements.get(child.use).ref
      }
      draft.name = 'cutover/' + local
      const selections = pins(draft)
      for (const [before, after] of replacements) {
        const signed = records.get(before)
        assert.deepEqual(selections[before], { version, signer: signed.signer, sha256: signed.sha256 })
        delete selections[before]
        selections[after.ref] = { version, signer, sha256: after.sha256 }
      }
      if (local === 'company') return { source, draft }
      const input = path(local + '.json')
      const content = bytes(draft)
      await writeFile(input, content, { flag: 'wx', mode: 0o600 })
      const review = sha(content)
      const signed = cli('publish', input, source.location, '--key', privateKey, '--review', review)
      assert.equal(ref(signed), ref(draft))
      assert.equal(signed.sha256, review)
      source.snapshot[ref(draft)] = review
      replacements.set(id, { ref: ref(draft), sha256: review })
    }
  } finally {
    await unlink(privateKey)
  }
}
