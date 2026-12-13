// SPDX-License-Identifier: MIT
// Share the signed release, never the active deployment, adapters or connection settings.
import assert from 'node:assert/strict'
import { createHash, createPublicKey } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { tmpdir } from 'node:os'
import { client } from './runtime.mjs'
import { blueprints } from './install.mjs'

const root = 'werkstatt/betrieb@1.0.0'
const keys = { forge: 'forge.pub', werkstatt: 'werkstatt.pub' }
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const json = (object) => JSON.stringify(object, null, 2) + '\n'

// Digest of the eight sorted [ref, sha256] pairs for the signed forge contracts,
// components and review desk in the bundled project-transfer sample.
const forgeSigner = '13cdd40a6160f5703651173c46f41927566492d3429d860e9d15c2daaceae62b'
const forgeDigest = '1a1d6377f0377eeb5d5435c46186379597d268fdf890cc136a554bfcb2068623'
const componentDigest = 'cef514f5bc0cf7e3a554db6c0363b2747be9c5f7310105bb2ff53437de4bef27'

async function publishers(base, policy) {
  const { sources, providers, ...other } = await read(policy)
  assert.deepEqual(Object.keys(other), [])
  assert.deepEqual(Object.keys(providers), [])
  assert.deepEqual(Object.keys(sources).sort(), Object.keys(keys))
  const fingerprints = {},
    files = {}
  for (const [ns, name] of Object.entries(keys)) {
    const source = sources[ns]
    assert.equal(source.location, 'registry-' + ns)
    assert(
      source.publicKey === 'key-' + ns + '.pub' ||
        (ns === 'werkstatt' && source.publicKey === 'werkstatt.pub'),
    )
    // The runtime validates and enforces local revocations when packing. They
    // belong to this operator and must stay out of the recipient's trust file.
    const fields = ['fingerprint', 'location', 'publicKey', 'snapshot']
    if (Object.hasOwn(source, 'revoked')) fields.push('revoked')
    assert.deepEqual(Object.keys(source).sort(), fields.sort())
    // Re-encode public keys only, never copy editable files into a recipient's package.
    const key = createPublicKey(await readFile(join(base, source.publicKey)))
    assert.equal(key.asymmetricKeyType, 'ed25519')
    fingerprints[ns] = hash(key.export({ type: 'spki', format: 'der' }))
    assert.equal(fingerprints[ns], source.fingerprint)
    files[name] = key.export({ type: 'spki', format: 'pem' })
  }
  assert.equal(fingerprints.forge, forgeSigner)
  return { fingerprints, files }
}

// The only varying public data is the list of team IDs and project codes.
// Reject additions (including custom metadata, workflow inputs and extra release records).
async function inspect(base, releases, fingerprints, manifests) {
  assert.equal(releases.length, 12)
  const forge = [],
    drafts = new Map(),
    sources = {}
  for (const [ns, publicKey] of Object.entries(keys))
    sources[ns] = {
      publicKey,
      fingerprint: fingerprints[ns],
      location: 'unavailable/' + ns,
      snapshot: {},
    }
  for (const { ref, kind, signer, sha256 } of releases) {
    const [name, version] = ref.split('@')
    const ns = name.split('/')[0]
    assert(Object.hasOwn(keys, ns) && version === '1.0.0')
    assert.equal(signer, fingerprints[ns])
    sources[ns].snapshot[ref] = sha256
    if (ns === 'forge') forge.push([ref, sha256])
    else if (name === 'werkstatt/bericht') {
      assert.equal(kind, 'Component')
      assert.equal(sha256, componentDigest)
    } else {
      assert.equal(kind, 'Blueprint')
      const bytes = manifests
        ? manifests.get(sha256)
        : await readFile(join(base, 'registry-werkstatt', sha256 + '.json'))
      assert.equal(hash(bytes), sha256)
      const manifest = JSON.parse(bytes)
      // The signed transfer preserves the raw bytes, including any repeated JSON keys.
      assert(bytes.equals(Buffer.from(json(manifest))), 'Unexpected release encoding')
      const { metadata, ...draft } = manifest
      assert.deepEqual(Object.keys(metadata), ['orgkit.dependencies'])
      drafts.set(name, draft)
    }
  }
  assert.equal(hash(JSON.stringify(forge)), forgeDigest)
  const teams = Object.entries(drafts.get('werkstatt/portfolio').nodes).map(([id, node]) => {
    const project = node.inputs?.kennung
    assert(typeof project === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(project))
    return { id, project }
  })
  for (const expected of blueprints(teams))
    assert(
      isDeepStrictEqual(drafts.get(expected.name), expected),
      'Unexpected portfolio contents or rules',
    )
  return { teams, trust: { sources, providers: {} } }
}

