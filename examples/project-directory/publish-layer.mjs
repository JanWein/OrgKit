// SPDX-License-Identifier: MIT
// Build one cumulative public handoff. Consume public proofs from the
// preceding issuer and sign only this publisher's newly reviewed definitions.
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same, parseArgs } from 'node:util'
import { digest, ensure, MAX_BYTES, pretty, regularBytes, sha } from '../../core/io.js'
import { checkReview } from '../../core/pins.js'
import { fingerprint, signatureData } from '../../core/registry.js'
import { materialize } from '../../core/transfer.js'
import { receiveLayer } from './activate.mjs'
import { editionDraft, editionLeaves } from './editions.mjs'

const publishers = ['forge', 'departments', 'organisations']
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const refOf = (manifest) => manifest.name + '@' + manifest.version

function outside(parent, child) {
  const part = relative(parent, child)
  return isAbsolute(part) || part === '..' || part.startsWith('..' + sep)
}

async function locations(target, approved) {
  ensure(typeof target === 'string' && target.trim(), 'Choose a new publication directory')
  const dir = resolve(target)
  const found = await lstat(dir).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  ensure(!found, 'Choose a new publication directory')
  const output = resolve(await realpath(dirname(dir)), basename(dir))
  const inputs = []
  for (const { policy, sha256 } of approved) {
    ensure(typeof policy === 'string' && hash(sha256), 'Supply each approved policy and SHA-256')
    const root = await realpath(dirname(resolve(policy)))
    ensure(outside(root, output), 'Keep public outputs separate from inputs')
    const bytes = await regularBytes(policy, MAX_BYTES, 'Expected one approved policy file')
    ensure(sha(bytes) === sha256, 'Approved policy changed')
    inputs.push(root)
  }
  return { output, inputs }
}

async function signingIdentity(key, inputs, signer) {
  const path = await realpath(key)
  for (const root of [...inputs, await realpath(resolve(import.meta.dirname, '../..'))])
    ensure(outside(root, path), 'Keep signing keys outside the runtime and all publications')
  const bytes = await regularBytes(key, 4096, 'Expected a separate signing key')
  const privateKey = createPrivateKey(bytes)
  const publicKey = createPublicKey(privateKey)
  ensure(
    privateKey.asymmetricKeyType === 'ed25519' && fingerprint(publicKey) === signer,
    'Signing key differs from the reviewed publisher',
  )
  return { privateKey, publicKey }
}

// The next incoming handoff can extend, but cannot rewrite, public history
// already signed into this issuer's earlier blueprints.
function combine(publisher, signer, child, prior) {
  const sources = structuredClone(child?.policy.sources ?? {})
  const catalog = {
    packages: new Map(child?.packages),
    proofs: new Map(child?.proofs),
    publishers: new Map(child?.publishers),
    policy: { sources, providers: {} },
  }
  if (prior) {
    const old = prior.policy.sources
    ensure(old[publisher].fingerprint === signer, 'Publisher differs from the previous edition')
    for (const [name, source] of Object.entries(sources)) {
      const former = old[name]
      ensure(
        source.fingerprint === former.fingerprint &&
          source.expires === former.expires &&
          same(source.revoked, former.revoked),
        'Upstream publisher or trust rules changed',
      )
    }
    for (const [ref, record] of prior.packages) {
      if (ref.startsWith(publisher + '/')) {
        catalog.packages.set(ref, record)
        catalog.proofs.set(ref, prior.proofs.get(ref))
      } else {
        const next = catalog.packages.get(ref)
        ensure(
          next?.sha256 === record.sha256 && next.signer === record.signer,
          'An earlier upstream release changed',
        )
      }
    }
  }
  ensure(!Object.values(sources).some((s) => s.fingerprint === signer), 'Use distinct publisher keys')
  sources[publisher] = structuredClone(
    prior?.policy.sources[publisher] ?? {
      location: 'registry-' + publisher,
      publicKey: 'key-' + publisher + '.pub',
      fingerprint: signer,
      snapshot: {},
    },
  )
  return catalog
}

