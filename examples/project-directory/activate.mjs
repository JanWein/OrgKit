// SPDX-License-Identifier: MIT
// The deployment profile is intentionally narrower than discovery. An independently
// pinned signer may supply the same reviewed design, never a new executable binding.
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { blueprintClosure, designBlueprint, makeDraft } from '../../core/closure.js'
import { bounded } from '../../core/http.js'
import { checkedJSON, ensure, MAX_BYTES, read, sha, write } from '../../core/io.js'
import {
  acceptRelease,
  keygen,
  openCatalog,
  publicFingerprint,
  publish,
  transferCatalog,
} from '../../core/registry.js'
import { validatePolicy } from '../../core/schema.js'
import { materialize } from '../../core/transfer.js'
import { organisationStack } from '../projects/portfolio.mjs'
import { reviewUpdate } from '../../core/update.js'
import { document, identity, localProof, registration, separateKey } from './recipient.mjs'
import { advance } from './adopt.mjs'
import { editionLeaves, editionTemplates, matchesEdition } from './editions.mjs'

const variant = { layout: 'engineering', source: 'gitea-ci', channel: 'matrix' }
const label = 'engineering-gitea-ci-matrix'
const organisation = 'organisations/' + label + '@1.0.0'
const editions = ['1.0.0', '1.1.0', '1.2.0']
const additions = [
  ['tickets', 'forge/queue@1.0.0'],
  ['notices', 'forge/channel@1.0.0'],
]
const builtin = {
  policy: fileURLToPath(new URL('sample/policy.json', import.meta.url)),
  sha256: 'e156038800788a7e8766e88d178f97a4bc029e3ba032d481fb70814e554dd152',
}
const ref = (m) => m.name + '@' + m.version
const issuers = ['forge', 'departments', 'organisations']

export function receive(authority, stages, { strict = false } = {}) {
  // A deployment always requires the complete three-publisher chain.
  return verifiedLayers(authority, stages, issuers, strict)
}

// A publisher can verify a prefix before the parent has been authored.
// Prefixes always require an exact cumulative snapshot.
export async function receiveLayer(authority, stage, publisher) {
  const count = issuers.indexOf(publisher) + 1
  ensure(count && [0, 1, 2].includes(stage), 'Unknown publisher or edition')
  return verifiedLayers(authority, [0, 1, 2].slice(0, stage + 1), issuers.slice(0, count), true)
}

async function verifiedLayers({ policy, sha256 }, stages, required, strict) {
  ensure(
    typeof policy === 'string' && /^[a-f0-9]{64}$/.test(sha256),
    'Supply a local policy file and the independently approved SHA-256',
  )
  const bytes = await bounded(createReadStream(policy), MAX_BYTES)
  ensure(sha(bytes) === sha256, 'Approved project policy changed')
  const doc = validatePolicy(checkedJSON(bytes, 'Project policy'))
  const { sources, providers } = doc
  ensure(
    isDeepStrictEqual(Object.keys(sources).sort(), [...required].sort()) &&
      !Object.keys(providers).length &&
      Object.keys(doc).length === 2,
    required.length === 3
      ? 'Expected three read-only sources'
      : 'Expected read-only sources for ' + required.join(', '),
  )
  for (const name of required) {
    const s = sources[name]
    ensure(
      s.fingerprint &&
        s.snapshot &&
        [name, 'registry-' + name].includes(s.location) &&
        [name + '.pub', 'key-' + name + '.pub'].includes(s.publicKey) &&
        Object.keys(s).every((k) =>
          ['publicKey', 'location', 'snapshot', 'fingerprint', 'expires', 'revoked'].includes(k),
        ),
      'Use a reviewed offline project registry with pinned sources',
    )
  }
  ensure(
    new Set(Object.values(sources).map((s) => s.fingerprint)).size === required.length,
    'Use distinct publisher keys',
  )
  const definitions = await editionLeaves()
  const requested = definitions.map(ref)
  const versions = []
  for (const stage of stages) {
    const { root, desk } = await editionTemplates(variant, stage)
    const suffix = label + '@' + editions[stage]
    const department = 'departments/' + suffix
    const company = 'organisations/' + suffix
    const refs = [ref(desk), ref(root), department, company].slice(0, required.length + 1)
    requested.push(...refs)
    versions.push({ root, desk, department, company, refs })
  }
  if (strict) {
    for (const name of required)
      ensure(
        isDeepStrictEqual(
          Object.keys(sources[name].snapshot).sort(),
          requested.filter((id) => id.startsWith(name + '/')).sort(),
        ),
        'Expected the exact cumulative edition for ' + name,
      )
  }
  const catalog = await transferCatalog(dirname(resolve(policy)), doc, requested)
  // Reconstruct from the bottom up, using actual reviewed signer and digest pins.
  // Never authorize an input mapping, action or dependency from its name alone.
  const verified = { ...catalog, packages: new Map() }
  function accept(expected) {
    const id = ref(expected)
    const record = catalog.packages.get(id)
    ensure(
      record &&
        (!strict && stages.length === 1
          ? isDeepStrictEqual(record.manifest, expected)
          : matchesEdition(record.manifest, expected)),
      'Unreviewed project definition ' + id,
    )
    verified.packages.set(id, record)
  }
  for (const manifest of definitions) accept(manifest)
  for (const { root, desk, department, company, refs } of versions) {
    accept(designBlueprint(verified, { root: desk, part: true }).manifest)
    accept(designBlueprint(verified, { root }).manifest)
    if (required.includes('departments')) accept(makeDraft(verified, ref(root), department).manifest)
    if (required.includes('organisations')) accept(makeDraft(verified, department, company).manifest)
    const closure = blueprintClosure(verified, refs.at(-1))
    ensure(
      isDeepStrictEqual(closure, new Set([...definitions.map(ref), ...refs])),
      'Unexpected organisation dependencies',
    )
  }
  return verified
}

