// SPDX-License-Identifier: MIT
import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { cli } from './checks.mjs'
import { ensure, file, read, sha } from './json.mjs'

const ref = ({ name, version }) => name + '@' + version
const version = Array(3).fill('(0|[1-9][0-9]{0,8})').join('\\.')
const exact = new RegExp('^[a-z][a-z0-9-]{0,47}/[a-z][a-z0-9-]{0,47}@' + version + '$')
const hash = /^[a-f0-9]{64}$/
const tracker = 'forge/tickets@1.0.0'
const head = 'forge/revision@1.0.0'
const queue = 'forge/queue@1.0.0'
const channel = 'forge/channel@1.0.0'
const history = 'records/channel-history@1.0.0'
const projectInputs = {
  type: 'object',
  properties: { project: { type: 'string', minLength: 1, maxLength: 48 } },
  required: ['project'],
  additionalProperties: false,
}
const forwarded = { project: { $input: 'project' } }

// The public CLI signs the indented manifest including its final newline.
export const teamBytes = (manifest) => Buffer.from(JSON.stringify(manifest, null, 2) + '\n')

export async function designTeam(prepared, team, policy) {
  const { component, review } = prepared
  ensure(typeof team === 'string' && exact.test(team), 'Expected an exact team release')
  const portable = Object.hasOwn(review.provides, 'history')
  ensure(
    component.kind === 'Component' &&
      component.provider === component.name &&
      review.component === ref(component) &&
      exact.test(review.component) &&
      review.requires.queue?.ref === queue &&
      review.provides.channel?.ref === channel &&
      Object.keys(review.requires).length === 1 &&
      Object.keys(review.provides).length === (portable ? 2 : 1),
    'Expected a channel component with its own provider and the reviewed queue and channel ports',
  )
  const draft = await read(new URL('./desk.json', import.meta.url))
  const [name, number] = team.split('@')
  draft.name = name
  draft.version = number
  draft.nodes.tracker.use = tracker
  draft.nodes.team.use = review.component
  if (portable) {
    ensure(
      review.provides.history?.ref === history && isDeepStrictEqual(component.inputs, projectInputs),
      'Expected the reviewed channel history contract and a required project input',
    )
    // The operator chooses a one-time transfer at deployment. A shared
    // blueprint only names the interface and forwards its project boundary.
    draft.inputs = component.inputs
    draft.nodes.team.inputs = forwarded
  }
  const dir = await mkdtemp(join(tmpdir(), 'orgkit-team-'))
  const input = join(dir, 'draft.json')
  const output = join(dir, 'team.json')
  try {
    await writeFile(input, teamBytes(draft), { flag: 'wx', mode: 0o600 })
    const plan = cli('design', input, '--part', '--policy', resolve(policy), '--save', output)
    const { manifest, resources } = plan
    const bytes = await file(output)
    ensure(
      plan.scope === 'design' &&
        plan.published === false &&
        plan.workflows.length === 0 &&
        (!portable || isDeepStrictEqual(plan.parameters, ['project'])) &&
        plan.parentPorts.head.ref === head &&
        resources.length === 2 &&
        resources.some((r) => r.id === 'team' && r.provider === component.provider) &&
        ref(manifest) === team &&
        teamBytes(manifest).equals(bytes) &&
        plan.review === sha(bytes),
      'Unexpected team design',
    )
    const pins = manifest.metadata['orgkit.dependencies'].selections
    ensure(
      pins[review.component]?.sha256 === review.componentDigest &&
        [review.requires.queue, ...Object.values(review.provides)].every(
          (p) => pins[p.ref]?.signer === p.signer && pins[p.ref]?.sha256 === p.sha256,
        ),
      'Team design differs from the reviewed channel or contracts',
    )
    return { manifest, review: plan.review, resources }
  } finally {
    await rm(output, { force: true })
    await rm(input, { force: true })
    await rmdir(dir)
  }
}