async function prepare(catalog, publisher, signer, stage) {
  const releases = []
  const source = catalog.policy.sources[publisher]
  function add(manifest) {
    const ref = refOf(manifest)
    const sha256 = sha(pretty(manifest))
    ensure(
      ref.startsWith(publisher + '/') && !catalog.packages.has(ref) && !source.revoked?.includes(sha256),
      'Unexpected or revoked release ' + ref,
    )
    source.snapshot[ref] = sha256
    // Projection for the next draft's dependency pins. Only real signatures
    // enter the transfer. No secret is needed to inspect this plan.
    catalog.packages.set(ref, { manifest, sha256, signer })
    releases.push({ ref, sha256, manifest })
  }
  if (publisher === 'forge' && !stage) for (const manifest of await editionLeaves()) add(manifest)
  for (const layer of publisher === 'forge' ? ['desk', 'project'] : [publisher]) {
    const { manifest, review } = await editionDraft(catalog, stage, layer)
    checkReview(manifest, review)
    add(manifest)
  }
  return releases
}

export async function publishLayer({
  publisher,
  stage,
  target,
  signer,
  upstream,
  previous,
  review,
  key,
}) {
  const index = publishers.indexOf(publisher)
  ensure(
    index >= 0 && [0, 1, 2].includes(stage) && hash(signer),
    'Choose one publisher, edition and approved signer',
  )
  ensure(
    index ? upstream?.policy : upstream === undefined,
    'Only the first issuer starts without upstream releases',
  )
  ensure(
    stage ? previous?.policy : previous === undefined,
    'Require the preceding publication for each update',
  )
  const signing = review !== undefined || key !== undefined
  ensure(
    !signing || (hash(review) && typeof key === 'string' && key.trim()),
    'Supply both the review digest and private key to sign',
  )
  const { output, inputs } = await locations(target, [upstream, previous].filter(Boolean))
  const child = upstream && (await receiveLayer(upstream, stage, publishers[index - 1]))
  const prior = previous && (await receiveLayer(previous, stage - 1, publisher))
  const catalog = combine(publisher, signer, child, prior)
  const releases = await prepare(catalog, publisher, signer, stage)
  const signers = Object.fromEntries(
    Object.entries(catalog.policy.sources).map(([name, s]) => [name, s.fingerprint]),
  )
  const expected = digest([
    'orgkit/layer-review/v1',
    publisher,
    stage,
    output,
    signers,
    upstream?.sha256,
    previous?.sha256,
    releases.map(({ ref, sha256 }) => [ref, sha256]),
  ])
  const plan = { publisher, stage, signer, signers, releases, review: expected }
  if (!signing) return { ...plan, published: false }
  ensure(review === expected, 'Publication changed. Review again.')
  const { privateKey, publicKey } = await signingIdentity(key, inputs, signer)
  catalog.publishers.set(publisher, publicKey)
  for (const { ref, sha256, manifest } of releases) {
    const { name, version } = manifest
    const entry = { name, version, sha256 }
    const bytes = Buffer.from(pretty(manifest))
    ensure(sha(bytes) === sha256, 'Manifest changed after review')
    entry.signature = sign(null, signatureData(entry), privateKey).toString('base64')
    catalog.proofs.set(ref, { entry, bytes: bytes.toString('base64') })
  }
  const policy = await materialize(catalog, output)
  const sha256 = sha(await regularBytes(policy, MAX_BYTES, 'Published policy changed'))
  await receiveLayer({ policy, sha256 }, stage, publisher)
  return { ...plan, published: true, policy, sha256 }
}

async function main(args) {
  const flags = ['upstream', 'upstream-sha256', 'previous', 'previous-sha256', 'review', 'key']
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: Object.fromEntries(flags.map((name) => [name, { type: 'string' }])),
  })
  const [publisher, stage, target, signer] = positionals
  ensure(
    positionals.length === 4 &&
      /^[012]$/.test(stage) &&
      tokens.filter((t) => t.kind === 'option').length === Object.keys(values).length,
    'Usage: node examples/project-directory/publish-layer.mjs PUBLISHER STAGE NEW_DIR SIGNER_SHA256 [--upstream POLICY --upstream-sha256 HASH] [--previous POLICY --previous-sha256 HASH] [--review HASH --key KEY_FILE]',
  )
  function approved(name) {
    const policy = values[name],
      sha256 = values[name + '-sha256']
    if (policy === undefined && sha256 === undefined) return
    ensure(policy && hash(sha256), 'Supply ' + name + ' policy and approved digest together')
    return { policy, sha256 }
  }
  return publishLayer({
    publisher,
    stage: Number(stage),
    target,
    signer,
    upstream: approved('upstream'),
    previous: approved('previous'),
    review: values.review,
    key: values.key,
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2))
  } catch (e) {
    console.error(
      e.code
        ? 'Check publisher arguments, file access and signing material (' + e.code + ')'
        : e.message,
    )
    process.exitCode = 1
  }
}