export async function share({ dir, run, destination, review }) {
  const base = resolve(dir, 'installation')
  const policy = join(base, 'pakete.json')
  const requested = resolve(destination)
  const folder = join(await realpath(dirname(requested)), basename(requested))
  const relation = relative(await realpath(dir), folder)
  assert(
    isAbsolute(relation) || relation === '..' || relation.startsWith('..' + sep),
    'Choose a new directory outside the installation',
  )
  await assert.rejects(lstat(folder), { code: 'ENOENT' }, 'Choose a new destination directory')
  const { fingerprints, files } = await publishers(base, policy)
  const archive = join(folder, 'blueprint.json')
  const args = ['pack-blueprint', root, archive, '--policy', policy]
  const preview = run(...args)
  assert.equal(preview.root, root)
  assert.deepEqual(preview.adapters, [])
  const { teams, trust } = await inspect(base, preview.releases, fingerprints)
  const result = {
    root,
    sha256: preview.sha256,
    review: preview.review,
    releases: preview.releases.length,
    adapters: 0,
    teams,
    fingerprints,
    exported: false,
  }
  if (review === undefined) return result
  assert(review === preview.review, 'Portfolio or destination changed. Review the export again.')
  await mkdir(folder, { mode: 0o700 })
  const packed = run(...args, '--review', review)
  assert.equal(packed.sha256, preview.sha256)
  assert.equal(hash(await readFile(archive)), preview.sha256)
  files['keys.json'] = json(keys)
  files['trust.json'] = json(trust)
  // Write the expected archive digest last.
  files['SHA256.txt'] = preview.sha256 + '\n'
  for (const [name, data] of Object.entries(files))
    await writeFile(join(folder, name), data, { flag: 'wx', mode: 0o600 })
  return { ...result, exported: true }
}

// Import only the canonical transfer and its two public keys. The recipient
// constructs a local trust policy from independent pins. No sender policy,
// file name, registry URL, adapter or login is accepted.
async function incomingFile(from, name, limit) {
  const file = join(from, name)
  const info = await lstat(file)
  assert(info.isFile() && info.size <= limit, 'Expected a regular ' + name + ' within size limits')
  const bytes = await readFile(file)
  assert(bytes.length <= limit, 'File too large')
  return bytes
}

export async function receive({ dir, teams, from, publisher, sha256, commit }) {
  assert(
    /^[a-f0-9]{64}$/.test(publisher) && /^[a-f0-9]{64}$/.test(sha256),
    'Supply independent publisher and transfer SHA-256 digests',
  )
  const archive = await incomingFile(from, 'blueprint.json', 32 * 1024 * 1024)
  assert(hash(archive) === sha256, 'Unexpected blueprint digest')
  const fingerprints = { forge: forgeSigner, werkstatt: publisher }
  assert(publisher !== forgeSigner, 'The two publishers must have separate signing keys')
  const temp = await mkdtemp(join(tmpdir(), 'orgkit-receive-'))
  const save = (file, data) => writeFile(file, data, { flag: 'wx', mode: 0o600 })
  try {
    const sources = {}
    for (const [ns, publicKey] of Object.entries(keys)) {
      const bytes = await incomingFile(from, publicKey, 1024)
      assert(bytes.toString('utf8').startsWith('-----BEGIN PUBLIC KEY-----'), 'Expected SPKI public key')
      const key = createPublicKey(bytes)
      assert.equal(key.asymmetricKeyType, 'ed25519')
      assert(
        hash(key.export({ type: 'spki', format: 'der' })) === fingerprints[ns],
        'Unexpected publisher key',
      )
      await save(join(temp, publicKey), key.export({ type: 'spki', format: 'pem' }))
      sources[ns] = { location: 'offline/' + ns, publicKey, fingerprint: fingerprints[ns] }
    }
    await save(join(temp, 'trust.json'), json({ sources, providers: {} }))
    await save(join(temp, 'blueprint.json'), archive)
    const run = client(temp)
    const base = join(dir, 'installation')
    const args = [
      'unpack-blueprint',
      'blueprint.json',
      base,
      '--policy',
      'trust.json',
      '--sha256',
      sha256,
    ]
    const preview = run(...args)
    assert.equal(preview.root, root)
    assert.deepEqual(preview.adapters, [])
    assert.equal(preview.providerGrantsAdded, 0)
    const manifests = new Map(
      JSON.parse(archive).records.map((record) => [
        record.entry.sha256,
        Buffer.from(record.bytes, 'base64'),
      ]),
    )
    const expected = await inspect(base, preview.releases, fingerprints, manifests)
    const ids = new Map(teams.map(({ id, project }) => [id, project]))
    assert(
      expected.teams.length === teams.length &&
        expected.teams.every(({ id, project }) => ids.get(id) === project),
      'Connection IDs and project codes must match the signed portfolio',
    )
    if (!commit) return
    await mkdir(dir, { mode: 0o700 })
    const { output } = run(...args, '--review', preview.review)
    const grants = await read(output)
    assert.deepEqual(grants.providers, {})
    const policy = join(base, 'pakete.json')
    await save(policy, json(grants))
    // Preserve the actual signed portfolio as a dependency of the receiver's
    // own root, including the original versions, digests and approval rules.
    const { manifest } = run(
      'starter',
      'blueprint',
      'recipient/company',
      'outer',
      '--policy',
      policy,
      '--from',
      root,
    )
    const outer = join(base, 'betrieb.json')
    const plan = run('design', manifest, '--policy', policy, '--save', outer)
    assert.equal(plan.manifest.nodes.source.use, root)
    assert.equal(plan.resources.length, 4 * teams.length)
    assert.equal(plan.workflows.length, 2 * teams.length)
    assert(plan.workflows.every((rule) => rule.approval === true))
    return outer
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}
