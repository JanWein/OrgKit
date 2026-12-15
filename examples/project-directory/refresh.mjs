// SPDX-License-Identifier: MIT
// Append verified release data to a recipient's read-only service. The Hub
// policy is the single visibility switch. Only the Hub can deploy a candidate.
import { lstat, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual as same, parseArgs } from 'node:util'
import { storageLease } from '../../core/artifacts.js'
import { digest, ensure, MAX_BYTES, pretty, regularBytes, sha, write } from '../../core/io.js'
import { transferCatalog } from '../../core/registry.js'
import { validatePolicy } from '../../core/schema.js'
import { companyDesigns, receive, selection } from './activate.mjs'
import { prepareAppend } from './append.mjs'
import { document, identity, localProof, registration, separateKey } from './recipient.mjs'

const candidates = ['company.json', 'next-company.json', 'final-company.json']
const hash = /^[a-f0-9]{64}$/
const pin = (manifest) => manifest.name + '@' + manifest.version
const sum = (doc) => sha(pretty(doc))

async function installed(base) {
  const [record, bootstrap, root, policy] = await Promise.all(
    ['recipient.json', 'registry/policy.json', 'company.json', 'policy.json'].map((name) =>
      document(resolve(base, name)),
    ),
  )
  validatePolicy(bootstrap)
  validatePolicy(policy)
  ensure(
    same(record, await registration(base, policy, bootstrap, root)),
    'Recipient configuration changed',
  )
  return { record, bootstrap, root, policy }
}

function through(bootstrap, designs) {
  const policy = structuredClone(bootstrap)
  for (const source of Object.values(policy.sources)) source.snapshot = {}
  for (const design of designs) {
    const pins = design.metadata['orgkit.dependencies'].selections
    for (const [id, p] of Object.entries(pins)) {
      const source = policy.sources[id.split('/')[0]]
      ensure(source.fingerprint === p.signer, 'Publisher differs from the original registration')
      ensure(
        !Object.hasOwn(source.snapshot, id) || source.snapshot[id] === p.sha256,
        'An earlier release changed',
      )
      source.snapshot[id] = p.sha256
    }
  }
  return policy
}

function withSnapshots(hub, offline) {
  const next = structuredClone(hub)
  for (const [name, source] of Object.entries(offline.sources))
    next.sources[name].snapshot = source.snapshot
  return validatePolicy(next)
}

async function checkCandidate(file, expected, optional) {
  let current
  try {
    current = await regularBytes(file, MAX_BYTES, 'Expected one unmodified company design')
  } catch (e) {
    if (optional && e.code === 'ENOENT') return false
    throw e
  }
  ensure(current.equals(Buffer.from(pretty(expected))), 'Conflicting private company design')
  return true
}

async function prepare(base, stage, authority) {
  const { record, bootstrap, root, policy } = await installed(base)
  const stages = Array.from({ length: stage + 1 }, (_, i) => i)
  const catalog = await receive(authority, stages, { strict: true })
  for (const [name, source] of Object.entries(catalog.policy.sources)) {
    const initial = bootstrap.sources[name]
    ensure(
      source.fingerprint === initial.fingerprint &&
        source.expires === initial.expires &&
        same(source.revoked, initial.revoked),
      'Publisher or trust rules changed for ' + name,
    )
  }
  const teams = Object.entries(root.nodes.projects.inputs).map(([id, project]) => ({ id, project }))
  // Rebuild every pin from the reviewed templates. The in-memory local record
  // is a projection for review. It is never consumed by a running service.
  const selections = stages.map((i) => selection(catalog, teams, i))
  for (const manifest of selections)
    catalog.packages.set(pin(manifest), { manifest, signer: record.signer, sha256: sum(manifest) })
  const designs = companyDesigns(catalog, teams, selections)
  ensure(same(through(bootstrap, [designs[0]]), bootstrap), 'Initial releases changed')
  for (let i = 0; i < stage; i++) await checkCandidate(resolve(base, candidates[i]), designs[i], false)
  const candidate = designs[stage]
  const file = resolve(base, candidates[stage])
  const present = await checkCandidate(file, candidate, true)
  const before = through(bootstrap, designs.slice(0, stage)),
    after = through(bootstrap, designs)
  const prior = withSnapshots(policy, before),
    next = withSnapshots(policy, after)
  const committed = same(policy, next)
  ensure(committed || same(policy, prior), 'Expected the preceding Hub catalog')
  const proofs = new Map()
  const releases = []
  const local = selections[stage]
  for (const [id, { manifest, signer, sha256 }] of catalog.packages) {
    const previous = before.sources[id.split('/')[0]].snapshot
    if (Object.hasOwn(previous, id)) continue
    proofs.set(id, id === pin(local) ? localProof(local) : catalog.proofs.get(id))
    releases.push({ ref: id, signer, sha256 })
    ensure(manifest.kind === 'Blueprint', 'Only blueprint releases may be added')
  }
  ensure(releases.length === 5, 'Expected five new blueprints')
  const fileName = candidates[stage]
  const output = {
    stage,
    authority: authority.sha256,
    recipient: record.signer,
    releases: releases.sort((a, b) => (a.ref < b.ref ? -1 : 1)),
    candidate: fileName,
    sha256: sum(candidate),
    outputs: Object.keys(candidate.exports),
  }
  const review = digest([record, prior, next, output])
  return {
    output,
    review,
    registry: resolve(base, 'registry'),
    before,
    after,
    proofs,
    local,
    policy,
    next,
    committed,
    candidate,
    file,
    present,
    record,
  }
}

