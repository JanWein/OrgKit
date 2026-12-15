// SPDX-License-Identifier: MIT
// Add a separately published history contract to the two existing channel
// cases. The signer is the operator's choice. Do not fetch a key from a suite.
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cli } from './checks.mjs'
import { ensure, read, sha } from './json.mjs'

const pins = ['records/channel-history', 'records/channel-reference']
const ref = (item) => item.name + '@' + item.version
const failed = 'Expected the reviewed history contract, interface and signer in the trusted catalog'

export async function historySuite(policy, signer) {
  ensure(typeof signer === 'string' && /^[a-f0-9]{64}$/.test(signer), failed)
  const entries = cli('catalog', '--policy', resolve(policy))
  const suite = await read(new URL('./channel.json', import.meta.url))
  for (const [i, name] of ['history.json', 'history-reference.json'].entries()) {
    const expected = await read(new URL(name, import.meta.url))
    const id = pins[i] + '@1.0.0'
    const found = entries.find((item) => ref(item.manifest) === id)
    // The signed registry uses the normalized, indented manifest.
    ensure(
      found &&
        ref(expected) === id &&
        found.signer === signer &&
        isDeepStrictEqual(found.manifest, expected) &&
        found.sha256 === sha(JSON.stringify(expected, null, 2) + '\n'),
      failed,
    )
    if (!i) suite.provides.history = { ref: id, sha256: found.sha256, signer }
  }
  for (const pin of [suite.requires.queue, suite.provides.channel]) {
    const found = entries.find((item) => ref(item.manifest) === pin.ref)
    ensure(found && found.sha256 === pin.sha256 && found.signer === pin.signer, failed)
  }
  for (const item of suite.cases) {
    const first = item.steps.find((s) => s.request.action === 'post' && !s.reject)
    for (const step of item.steps) {
      if (step.request.op !== 'apply') continue
      step.request.inputs = { project: first.request.input.project }
      const { outputs } = step.expect
      outputs.history = { retained: outputs.channel.messages }
    }
  }
  return suite
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [policy, fingerprint, out] = process.argv.slice(2)
  if (process.argv.length !== 5 || [policy, fingerprint, out].some((v) => !v || v.startsWith('-'))) {
    console.log('node history-suite.mjs OPERATOR_POLICY RECORDS_FINGERPRINT NEW_SUITE_JSON')
    process.exitCode = policy === '--help' && process.argv.length === 3 ? 0 : 1
  } else {
    try {
      const data = JSON.stringify(await historySuite(policy, fingerprint), null, 2) + '\n'
      await writeFile(out, data, { flag: 'wx', mode: 0o600 })
      console.log(JSON.stringify({ sha256: sha(data), executed: false, providerGrantsAdded: 0 }))
    } catch {
      console.error(failed + '. Choose a new output file.')
      process.exitCode = 1
    }
  }
}
