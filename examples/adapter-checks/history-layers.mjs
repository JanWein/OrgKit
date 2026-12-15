// SPDX-License-Identifier: MIT
// Controlled trial. Each author receives only the previous signed definitions.
// The operator keeps both editions and the executable bundles in a separate catalog.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { cli } from './checks.mjs'
import { file, read, sha } from './json.mjs'

const ref = ({ name, version }) => name + '@' + version
const git = 'forge/git@1.0.0'
const exclusive = { flag: 'wx', mode: 0o600 }
const save = async (path, data) => {
  await writeFile(path, JSON.stringify(data), exclusive)
  return path
}

async function localSources(policy) {
  const { sources, providers } = await read(policy)
  assert.deepEqual(providers, {})
  for (const source of Object.values(sources)) {
    assert.ok(!source.tokenEnv && !source.location.includes('://'))
    source.location = resolve(dirname(policy), source.location)
    source.publicKey = resolve(dirname(policy), source.publicKey)
  }
  return sources
}

function parent(name, node, child) {
  return {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: name + '/engineering',
    title: 'Engineering',
    version: child.version,
    nodes: { [node]: { use: ref(child) } },
    provides: child.provides,
    exports: Object.fromEntries(['head', 'queue', 'channel'].map((port) => [port, node + '.' + port])),
  }
}

export async function historyLayers({ root, catalog, editions }) {
  assert.ok(isAbsolute(root) && isAbsolute(catalog))
  assert.equal(editions.length, 2)
  const dir = join(root, 'history-layers')
  await mkdir(dir, { mode: 0o700 })
  const all = await localSources(catalog)
  const keys = new Map()
  for (const issuer of ['group', 'workspace', 'division', 'company']) {
    assert.ok(!Object.hasOwn(all, issuer))
    const pair = generateKeyPairSync('ed25519')
    keys.set(issuer, pair.privateKey)
    const publicKey = join(dir, issuer + '.pub')
    await writeFile(publicKey, pair.publicKey.export({ type: 'spki', format: 'pem' }), exclusive)
    const fingerprint = sha(pair.publicKey.export({ type: 'spki', format: 'der' }))
    all[issuer] = { publicKey, fingerprint, location: join(dir, issuer), snapshot: {} }
  }
  const results = []
  for (const [index, edition] of editions.entries()) {
    const version = ['1.0.0', '1.1.0'][index]
    const provider = ['acme', 'partner'][index]
    const component = provider + '/channel@1.1.0'
    const team = await read(edition.file)
    assert.equal(ref(team), 'group/team@' + version)
    assert.equal(team.nodes.team.use, component)
    assert.equal(team.nodes.team.transfer, undefined)
    assert.deepEqual(team.nodes.team.inputs, { project: { $input: 'project' } })
    const project = await read(new URL('./project.json', import.meta.url))
    project.version = version
    project.nodes.desk.use = ref(team)
    project.nodes.desk.inputs = { project: 'engineering' }
    assert.equal(project.nodes.repo.inputs.project, 'engineering')
    const division = parent('division', 'project', project)
    const company = parent('company', 'division', division)
    const selected = [
      ...['revision', 'queue', 'channel', 'tickets'].map((name) => 'forge/' + name + '@1.0.0'),
      'records/channel-history@1.0.0',
      component,
    ]
    let sources = { forge: all.forge, records: all.records, [provider]: all[provider] }
    const counts = []
    const packs = []
    for (const draft of [team, project, division, company]) {
      const id = ref(draft)
      const issuer = draft.name.split('/')[0]
      const path = (name) => join(dir, issuer + '-' + index + '-' + name)
      const policy = (name) => save(path(name), { sources, providers: {} })
      const part = draft === team ? ['--part'] : []
      let prepared = edition.file
      let review = edition.review
      if (draft !== team) {
        if (draft === project) {
          // Extend the imported team subset with exactly the chosen Git reader.
          selected.push(git)
          sources.forge.location = all.forge.location
          sources.forge.snapshot[git] = all.forge.snapshot[git]
        }
        prepared = path('release.json')
        const input = await save(path('draft.json'), draft)
        const plan = cli('design', input, '--policy', await policy('input.json'), '--save', prepared)
        assert.equal(plan.resources.length, 3)
        assert.deepEqual(
          plan.workflows.map((w) => w.approval),
          [true, true],
        )
        review = plan.review
      }
      assert.equal(sha(await file(prepared)), review)
      const secret = path('signer.key')
      await writeFile(secret, keys.get(issuer).export({ type: 'pkcs8', format: 'pem' }), exclusive)
      try {
        const signed = cli(
          'publish',
          prepared,
          all[issuer].location,
          '--key',
          secret,
          '--review',
          review,
        )
        assert.equal(ref(signed), id)
        assert.equal(signed.sha256, review)
      } finally {
        await unlink(secret)
      }
      all[issuer].snapshot[id] = review
      sources[issuer] = { ...all[issuer], snapshot: { [id]: review } }
      selected.push(id)
      const transfer = path('transfer.json')
      const pack = ['pack-blueprint', id, transfer, ...part, '--policy', await policy('author.json')]
      const offer = cli(...pack)
      assert.equal(offer.root, id)
      assert.deepEqual(offer.adapters, [])
      assert.equal(offer.providerGrantsAdded, 0)
      assert.deepEqual(
        offer.releases.map((r) => r.ref),
        [...selected].sort(),
      )
      const trusted = {}
      for (const release of offer.releases) {
        const ns = release.ref.split('/')[0]
        const source = all[ns]
        assert.notEqual(release.kind, 'Adapter')
        assert.equal(release.signer, source.fingerprint)
        assert.equal(release.sha256, source.snapshot[release.ref])
        trusted[ns] ??= { ...source, location: 'offline', snapshot: {} }
        trusted[ns].snapshot[release.ref] = release.sha256
      }
      assert.equal(new Set(offer.releases.map((r) => r.signer)).size, 4 + counts.length)
      assert.equal(cli(...pack, '--review', offer.review).exported, true)
      assert.equal(sha(await file(transfer)), offer.sha256)
      const trust = await save(path('trust.json'), { sources: trusted, providers: {} })
      const unpack = [
        'unpack-blueprint',
        transfer,
        path('received'),
        ...part,
        '--policy',
        trust,
        '--sha256',
        offer.sha256,
      ]
      const preview = cli(...unpack)
      assert.equal(preview.root, id)
      assert.deepEqual(preview.releases, offer.releases)
      assert.equal(preview.providerGrantsAdded, 0)
      const received = cli(...unpack, '--review', preview.review)
      sources = await localSources(received.output)
      counts.push(received.releases.length)
      packs.push({ transfer, sha256: offer.sha256, releases: offer.releases })
      if (draft === company) {
        const blueprint = await read(join(sources.company.location, review + '.json'))
        assert.deepEqual(blueprint, await read(prepared))
        assert.deepEqual(counts, [7, 9, 10, 11])
        results.push({ blueprint, transfer, trust, sha256: offer.sha256, counts, packs })
      }
    }
  }
  const output = await save(join(dir, 'operator.json'), { sources: all, providers: {} })
  cli('catalog', '--policy', output)
  return { catalog: output, editions: results }
}