// Compare two independently authenticated views. The transfer policy can trust
// the team and its parents without granting them a place in the adapter catalog.
// The CLI has already verified the full closure and rejected extra records.
export function checkTeamTransfer(design, publication, transfer, catalog) {
  const { manifest, review } = design
  const team = ref(manifest)
  const component = publication.component
  const releases = new Map(transfer.releases.map((r) => [r.ref, r]))
  const signed = releases.get(team)
  ensure(
    transfer.operation === 'unpack' &&
      transfer.providerGrantsAdded === 0 &&
      transfer.adapters.length === 0 &&
      releases.size === transfer.releases.length &&
      transfer.releases.every((r) => r.kind !== 'Adapter') &&
      releases.get(transfer.root)?.kind === 'Blueprint',
    'Expected a verified blueprint transfer without adapters or grants',
  )
  ensure(
    signed?.kind === 'Blueprint' &&
      hash.test(signed.signer) &&
      signed.sha256 === review &&
      review === sha(teamBytes(manifest)) &&
      manifest.nodes.team.use === component &&
      manifest.nodes.tracker.use === tracker,
    'Transfer does not contain the exact reviewed team',
  )
  const pins = manifest.metadata['orgkit.dependencies'].selections
  const portable = Object.hasOwn(pins, history)
  if (portable) {
    ensure(
      isDeepStrictEqual(manifest.inputs, projectInputs) &&
        isDeepStrictEqual(manifest.nodes.team.inputs, forwarded) &&
        !Object.hasOwn(manifest.nodes.team, 'transfer') &&
        !Object.hasOwn(manifest.provides, 'history'),
      'Expected the reviewed team to forward its project to the channel',
    )
  }
  const expected = new Map([
    [head, 'Capability'],
    [queue, 'Capability'],
    [channel, 'Capability'],
    [tracker, 'Component'],
    [component, 'Component'],
  ])
  if (portable) expected.set(history, 'Capability')
  ensure(
    expected.size === (portable ? 6 : 5) && !expected.has(team),
    'Expected distinct team dependencies',
  )
  const local = new Map(catalog.map((entry) => [ref(entry.manifest), entry]))
  ensure(local.size === catalog.length, 'Duplicate catalog release')
  ensure(
    local.get(component)?.manifest.provides?.history === (portable ? history : undefined),
    'Team history contract differs from the operator catalog',
  )
  for (const [id, kind] of expected) {
    const item = releases.get(id)
    const source = local.get(id)
    ensure(
      item?.kind === kind &&
        source?.manifest.kind === kind &&
        hash.test(item.signer) &&
        hash.test(item.sha256) &&
        item.signer === source.signer &&
        item.sha256 === source.sha256,
      'Team dependency differs from the operator catalog',
    )
    // The parent supplies the Git revision. Its contract travels with the
    // part but is deliberately absent from the team's own dependency pins.
    if (id !== head) {
      const pin = { version: source.manifest.version, sha256: item.sha256, signer: item.signer }
      ensure(isDeepStrictEqual(pins[id], pin), 'Team dependency differs from the pinned design')
    }
  }
  const linked = releases.get(component)
  ensure(
    linked.sha256 === publication.componentDigest && linked.signer === publication.componentSigner,
    'Transfer differs from the verified channel publication',
  )
  if (transfer.part) {
    const { signer, sha256 } = releases.get(head)
    ensure(
      transfer.root === team &&
        releases.size === expected.size + 1 &&
        isDeepStrictEqual(transfer.parentPorts, { head: { request: head, ref: head, signer, sha256 } }),
      'Expected the reviewed team part with its Git revision port',
    )
  } else ensure(transfer.root !== team, 'Expected a parent blueprint containing the reviewed team')
  return {
    team,
    teamSigner: signed.signer,
    teamDigest: signed.sha256,
    root: transfer.root,
    definitions: releases.size,
  }
}