async function refreshAt(base, stage, authority, options) {
  const state = await prepare(base, stage, authority)
  const {
    output,
    review,
    before,
    after,
    registry,
    proofs,
    local,
    policy,
    next,
    committed,
    candidate,
    file,
    present,
    record,
  } = state
  const report = { ...output, review, deployed: false }
  if (!options.review) {
    await prepareAppend(registry, before, after, proofs)
    return { ...report, installed: false, alreadyAvailable: committed }
  }
  ensure(review === options.review, 'Review changed. Preview the exact publication and recipient again')
  const owner = await identity(options.recipientKey, authority.policy, base)
  ensure(owner.signer === record.signer, 'Wrong recipient signing key')
  const worker = await document(resolve(base, 'worker/policy.json'))
  await separateKey(
    options.recipientKey,
    Object.values(worker.providers).flatMap((grant) =>
      Object.values(grant.connections).map((connection) => connection.secretFiles.TOKEN),
    ),
  )
  proofs.set(pin(local), localProof(local, owner))
  const append = await prepareAppend(registry, before, after, proofs)
  await append()
  const refs = Object.values(after.sources).flatMap((s) => Object.keys(s.snapshot))
  await transferCatalog(registry, after, refs)
  if (!present && !(await checkCandidate(file, candidate, true))) await write(file, candidate)
  await checkCandidate(file, candidate, false)
  const current = await installed(base)
  ensure(
    same(record, current.record) && digest(policy) === digest(current.policy),
    'Installation changed before catalog commit',
  )
  if (!committed) await write(resolve(base, 'policy.json'), next)
  return { ...report, installed: true, alreadyAvailable: committed }
}

export async function refresh(dir, stage, authority, options = {}) {
  ensure(
    (stage === 1 || stage === 2) &&
      ((options.review === undefined && options.recipientKey === undefined) ||
        (typeof options.review === 'string' &&
          hash.test(options.review) &&
          typeof options.recipientKey === 'string' &&
          options.recipientKey)),
    'Choose stage 1 or 2. Supply both the approved review and recipient key to commit',
  )
  const base = await realpath(dir)
  if (!options.review) return refreshAt(base, stage, authority, options)
  // OS release after process exit permits resuming a partial append. No Hub
  // storage or project lock is touched, including for a running deployment.
  const path = resolve(base, 'refresh.sqlite')
  const prior = await lstat(path)
  ensure(prior.isFile() && prior.nlink === 1, 'Expected a regular writer lease')
  const lease = await storageLease(path)
  try {
    return await refreshAt(base, stage, authority, options)
  } finally {
    lease.close()
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const {
    positionals: [dir, edition, policy, sha256, ...extra],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: { review: { type: 'string' }, 'recipient-key': { type: 'string' } },
  })
  ensure(
    dir && /^[12]$/.test(edition) && policy && hash.test(sha256) && !extra.length,
    'Usage: node examples/project-directory/refresh.mjs STACK STAGE POLICY SHA256 [--review DIGEST --recipient-key FILE]',
  )
  console.log(
    JSON.stringify(
      await refresh(
        dir,
        Number(edition),
        { policy, sha256 },
        { review: values.review, recipientKey: values['recipient-key'] },
      ),
    ),
  )
}
