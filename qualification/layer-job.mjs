// SPDX-License-Identifier: MIT
// One controlled CI publisher per process. Only the public folder travels
// between jobs. The workflow passes the anchor digest separately.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { checkedJSON, MAX_BYTES, pretty, regularBytes, sha } from '../core/io.js'
import { keygen, publicFingerprint } from '../core/registry.js'
import { inspectLayers } from './layer-inbox.mjs'

const roles = ['forge', 'departments', 'organisations']
const stages = [0, 1, 2]
const runtime = resolve(import.meta.dirname, '..')
const cli = resolve(runtime, 'examples/project-directory/publish-layer.mjs')
const run = promisify(execFile)
const hash = /^[a-f0-9]{64}$/

function outside(parent, child) {
  const path = relative(parent, child)
  return isAbsolute(path) || path === '..' || path.startsWith('..' + sep)
}

async function command(args) {
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env
  const { stdout } = await run(process.execPath, [cli, ...args], {
    env: { PATH, SystemRoot, TEMP, TMP, TMPDIR },
    encoding: 'buffer',
    timeout: 120000,
    windowsHide: true,
  }).catch(() => {
    // execFile errors can contain the private key path and the entire command.
    const operation = args.includes('--key') ? 'publication' : 'preview'
    throw Error(args[0] + ' edition ' + args[1] + ' ' + operation + ' failed')
  })
  return checkedJSON(stdout, 'Layer publication')
}

async function produce(publisher, root, upstream, approved) {
  const index = roles.indexOf(publisher)
  assert(
    index >= 0 && root && process.argv.length === (index === 0 ? 4 : 6),
    'Usage: node qualification/layer-job.mjs forge|departments|organisations NEW_PUBLIC_ROOT [UPSTREAM_ROOT APPROVED_ANCHOR_SHA256]',
  )
  const destination = resolve(await realpath(dirname(resolve(root))), basename(resolve(root)))
  const source = index ? await realpath(upstream) : undefined
  if (source) assert(outside(source, destination), 'Keep incoming and outgoing artifacts separate')
  const prior = index ? await inspectLayers(source, approved, roles[index - 1]) : undefined
  await mkdir(destination, { mode: 0o700 })
  const keys = await mkdtemp(resolve(await realpath(tmpdir()), 'orgkit-layer-'))
  try {
    assert(outside(await realpath(runtime), keys) && outside(destination, keys))
    if (source) assert(outside(source, keys))
    let pair, signer
    try {
      pair = await keygen(resolve(keys, publisher))
      signer = publicFingerprint(await regularBytes(pair.publicKey, 4096, 'Expected one key'))
    } catch {
      throw Error('Cannot create temporary signing identity')
    }
    const signers = { ...prior?.signers, [publisher]: signer }
    const policies = []
    const counts = []
    for (const stage of stages) {
      const directory = resolve(destination, String(stage))
      const args = [publisher, String(stage), directory, signer]
      if (source)
        args.push(
          '--upstream',
          resolve(source, String(stage), 'policy.json'),
          '--upstream-sha256',
          prior.policies[stage],
        )
      if (stage)
        args.push(
          '--previous',
          resolve(destination, String(stage - 1), 'policy.json'),
          '--previous-sha256',
          policies[stage - 1],
        )

      const preview = await command(args)
      assert.equal(preview.published, false)
      assert.equal(preview.publisher, publisher)
      assert.equal(preview.stage, stage)
      assert.equal(preview.signer, signer)
      assert.match(preview.review, hash)
      assert.equal(preview.releases.length, index ? 1 : stage ? 2 : 10)
      await assert.rejects(lstat(directory), { code: 'ENOENT' })
      const publication = await command([...args, '--review', preview.review, '--key', pair.privateKey])
      assert.equal(publication.published, true)
      assert.equal(publication.review, preview.review)
      assert.deepEqual(publication.releases, preview.releases)
      const file = resolve(directory, 'policy.json')
      assert.equal(publication.policy, file)
      const bytes = await regularBytes(file, MAX_BYTES, 'Expected one public policy')
      assert.equal(sha(bytes), publication.sha256)
      const { sources } = checkedJSON(bytes)
      if (source) {
        const upstreamFile = resolve(source, String(stage), 'policy.json')
        const original = await regularBytes(upstreamFile, MAX_BYTES, 'Expected public upstream policy')
        assert.equal(sha(original), prior.policies[stage])
        const { [publisher]: own, ...inherited } = sources
        assert.equal(own.fingerprint, signer)
        assert.deepEqual(inherited, checkedJSON(original).sources)
      }
      for (const { ref, sha256 } of preview.releases) {
        assert(ref.startsWith(publisher + '/'))
        assert.match(sha256, hash)
        assert.equal(sources[publisher].snapshot[ref], sha256)
      }
      const count = Object.values(sources).reduce((n, s) => n + Object.keys(s.snapshot).length, 0)
      assert.equal(count, 10 + index + stage * (2 + index))
      counts.push(count)
      policies.push(publication.sha256)
    }

    const document = { signers, policies }
    const bytes = pretty(document)
    await writeFile(resolve(destination, 'anchor.json'), bytes, { flag: 'wx' })
    const anchor = sha(bytes)
    assert.deepEqual(await inspectLayers(destination, anchor, publisher), document)
    return { publisher, signer, anchor, counts }
  } finally {
    await rm(keys, { recursive: true, force: true, maxRetries: 5 }).catch(() => {
      throw Error('Cannot remove temporary signing identity')
    })
  }
}

console.log(JSON.stringify(await produce(...process.argv.slice(2))))
