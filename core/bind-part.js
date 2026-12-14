// SPDX-License-Identifier: MIT
import { dirname, resolve } from 'node:path'
import { designBoundPart } from './closure.js'
import { checkedDocument, digest, ensure } from './io.js'
import { transferCatalog } from './registry.js'
import { inspectArchive, materialize, transferSchema } from './transfer.js'

// Only the consumer chooses additional packages. Never follow references
// from an unverified archive into the author's registry connections.
export async function bindPart(policyFile, file, parentFile, destination, sha256, include = [], review) {
  ensure(Array.isArray(include) && include.length <= 511, 'Expected at most 511 additional releases')
  const chosen = include.map((ref) => transferSchema.shape.root.parse(ref)).sort()
  ensure(new Set(chosen).size === chosen.length, 'Duplicate additional release')
  const { catalog: received, summary: receipt } = await inspectArchive(
    policyFile,
    file,
    destination,
    sha256,
    true,
  )
  const { policy } = received
  const base = dirname(resolve(policyFile))
  const records = new Map(received.proofs)
  ensure(records.size + chosen.length <= 512, 'Combined catalog exceeds 512 releases')
  ensure(
    chosen.every((ref) => !records.has(ref)),
    'Already included in transferred part',
  )
  const parent = await checkedDocument(parentFile, 'Receiving blueprint')
  if (chosen.length) {
    const additional = await transferCatalog(base, policy, chosen)
    for (const ref of chosen) {
      ensure(additional.packages.get(ref).manifest.kind !== 'Adapter', 'Cannot add adapters to a part')
      records.set(ref, additional.proofs.get(ref))
    }
  }
  // Reverify the union including signature, revocation and aggregate size.
  const catalog = await transferCatalog(base, policy, records.keys(), records)
  const design = designBoundPart(catalog, parent, receipt.root, receipt.parentPorts)
  const releases = [...records.keys()].sort().map((ref) => {
    ensure(design.refs.has(ref), 'Release not used by the receiving blueprint: ' + ref)
    const { manifest, sha256, signer } = catalog.packages.get(ref)
    return { ref, kind: manifest.kind, sha256, signer }
  })
  const summary = {
    operation: 'bind-part',
    part: receipt.root,
    sha256,
    parentPorts: receipt.parentPorts,
    policyDigest: receipt.policyDigest,
    include: chosen,
    releases,
    parent: design.manifest.name + '@' + design.manifest.version,
    draftSha256: design.review,
    inspect: design.inspect,
    bindings: design.bindings,
    parameters: design.parameters,
    resources: design.resources,
    workflows: design.workflows,
    approvals: design.workflows.filter((w) => w.approval).length,
    destination: receipt.destination,
    providerGrantsAdded: 0,
    executed: false,
  }
  const proposal = { ...summary, review: digest(summary) }
  if (review === undefined) return proposal
  ensure(review === proposal.review, 'Part binding review changed')
  const output = await materialize(catalog, proposal.destination, undefined, design.manifest)
  return { ...proposal, output, draft: resolve(proposal.destination, 'draft.json') }
}
