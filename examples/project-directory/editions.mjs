// SPDX-License-Identifier: MIT
// Three compatible editions of the checked Gitea and Matrix project.
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { designBlueprint, makeDraft } from '../../core/closure.js'
import { ensure, pretty, read, sha, write } from '../../core/io.js'
import { checkReview } from '../../core/pins.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../../core/registry.js'
import { reusableTemplates } from '../projects/templates.mjs'

const profile = { layout: 'engineering', source: 'gitea-ci', channel: 'matrix' }
const layers = ['desk', 'project', 'departments', 'organisations']
const stages = [0, 1, 2]
const ref = (manifest) => manifest.name + '@' + manifest.version
const deskLeaves = [
  'catalog/revision',
  'catalog/queue',
  'catalog/channel',
  'catalog/gitea-issues',
  'catalog/matrix',
]
const allLeaves = [...deskLeaves, 'catalog/gitea', 'status/commit-status', 'status/gitea-status']
const leaf = (name) => read(new URL('../projects/' + name + '.json', import.meta.url))

export function editionLeaves() {
  return Promise.all(allLeaves.map(leaf))
}

export async function editionTemplates(variant, stage) {
  ensure(isDeepStrictEqual(variant, profile), 'Expected the engineering Gitea CI and Matrix project')
  ensure(stages.includes(stage), 'Choose edition 0, 1 or 2')
  const { root, desk } = await reusableTemplates(variant)
  root.version = '1.' + (stage + 1) + '.0'
  desk.version = root.version
  root.nodes.desk.use = ref(desk)
  // Keep the original ports and both workflow routes. Each new name is an
  // additional export of the same leaf, without a new action or component.
  const aliases = [
    ['tickets', 'queue'],
    ['notices', 'channel'],
  ]
  for (const [name, port] of aliases.slice(0, stage)) {
    desk.provides[name] = desk.provides[port]
    desk.exports[name] = desk.exports[port]
    root.provides[name] = desk.provides[name]
    root.exports[name] = 'desk.' + name
  }
  return { root, desk }
}

// The v1 delivery identity includes the serialized workflow. Accept reordered
// descriptive fields, but never offer an edition that changes the route digest.
export function matchesEdition(actual, expected) {
  return (
    isDeepStrictEqual(actual, expected) &&
    JSON.stringify(actual.workflows) === JSON.stringify(expected.workflows)
  )
}

// An independent publisher supplies an openCatalog result containing its
// verified prerequisites. The draft has no access to any signing key.
export async function editionDraft(catalog, stage, layer) {
  ensure(layers.includes(layer), 'Choose desk, project, departments or organisations')
  const { root, desk } = await editionTemplates(profile, stage)
  const verified = { ...catalog, packages: new Map() }
  function admit(expected) {
    const id = ref(expected)
    const record = catalog.packages.get(id)
    ensure(
      record && matchesEdition(record.manifest, expected),
      'Missing or unexpected edition prerequisite ' + id,
    )
    verified.packages.set(id, record)
  }
  for (const item of await Promise.all((layer === 'desk' ? deskLeaves : allLeaves).map(leaf)))
    admit(item)
  let child
  for (const level of layers) {
    const draft =
      level === 'desk'
        ? desk
        : level === 'project'
          ? root
          : makeDraft(verified, child, level + '/' + root.name.split('/')[1] + '@1.' + stage + '.0')
              .manifest
    const report = designBlueprint(verified, { root: draft, part: level === 'desk' })
    child = ref(report.manifest)
    if (level === layer) {
      ensure(!catalog.packages.has(child), child + ' is already published')
      return report
    }
    // Verify the exact reviewed child including its own transitive pins.
    // A valid signature alone cannot establish that its routes are unchanged.
    admit(report.manifest)
  }
}

// Controlled offline demonstration. Each namespace keeps one identity for
// all three editions. Only public keys and signed release data enter target.
export async function buildEditions(target) {
  const directory = resolve(target)
  await mkdir(directory, { mode: 0o700 })
  const policy = resolve(directory, 'policy.json')
  const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-editions-'))
  const sources = {}
  async function release(manifest) {
    const namespace = manifest.name.split('/')[0]
    const prefix = resolve(temp, namespace)
    if (!sources[namespace]) {
      const { publicKey } = await keygen(prefix)
      const file = namespace + '.pub'
      await copyFile(publicKey, resolve(directory, file))
      sources[namespace] = {
        location: namespace,
        publicKey: file,
        fingerprint: publicFingerprint(await readFile(publicKey)),
        snapshot: {},
      }
    }
    const entry = await publish(manifest, resolve(directory, namespace), prefix + '.key')
    sources[namespace].snapshot[ref(manifest)] = entry.sha256
  }
  async function checkpoint() {
    await write(policy, { sources, providers: {} })
    return openCatalog(policy)
  }
  try {
    for (const item of await editionLeaves()) await release(item)
    for (const layer of layers) {
      const catalog = await checkpoint()
      for (const stage of stages) {
        const { manifest, review } = await editionDraft(catalog, stage, layer)
        checkReview(manifest, review)
        await release(manifest)
      }
    }
    const catalog = await checkpoint()
    ensure(catalog.packages.size === 20, 'Expected eight shared leaves and twelve blueprints')
    return { policy, sha256: sha(await readFile(policy)) }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function main(args) {
  const [command, layer, stage, policy, output] = args
  if (args.length === 1 && command.trim() && !command.startsWith('-') && command !== 'draft')
    return buildEditions(command)
  ensure(
    args.length === 5 && command === 'draft' && layers.includes(layer) && /^[012]$/.test(stage),
    'Usage: node examples/project-directory/editions.mjs NEW_DIR | draft LAYER STAGE POLICY_FILE NEW_MANIFEST',
  )
  const { manifest, review } = await editionDraft(await openCatalog(policy), Number(stage), layer)
  await writeFile(output, pretty(manifest), { flag: 'wx', mode: 0o600 })
  return { ref: ref(manifest), review, published: false }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  console.log(JSON.stringify(await main(process.argv.slice(2))))