export function selection(catalog, teams, stage) {
  const version = editions[stage]
  const target = 'organisations/' + label + '@' + version
  const input = catalog.packages.get(target).manifest.inputs.properties.project
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'local/teams',
    version,
    title: 'Private team selection',
    inputs: { type: 'object', properties: {}, required: [], additionalProperties: false },
    nodes: {},
    provides: {},
    exports: {},
  }
  for (const { id } of teams) {
    root.inputs.properties[id] = input
    root.inputs.required.push(id)
    root.nodes[id] = { use: target, inputs: { project: { $input: id } } }
    root.provides[id] = 'forge/commit-status@1.0.0'
    root.exports[id] = id + '.result'
  }
  // Do not truncate a name or allow an optional output to shadow a CI status.
  for (const [port, contract] of additions.slice(0, stage)) {
    for (const { id } of teams) {
      const field = port + '-' + id
      ensure(
        field.length <= 48 && !Object.hasOwn(root.exports, field),
        'Team ID creates a long or duplicate output: ' + field,
      )
      root.provides[field] = contract
      root.exports[field] = id + '.' + port
    }
  }
  return designBlueprint(catalog, { root }).manifest
}

async function provision(base, teams, catalog, selections, recipient) {
  const registry = resolve(base, 'registry')
  const file = await materialize(catalog, registry)
  const policy = await read(file)
  for (const [name, source] of Object.entries(policy.sources)) {
    await rename(resolve(registry, source.location), resolve(registry, name))
    source.location = name
  }
  // Only this recipient's team identifiers appear in the local registry.
  // Keep the codes themselves on the private root and all tokens on the worker.
  const temp = recipient ? undefined : await mkdtemp(resolve(tmpdir(), 'orgkit-local-selection-'))
  try {
    const keys = recipient ?? (await keygen(resolve(temp, 'local')))
    const snapshot = {}
    for (const projects of selections) {
      const storage = resolve(registry, 'local')
      const entry = recipient
        ? await acceptRelease(
            projects,
            localProof(projects, recipient).entry,
            storage,
            'local',
            keys.publicKey,
          )
        : await publish(projects, storage, keys.privateKey)
      snapshot[ref(projects)] = entry.sha256
    }
    const publicFile = resolve(registry, 'local.pub')
    if (recipient)
      await writeFile(publicFile, keys.publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' })
    else await copyFile(keys.publicKey, publicFile)
    policy.sources.local = {
      location: 'local',
      publicKey: 'local.pub',
      fingerprint: publicFingerprint(await readFile(publicFile)),
      snapshot,
    }
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
  await write(file, policy)
  const local = await openCatalog(file)
  const designs = companyDesigns(local, teams, selections)
  for (const [i, design] of designs.slice(1).entries())
    await write(resolve(base, i === 0 ? 'next-company.json' : 'final-company.json'), design)
  const sources = {}
  for (const [name, s] of Object.entries(policy.sources))
    sources[name] = { ...s, location: 'registry/' + s.location, publicKey: 'registry/' + s.publicKey }
  return { sources, root: designs[0] }
}

export function companyDesigns(local, teams, selections) {
  const codes = Object.fromEntries(teams.map(({ id, project }) => [id, project]))
  const projects = selections[0]
  const company = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'recipient/company',
    version: '1.0.0',
    title: 'IT and project delivery',
    nodes: { projects: { use: ref(projects), inputs: codes } },
    provides: projects.provides,
    exports: Object.fromEntries(teams.map(({ id }) => [id, 'projects.' + id])),
  }
  const plan = designBlueprint(local, { root: company })
  ensure(
    plan.resources.length === teams.length * 4 &&
      plan.workflows.length === teams.length * 2 &&
      plan.workflows.every((w) => w.approval),
    'Incomplete project review',
  )
  const designs = [plan.manifest]
  let active = plan.manifest
  for (const projects of selections.slice(1)) {
    // Check the release change independently of the new recipient exports.
    const delta = reviewUpdate(local, { root: active, updates: { projects: ref(projects) }, pin: true })
    const next = advance(active, delta)
    const approved = designBlueprint(local, { root: next })
    ensure(
      isDeepStrictEqual(approved.resources, plan.resources) &&
        isDeepStrictEqual(approved.workflows, plan.workflows),
      'Unexpected change to the project resources or workflows',
    )
    active = approved.manifest
    designs.push(active)
  }
  return designs
}

export async function activate(
  dir,
  file,
  port = 4344,
  authority = builtin,
  { updates = false, recipientKey } = {},
) {
  const late = recipientKey !== undefined
  ensure(
    typeof updates === 'boolean' && (!updates || authority !== builtin),
    'Updates require an approved offline policy with all three editions',
  )
  ensure(
    !late || (!updates && typeof recipientKey === 'string' && recipientKey && authority !== builtin),
    'A recipient key requires the initial publisher policy without --updates',
  )
  const stages = updates ? [0, 1, 2] : [0]
  const catalog = await receive(authority, stages, { strict: late })
  const recipient = late ? await identity(recipientKey, authority.policy) : undefined
  if (late)
    ensure(
      !Object.values(catalog.policy.sources).some((s) => s.fingerprint === recipient.signer),
      'Use a distinct recipient identity',
    )
  const result = await organisationStack(
    dir,
    file,
    port,
    (base, teams, selections) => provision(base, teams, catalog, selections, recipient),
    async (teams) => {
      if (late) {
        await separateKey(
          recipientKey,
          teams.flatMap(({ gitea, commitStatus, matrix }) => [
            gitea.credentialFile,
            commitStatus.credentialFile,
            matrix.credentialFile,
          ]),
        )
        for (const { id } of teams)
          ensure(
            id.length <= 40 &&
              !teams.some(({ id: other }) => other === 'tickets-' + id || other === 'notices-' + id),
            'Team ID creates a long or duplicate output',
          )
      }
      return stages.map((stage) => selection(catalog, teams, stage))
    },
  )
  if (late) {
    const base = result.base
    const [policy, bootstrap, root] = await Promise.all(
      ['policy.json', 'registry/policy.json', 'company.json'].map((name) =>
        document(resolve(base, name)),
      ),
    )
    await writeFile(resolve(base, 'refresh.sqlite'), '', { flag: 'wx', mode: 0o600 })
    await write(resolve(base, 'recipient.json'), await registration(base, policy, bootstrap, root))
  }
  return result
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const {
    positionals: [dir, file, ...rest],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      policy: { type: 'string' },
      sha256: { type: 'string' },
      port: { type: 'string', default: '4344' },
      updates: { type: 'boolean' },
      'recipient-key': { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  const usage =
    'node examples/project-directory/activate.mjs NEW_DIR CONNECTIONS.json [--port 4344] [--policy LOCAL_POLICY --sha256 APPROVED_DIGEST [--updates | --recipient-key FILE]]'
  if (values.help) console.log(usage)
  else {
    const { policy, sha256 } = values
    ensure(
      dir &&
        file &&
        !rest.length &&
        ((policy && sha256) || (policy === undefined && sha256 === undefined)),
      usage,
    )
    const result = await activate(
      dir,
      file,
      Number(values.port),
      policy ? { policy, sha256 } : undefined,
      { updates: values.updates, recipientKey: values['recipient-key'] },
    )
    console.log(
      JSON.stringify({
        port: result.port,
        projects: result.projects,
        organisation,
        ...(values.updates && { staged: ['next-company.json', 'final-company.json'] }),
        ...(values['recipient-key'] && {
          recipient: (await document(resolve(dir, 'recipient.json'))).signer,
        }),
        started: false,
      }),
    )
  }
}
