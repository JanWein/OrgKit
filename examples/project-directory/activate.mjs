// SPDX-License-Identifier: MIT
// The deployment profile is intentionally narrower than discovery. An independently
// pinned signer may supply the same reviewed design, never a new executable binding.
import { createReadStream } from 'node:fs'
import { copyFile, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { blueprintClosure, designBlueprint, makeDraft } from '../../core/closure.js'
import { bounded } from '../../core/http.js'
import { checkedJSON, ensure, MAX_BYTES, read, sha, write } from '../../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish, transferCatalog } from '../../core/registry.js'
import { validatePolicy } from '../../core/schema.js'
import { materialize } from '../../core/transfer.js'
import { organisationStack } from '../projects/portfolio.mjs'
import { reusableTemplates } from '../projects/templates.mjs'

const variant = { layout: 'engineering', source: 'gitea-ci', channel: 'matrix' }
const label = 'engineering-gitea-ci-matrix'
const organisation = 'organisations/' + label + '@1.0.0'
const builtin = {
  policy: fileURLToPath(new URL('sample/policy.json', import.meta.url)),
  sha256: 'e156038800788a7e8766e88d178f97a4bc029e3ba032d481fb70814e554dd152',
}
const ref = (m) => m.name + '@' + m.version
const issuers = ['forge', 'departments', 'organisations']

async function receive({ policy, sha256 }) {
  ensure(
    typeof policy === 'string' && /^[a-f0-9]{64}$/.test(sha256),
    'Supply a local policy file and the independently approved SHA-256',
  )
  const bytes = await bounded(createReadStream(policy), MAX_BYTES)
  ensure(sha(bytes) === sha256, 'Approved project policy changed')
  const doc = validatePolicy(checkedJSON(bytes, 'Project policy'))
  const { sources, providers } = doc
  ensure(
    isDeepStrictEqual(Object.keys(sources).sort(), [...issuers].sort()) &&
      !Object.keys(providers).length &&
      Object.keys(doc).length === 2,
    'Expected three read-only sources',
  )
  for (const name of issuers) {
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
    new Set(Object.values(sources).map((s) => s.fingerprint)).size === 3,
    'Use distinct publisher keys',
  )
  const { root, desk } = await reusableTemplates(variant)
  const definitions = await Promise.all(
    [
      'catalog/revision',
      'catalog/queue',
      'catalog/channel',
      'status/commit-status',
      'catalog/gitea',
      'catalog/gitea-issues',
      'catalog/matrix',
      'status/gitea-status',
    ].map((name) => read(new URL('../projects/' + name + '.json', import.meta.url))),
  )
  const department = 'departments/' + label + '@1.0.0'
  const requested = [...definitions.map(ref), ref(desk), ref(root), department, organisation]
  const catalog = await transferCatalog(dirname(resolve(policy)), doc, requested)
  // Reconstruct from the bottom up, using actual reviewed signer and digest pins.
  // Never authorize an input mapping, action or dependency from its name alone.
  const verified = { ...catalog, packages: new Map() }
  function accept(expected) {
    const id = ref(expected)
    const record = catalog.packages.get(id)
    ensure(record && isDeepStrictEqual(record.manifest, expected), 'Unreviewed project definition ' + id)
    verified.packages.set(id, record)
  }
  for (const manifest of definitions) accept(manifest)
  accept(designBlueprint(verified, { root: desk, part: true }).manifest)
  accept(designBlueprint(verified, { root }).manifest)
  accept(makeDraft(verified, ref(root), department).manifest)
  accept(makeDraft(verified, department, organisation).manifest)
  ensure(
    blueprintClosure(verified, organisation).size === requested.length,
    'Unexpected organisation dependencies',
  )
  return verified
}

function selection(catalog, teams) {
  const input = catalog.packages.get(organisation).manifest.inputs.properties.project
  const root = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'local/teams',
    version: '1.0.0',
    title: 'Private team selection',
    inputs: { type: 'object', properties: {}, required: [], additionalProperties: false },
    nodes: {},
    provides: {},
    exports: {},
  }
  for (const { id } of teams) {
    root.inputs.properties[id] = input
    root.inputs.required.push(id)
    root.nodes[id] = { use: organisation, inputs: { project: { $input: id } } }
    root.provides[id] = 'forge/commit-status@1.0.0'
    root.exports[id] = id + '.result'
  }
  return designBlueprint(catalog, { root }).manifest
}

async function provision(base, teams, catalog) {
  const registry = resolve(base, 'registry')
  const file = await materialize(catalog, registry)
  const policy = await read(file)
  for (const [name, source] of Object.entries(policy.sources)) {
    await rename(resolve(registry, source.location), resolve(registry, name))
    source.location = name
  }
  const projects = selection(catalog, teams)
  // Only this recipient's team identifiers appear in the local registry.
  // Keep the codes themselves on the private root and all tokens on the worker.
  const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-local-selection-'))
  try {
    const { publicKey, privateKey } = await keygen(resolve(temp, 'local'))
    const entry = await publish(projects, resolve(registry, 'local'), privateKey)
    await copyFile(publicKey, resolve(registry, 'local.pub'))
    policy.sources.local = {
      location: 'local',
      publicKey: 'local.pub',
      fingerprint: publicFingerprint(await readFile(publicKey)),
      snapshot: { [ref(projects)]: entry.sha256 },
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
  await write(file, policy)
  const local = await openCatalog(file)
  const codes = Object.fromEntries(teams.map(({ id, project }) => [id, project]))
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
  const sources = {}
  for (const [name, s] of Object.entries(policy.sources))
    sources[name] = { ...s, location: 'registry/' + s.location, publicKey: 'registry/' + s.publicKey }
  return { sources, root: plan.manifest }
}

export async function activate(dir, file, port = 4344, authority = builtin) {
  const catalog = await receive(authority)
  return organisationStack(dir, file, port, (base, teams) => provision(base, teams, catalog))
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
      help: { type: 'boolean' },
    },
  })
  const usage =
    'node examples/project-directory/activate.mjs NEW_DIR CONNECTIONS.json [--port 4344] [--policy LOCAL_POLICY --sha256 APPROVED_DIGEST]'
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
    )
    console.log(
      JSON.stringify({ port: result.port, projects: result.projects, organisation, started: false }),
    )
  }
}
