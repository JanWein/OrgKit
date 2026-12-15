// SPDX-License-Identifier: MIT
// Signed team parts and full projects. No runtime or hosted service.
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { designBlueprint } from '../core/closure.js'
import { read, sha, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { packBlueprint, packPart } from '../core/transfer.js'
import { scratch } from './support.js'

export async function editions(target) {
  const base = typeof target === 'string' ? target : await scratch(target)
  await mkdir(base, { recursive: true })
  const path = (name) => resolve(base, name)
  const sample = resolve('examples/project-directory/sample')
  const { forge } = (await read(resolve(sample, 'policy.json'))).sources
  // Use only the contracts, implementations and optional bundle in these editions.
  const selected = [
    'revision',
    'queue',
    'channel',
    'git',
    'tickets',
    'channel-log',
    'matrix',
    'project-adapter',
  ]
  forge.snapshot = Object.fromEntries(
    selected.map((name) => {
      const ref = 'forge/' + name + '@1.0.0'
      return [ref, forge.snapshot[ref]]
    }),
  )
  const { privateKey, publicKey } = await keygen(path('issuer'))
  const location = path('registry')
  const snapshot = {}
  const sources = {
    forge: {
      ...forge,
      location: resolve(sample, forge.location),
      publicKey: resolve(sample, forge.publicKey),
    },
    desk: { location, publicKey, fingerprint: publicFingerprint(await readFile(publicKey)), snapshot },
  }
  const policy = path('catalog.json')
  const root = path('root.json')
  const project = await read('examples/projects/blueprints/engineering.json')
  const team = await read('examples/projects/blueprints/triage.json')
  const versions = ['1.0.0', '1.1.0']
  async function release(catalog, draft, part) {
    const plan = designBlueprint(catalog, { root: draft, part })
    const entry = await publish(plan.manifest, location, privateKey)
    snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  try {
    await write(policy, { sources: { forge: sources.forge }, providers: {} })
    const original = await openCatalog(policy)
    team.name = 'desk/triage'
    team.description = 'private-edition-team'
    for (const version of versions) {
      team.version = version
      if (version === '1.1.0') team.nodes.team.use = 'forge/matrix@1.0.0'
      await release(original, team, true)
    }
    await write(policy, { sources, providers: {} })
    const withParts = await openCatalog(policy)
    project.name = 'desk/engineering'
    project.nodes.repo.inputs = { project: 'private-edition-project' }
    for (const version of versions) {
      project.version = version
      project.nodes.desk.use = team.name + '@' + version
      project.workflows.notify.approval = version === '1.0.0'
      await release(withParts, project, false)
    }
    await write(policy, { sources, providers: {} })
  } finally {
    await unlink(privateKey)
  }
  await write(root, { ...project, name: 'local/project' })
  async function pack(name, version, part) {
    const fn = part ? packPart : packBlueprint
    const destination = path(name + '.json')
    const ref = (part ? team.name : project.name) + '@' + version
    const preview = await fn(policy, ref, destination)
    await fn(policy, ref, destination, [], preview.review)
    const bytes = await readFile(destination)
    return { bytes, sha256: sha(bytes) }
  }
  // Recipients have trusted public keys and pins, with offline registries.
  const transferPolicy = path('recipient.json')
  const previousTransferPolicy = path('previous.json')
  const first = await pack('first', versions[0], false)
  const next = await pack('next', versions[1], false)
  const part = await pack('part', versions[0], true)
  const nextPart = await pack('next-part', versions[1], true)
  for (const source of Object.values(sources)) source.location = 'offline'
  await write(transferPolicy, { sources, providers: {} })
  sources.desk.location = 'previous-offline'
  await write(previousTransferPolicy, { sources, providers: {} })
  return { base, policy, root, transferPolicy, previousTransferPolicy, first, next, part, nextPart }
}
