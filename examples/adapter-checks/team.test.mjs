// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { read, sha } from './json.mjs'
import { checkTeamTransfer, designTeam, teamBytes } from './team.mjs'

const head = 'forge/revision@1.0.0'
const tracker = 'forge/tickets@1.0.0'
const queue = 'forge/queue@1.0.0'
const channel = 'forge/channel@1.0.0'
const component = 'outside/updates@2.1.0'
const team = 'operations/reviews@1.2.3'
const draft = await read(new URL('./desk.json', import.meta.url))

function fixture(nested = false) {
  const dependencies = [head, tracker, queue, channel, component]
  const catalog = dependencies.map((ref) => {
    const [name, version] = ref.split('@')
    return {
      manifest: { name, version, kind: [tracker, component].includes(ref) ? 'Component' : 'Capability' },
      signer: sha(name.split('/')[0]),
      sha256: sha(ref),
    }
  })
  const pins = {}
  const releases = catalog.map(({ manifest, sha256, signer }, i) => {
    const ref = dependencies[i]
    if (ref !== head) pins[ref] = { version: manifest.version, signer, sha256 }
    return { ref, kind: manifest.kind, signer, sha256 }
  })
  const manifest = structuredClone(draft)
  manifest.name = 'operations/reviews'
  manifest.version = '1.2.3'
  manifest.nodes.tracker.use = tracker
  manifest.nodes.team.use = component
  manifest.metadata = {
    'orgkit.dependencies': { apiVersion: 'orgkit/dependencies-v1', selections: pins },
  }
  const design = { manifest, review: sha(JSON.stringify(manifest, null, 2) + '\n') }
  const publication = { component, componentDigest: sha(component), componentSigner: sha('outside') }
  releases.push({ ref: team, kind: 'Blueprint', signer: sha('operations'), sha256: design.review })
  const transfer = { operation: 'unpack', root: team, adapters: [], providerGrantsAdded: 0, releases }
  if (nested) {
    transfer.root = 'office/project@3.0.0'
    releases.push(
      { ref: 'forge/git@1.0.0', kind: 'Component', signer: sha('forge'), sha256: sha('git') },
      { ref: transfer.root, kind: 'Blueprint', signer: sha('office'), sha256: sha('root') },
    )
  } else {
    transfer.part = true
    transfer.parentPorts = {
      head: { request: head, ref: head, signer: sha('forge'), sha256: sha(head) },
    }
  }
  const release = (id) => transfer.releases.find((r) => r.ref === id)
  const compare = () => checkTeamTransfer(design, publication, transfer, catalog)
  return { design, publication, transfer, catalog, release, compare }
}

test('a team design uses an exact release and a channel with its own provider', async () => {
  const prepared = {
    component: { name: 'outside/updates', version: '2.1.0', provider: 'other', kind: 'Component' },
    review: { component, requires: { queue: { ref: queue } }, provides: { channel: { ref: channel } } },
  }
  for (const id of ['incomplete', team + '@1.0.0', 'a/b@^1.0.0', 'a/b@01.2.3', 'a/b@1.0.0\n'])
    await assert.rejects(designTeam(prepared, id, 'unused'), /exact team release/)
  await assert.rejects(designTeam(prepared, team, 'unused'), /own provider/)
  prepared.component.provider = prepared.component.name
  prepared.review.requires.queue.ref = 'alternative/queue@1.0.0'
  await assert.rejects(designTeam(prepared, team, 'unused'), /queue and channel/)
})

test('the same reviewed team travels alone and inside a separately signed parent', () => {
  for (const nested of [false, true]) {
    const { compare, design, transfer } = fixture(nested)
    assert.ok(Buffer.isBuffer(teamBytes(design.manifest)))
    assert.equal(sha(teamBytes(design.manifest)), design.review)
    assert.deepEqual(compare(), {
      team,
      teamSigner: sha('operations'),
      teamDigest: design.review,
      root: transfer.root,
      definitions: nested ? 8 : 6,
    })
  }
})

test('a re-signed contract, a changed dependency or mismatched publication cannot inherit trust', () => {
  for (const nested of [false, true]) {
    for (const id of [head, tracker, queue, channel, component]) {
      for (const field of ['sha256', 'signer']) {
        const { release, compare } = fixture(nested)
        release(id)[field] = sha('changed')
        assert.throws(compare, /operator catalog/)
      }
    }
    for (const field of ['componentSigner', 'componentDigest']) {
      const { publication, compare } = fixture(nested)
      publication[field] = sha('other')
      assert.throws(compare, /channel publication/)
    }
    const { catalog, release, compare } = fixture(nested)
    catalog[1].signer = release(tracker).signer = sha('changed together')
    assert.throws(compare, /pinned design/)
  }
})

test('rejects altered designs, missing, unrelated or ambiguous releases, extra grants and adapters', () => {
  for (const mutate of [
    ({ design }) => (design.manifest.title = 'another desk'),
    ({ release }) => (release(team).sha256 = sha('other team')),
    ({ release }) => (release(component).ref = 'other/channel@1.0.0'),
    ({ transfer }) => transfer.releases.shift(),
    ({ release, transfer }) => transfer.releases.push(release(tracker)),
    ({ transfer }) => transfer.adapters.push('outside/driver@1.0.0'),
    ({ release }) => (release(tracker).kind = 'Adapter'),
    ({ transfer }) => (transfer.providerGrantsAdded = 1),
    ({ transfer }) => (transfer.root = 'absent/parent@1.0.0'),
    ({ catalog }) => catalog.push(catalog[0]),
  ]) {
    for (const nested of [false, true]) {
      const f = fixture(nested)
      mutate(f)
      assert.throws(f.compare, /transfer|catalog|team/i)
    }
  }
})

test('a team part binds its parent contract and admits exactly six releases', () => {
  const { transfer, compare } = fixture()
  transfer.parentPorts.head.signer = sha('changed parent')
  assert.throws(compare, /revision port/)
  const other = fixture()
  other.transfer.releases.push({ ref: 'other/desk@1.0.0', kind: 'Blueprint' })
  assert.throws(other.compare, /revision port/)
})
