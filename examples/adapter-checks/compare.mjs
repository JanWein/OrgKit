// SPDX-License-Identifier: MIT
// Compare two independently verified definition-only transfers without
// installing either catalog or accepting a provider grant from the sender.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { cli } from './checks.mjs'
import { digest, ensure, file, parse, read, sha } from './json.mjs'

const usage = 'node compare.mjs OLD_TRANSFER OLD_SHA256 OLD_TRUST NEW_TRANSFER NEW_SHA256 NEW_TRUST'
const invalid = 'Expected two complete, signed definition-only transfers and approved trust policies'
const pin = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)

async function inspect(dir, name, { transfer, sha256, trust }) {
  ensure(pin(sha256), invalid)
  const policy = resolve(trust)
  const document = await file(policy)
  const rules = parse(document)
  ensure(isDeepStrictEqual(rules.providers, {}), invalid)
  const destination = join(dir, name)
  const args = [
    'unpack-blueprint',
    resolve(transfer),
    destination,
    '--policy',
    policy,
    '--sha256',
    sha256,
  ]
  const preview = cli(...args)
  ensure(
    preview.operation === 'unpack' &&
      preview.sha256 === sha256 &&
      !preview.part &&
      preview.providerGrantsAdded === 0 &&
      preview.adapters.length === 0 &&
      !preview.releases.some((r) => r.kind === 'Adapter') &&
      pin(preview.review),
    invalid,
  )
  const received = cli(...args, '--review', preview.review)
  ensure(
    received.review === preview.review &&
      received.output === join(destination, 'policy.json') &&
      isDeepStrictEqual((await read(received.output)).providers, {}),
    invalid,
  )
  const entry = preview.releases.find((r) => r.ref === preview.root)
  ensure(entry?.kind === 'Blueprint' && pin(entry.signer) && pin(entry.sha256), invalid)
  const { manifest } = cli('catalog', '--policy', received.output).find(
    (r) => r.manifest.name + '@' + r.manifest.version === preview.root,
  )
  ensure(sha(JSON.stringify(manifest, null, 2) + '\n') === entry.sha256, invalid)
  return {
    entry,
    refs: preview.releases.map((r) => r.ref),
    manifest,
    policy: received.output,
    trust: policy,
    summary: {
      root: preview.root,
      sha256,
      signer: entry.signer,
      policyDigest: preview.policyDigest,
      trustSha256: sha(document),
    },
  }
}

// Reuse the public update checker. Keep the original public interface in
// the enclosing draft and preserve the operator's required input bindings.
function envelope(before, after) {
  const { inputs, provides = {} } = before.manifest
  const forwarded = new Set(inputs?.required || [])
  for (const node of Object.values(before.manifest.nodes)) {
    for (const value of Object.values(node.inputs || {})) {
      if (value && typeof value === 'object' && Object.hasOwn(value, '$input'))
        forwarded.add(value.$input)
    }
  }
  const settings = Object.fromEntries([...forwarded].map((k) => [k, { $input: k }]))
  const used = new Set([...before.refs, ...after.refs])
  let patch = 0
  while (used.has('local/compare@1.0.' + patch)) patch++
  const exports = Object.fromEntries(Object.keys(provides).map((k) => [k, 'source.' + k]))
  return {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'local/compare',
    title: 'Review signed editions',
    version: '1.0.' + patch,
    ...(inputs && { inputs }),
    nodes: { source: { use: before.entry.ref, ...(forwarded.size && { inputs: settings }) } },
    ...(Object.keys(provides).length && { provides, exports }),
  }
}

export async function compare(before, after) {
  const root = await mkdtemp(join(tmpdir(), 'orgkit-compare-'))
  try {
    const left = await inspect(root, 'before', before)
    const right = await inspect(root, 'after', after)
    const draft = join(root, 'draft.json')
    const updates = join(root, 'updates.json')
    const save = (path, data) => writeFile(path, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
    await save(draft, envelope(left, right))
    await save(updates, { source: right.entry.ref })
    const update = cli(
      'review-update',
      draft,
      updates,
      '--pin',
      '--before-policy',
      left.policy,
      '--policy',
      right.policy,
    )
    ensure(
      update.scope === 'update' &&
        update.executed === false &&
        update.published === false &&
        pin(update.pinned?.sha256) &&
        pin(update.review),
      invalid,
    )
    for (const entry of [left, right])
      ensure(sha(await file(entry.trust)) === entry.summary.trustSha256, invalid)
    // The local parent deliberately retains the original interface. Include
    // additions and other public changes it would otherwise hide. Never
    // reflect configuration values, including defaults, into a report.
    const interfaceChanges = ['inputs', 'provides', 'exports'].filter(
      (field) => !isDeepStrictEqual(left.manifest[field], right.manifest[field]),
    )
    const report = {
      interfaceChanges,
      before: left.summary,
      after: right.summary,
      update,
      executed: false,
      providerGrantsAdded: 0,
    }
    return { ...report, comparison: digest(report) }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2)
  if (args.length !== 6 || args.some((v) => !v || v.startsWith('-')) || !pin(args[1]) || !pin(args[4])) {
    console.log(usage)
    process.exitCode = args.length === 1 && args[0] === '--help' ? 0 : 1
  } else {
    const input = (i) => ({ transfer: args[i], sha256: args[i + 1], trust: args[i + 2] })
    try {
      console.log(JSON.stringify(await compare(input(0), input(3)), null, 2))
    } catch {
      console.error(
        'Comparison failed. Check both file digests, current trust and revocations, matching blueprint names, increasing versions, inputs and public ports.',
      )
      process.exitCode = 1
    }
  }
}
