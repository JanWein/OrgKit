// SPDX-License-Identifier: MIT
// Use the public CLI to check an external starter against an operator's catalog.
// No application module, signing key or deployment credential is loaded by a test.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { digest, ensure, file, limit, parse, read, sha } from './json.mjs'
import { gitSnapshot } from './git.mjs'
import { invoke } from './invoke.mjs'
import { validateSuite } from './suite.mjs'
import { endorse, planFor, reportFor, verify } from './proof.mjs'

const bundled = fileURLToPath(new URL('./orgkit-runtime-1.36.0', import.meta.url))
export const runtime =
  process.env.ORGKIT_RUNTIME ??
  (existsSync(bundled) ? bundled : fileURLToPath(new URL('../../', import.meta.url)))
const exclusive = { mode: 0o600, flag: 'wx' }
const privateDir = { mode: 0o700 }
const pinnedImage = /^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/

export function cli(...args) {
  try {
    return parse(
      execFileSync(process.execPath, [join(runtime, 'bin/orgkit.js'), ...args], {
        timeout: 90000,
        maxBuffer: 4 * limit,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
      4 * limit,
    )
  } catch {
    throw Error(
      'OrgKit ' + args[0] + ' failed. Check the trusted runtime, catalog, revocations and starter.',
    )
  }
}

async function folder(path) {
  const stat = await lstat(path).catch(() => null)
  ensure(stat?.isDirectory(), 'Expected a regular directory')
}

function adapterNames(language) {
  return language === 'node'
    ? ['LICENSE', 'adapter.mjs', 'handlers.mjs', 'provider.mjs', 'routes.json']
    : ['LICENSE', 'adapter.py', 'handlers.py', 'orgkit_provider.py', 'routes.json']
}

async function bundleBytes(directory, language) {
  await folder(directory)
  const names = adapterNames(language)
  ensure(
    isDeepStrictEqual((await readdir(directory)).sort(), names),
    'Unexpected or missing starter files',
  )
  const entries = new Map()
  for (const name of names) entries.set(name, await file(join(directory, name)))
  return entries
}

async function saveBundle(directory, bytes) {
  await mkdir(directory, privateDir)
  for (const [name, data] of bytes) await writeFile(join(directory, name), data, exclusive)
}

async function reviewSnapshot(bytes, manifest, contracts, policy) {
  // Read once. Review that exact copy, even if the source tree is being edited.
  const snapshot = await mkdtemp(join(tmpdir(), 'adapter-review-'))
  const bundle = join(snapshot, 'adapter')
  try {
    await writeFile(join(snapshot, 'component.json'), manifest, exclusive)
    await writeFile(join(snapshot, 'contracts.json'), contracts, exclusive)
    await saveBundle(bundle, bytes)
    return cli('review-adapter', snapshot, '--policy', resolve(policy))
  } finally {
    for (const name of bytes.keys()) await unlink(join(bundle, name)).catch(() => {})
    await rmdir(bundle).catch(() => {})
    for (const name of ['component.json', 'contracts.json'])
      await unlink(join(snapshot, name)).catch(() => {})
    await rmdir(snapshot)
  }
}

async function checkerDigest() {
  const files = []
  for (const name of ['checks', 'git', 'invoke', 'json', 'proof', 'suite']) {
    const source = fileURLToPath(new URL('./' + name + '.mjs', import.meta.url))
    files.push([name + '.mjs', sha(await file(source))])
  }
  return digest(files)
}

export async function prepare(project, suitePath, { policy, container, commit }) {
  ensure(isAbsolute(runtime), 'Use an absolute trusted ORGKIT_RUNTIME')
  ensure(container === undefined || pinnedImage.test(container), 'Use an image pinned by SHA-256')
  const pkg = await read(join(runtime, 'package.json'))
  ensure(pkg.name === 'orgkit' && pkg.version === '1.36.0', 'Expected OrgKit runtime 1.36.0')
  await folder(project)
  const tree = commit === undefined ? undefined : await gitSnapshot(project, commit)
  const manifestBytes = tree ? tree.get('component.json') : await file(join(project, 'component.json'))
  const component = parse(manifestBytes)
  const contractsBytes = tree
    ? tree.get('contracts.json')
    : await file(join(project, 'contracts.json'), 4 * limit)
  const contracts = parse(contractsBytes, 4 * limit)
  ensure(['node', 'python'].includes(contracts.language), 'Use a generated Node or Python starter')
  const names = adapterNames(contracts.language)
  if (tree)
    ensure(
      tree.size === 7 && names.every((name) => tree.has('adapter/' + name)),
      'Unexpected or missing committed starter files',
    )
  const bytes = tree
    ? new Map(names.map((name) => [name, tree.get('adapter/' + name)]))
    : await bundleBytes(join(project, 'adapter'), contracts.language)
  const raw = await file(suitePath)
  const suite = parse(raw)
  const review = await reviewSnapshot(bytes, manifestBytes, contractsBytes, policy)
  ensure(review.handlerChanged, 'Implement the starter handlers first')
  ensure(
    review.executed === false &&
      review.providerGrantsAdded === 0 &&
      review.inventory === digest([...bytes].map(([name, data]) => [name, sha(data)])),
    'Unexpected adapter review',
  )
  const outputs = new Map()
  validateSuite(suite, review, contracts, component, runtime, outputs)
  const plan = planFor(review, suite, {
    suiteDigest: sha(raw),
    contractsDigest: sha(contractsBytes),
    checker: await checkerDigest(),
    container,
    version: pkg.version,
    revision: tree ? { commit, componentFile: sha(manifestBytes) } : undefined,
  })
  return { plan, review, component, suite, bytes, container, outputs }
}

async function checkStage(bundle, cwd, review) {
  await folder(cwd)
  const actual = await bundleBytes(bundle, review.language)
  ensure(
    digest([...actual].map(([name, data]) => [name, sha(data)])) === review.inventory,
    'Adapter changed during execution',
  )
}

function matches(step, reply, outputs, receipts) {
  if (step.reject) return reply.ok === false
  if (reply.ok !== true) return false
  const { ok, ...value } = reply
  const { op } = step.request
  if (['apply', 'status'].includes(op) && typeof value.summary === 'string') delete value.summary
  if (op === 'apply' && !Object.hasOwn(value, 'events')) value.events = []
  if (outputs.has(step))
    return (
      Object.keys(value).length === 1 &&
      Object.hasOwn(value, 'output') &&
      outputs.get(step)(value.output, receipts)
    )
  return isDeepStrictEqual(value, step.expect)
}

function approved(plan, approval) {
  ensure(plan.approval === approval, 'Review the current plan and supply its exact approval digest')
}

export async function run(prepared, { state, approve }) {
  const { plan, review, component, suite, bytes, container } = prepared
  approved(plan, approve)
  const base = resolve(state)
  // The CLI always requires an unused --state. No grant, credential, service
  // endpoint or deployment path is taken from a policy or test vector.
  await mkdir(base, privateDir)
  const bundle = join(base, 'bundle')
  await saveBundle(bundle, bytes)
  const entry = join(bundle, review.entry)
  for (const [index, item] of suite.cases.entries()) {
    const cwd = join(base, 'case-' + (index + 1))
    await mkdir(cwd, privateDir)
    const previous = new Map()
    const receipts = new Map()
    for (const step of item.steps) {
      const request = {
        apiVersion: 'orgkit/provider-v1',
        id: 'subject',
        package: component.name,
        version: component.version,
        ...step.request,
      }
      if (request.op === 'apply') {
        const id = request.operationId
        if (!previous.has(id)) previous.set(id, previous.size ? component.version : null)
        request.previousVersion = previous.get(id)
      }
      const label = 'Case ' + item.id + ', step ' + step.id
      await checkStage(bundle, cwd, review)
      let reply
      try {
        reply = await invoke({ language: review.language, entry, cwd, request, container })
      } catch {
        throw Error(label + ' did not return a valid provider response')
      }
      ensure(
        matches(step, reply, prepared.outputs, receipts),
        label + ' differed from the reviewed expectation',
      )
      await checkStage(bundle, cwd, review)
    }
  }
  return reportFor(plan)
}

// Also check the published bytes when a consumer supplies a registry release.
// The same inventory with a different entry point is not the reviewed program.
export function publication({ review, bytes, plan }, adapter, policy) {
  const entries = cli('catalog', '--policy', resolve(policy))
  const find = (ref) => entries.find(({ manifest: m }) => m.name + '@' + m.version === ref)
  const component = find(review.component)
  const code = find(adapter)
  const a = code?.manifest
  const b = a?.metadata?.bundle
  const reason = 'Expected matching signed component, entry point and bundle inventory'
  ensure(
    component?.sha256 === review.componentDigest &&
      a?.kind === 'Adapter' &&
      a.runner === review.language &&
      b?.entry === review.entry &&
      (!plan.statement.predicate.revision || b.revision === plan.statement.predicate.revision.commit) &&
      b.inventory === review.inventory &&
      isDeepStrictEqual(review.files, b.files),
    reason,
  )
  ensure(
    !Object.hasOwn(b.payload, review.entry) && Object.keys(b.payload).length === bytes.size - 1,
    reason,
  )
  for (const [name, data] of bytes) {
    const encoded = name === review.entry ? a.content : b.payload[name]
    ensure(encoded === data.toString('base64'), reason)
  }
  ensure(a.sha256 === sha(bytes.get(review.entry)), reason)
  for (const { ref, sha256, signer } of [
    review.source,
    ...Object.values(review.requires),
    ...Object.values(review.provides),
  ]) {
    const allowed = find(ref)
    ensure(
      allowed?.sha256 === sha256 && allowed.signer === signer,
      'Expected unchanged approved catalog',
    )
  }
  return {
    component: review.component,
    componentDigest: component.sha256,
    componentSigner: component.signer,
    adapter,
    release: code.sha256,
    adapterSigner: code.signer,
    entry: review.entry,
    inventory: review.inventory,
  }
}

const commands = {
  plan: [],
  run: ['state', 'approve'],
  endorse: ['approve', 'report', 'key'],
  verify: ['evidence', 'public-key'],
}
const usage = [
  'node checks.mjs COMMAND PROJECT SUITE --policy POLICY [--commit FULL_OID] [--container IMAGE@sha256:DIGEST] [--out NEW_FILE]',
  '  plan     inspect approved contracts, actions and adapter bytes without executing the adapter',
  '  run      --approve DIGEST --state NEW_DIRECTORY',
  '  endorse  --approve DIGEST --report REPORT --key PRIVATE_KEY',
  '  verify   --evidence PROOF --public-key VERIFIER_PUBLIC_KEY [--adapter PUBLISHER/NAME@VERSION]',
  'Only use reviewed code and synthetic inputs. Native code has your account permissions.',
].join('\n')

async function outside(project, path) {
  const target = resolve(await realpath(resolve(path, '..')), resolve(path).split(sep).at(-1))
  const rel = relative(await realpath(project), target)
  ensure(
    isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep),
    'Keep state and output outside the project',
  )
}

async function main() {
  const [cmd] = process.argv.slice(2)
  if (!cmd || cmd === '--help') return console.log(usage)
  ensure(Object.hasOwn(commands, cmd), usage)
  const names = ['policy', 'out', 'container', 'commit', ...commands[cmd]]
  if (cmd === 'verify') names.push('adapter')
  let args
  try {
    args = parseArgs({
      args: process.argv.slice(3),
      allowPositionals: true,
      tokens: true,
      options: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
    })
  } catch {
    throw Error(usage)
  }
  const { values, positionals, tokens } = args
  ensure(
    positionals.length === 2 &&
      ['policy', ...commands[cmd]].every((k) => values[k]) &&
      Object.values(values).every((v) => v && !v.startsWith('-')) &&
      tokens.filter((t) => t.kind === 'option').length === Object.keys(values).length,
    usage,
  )
  const [project, suite] = positionals.map((p) => resolve(p))
  if (values.state) await outside(project, values.state)
  if (values.out) {
    await outside(project, values.out)
    ensure(!existsSync(values.out), 'Choose a new output file')
  }
  const prepared = await prepare(project, suite, values)
  const { plan } = prepared
  let result
  if (cmd === 'plan') result = plan
  if (cmd === 'run') {
    result = await run(prepared, values)
    // A withdrawn release or a modified working tree invalidates this run.
    approved((await prepare(project, suite, values)).plan, plan.approval)
  }
  if (cmd === 'endorse') {
    approved(plan, values.approve)
    result = await endorse(runtime, plan, await read(values.report), await file(values.key, 4096))
  }
  if (cmd === 'verify')
    result = await verify(
      runtime,
      plan,
      await read(values.evidence),
      await file(values['public-key'], 4096),
    )
  if (values.adapter) result.publication = publication(prepared, values.adapter, values.policy)
  const output = JSON.stringify(result, null, 2) + '\n'
  if (values.out) await writeFile(values.out, output, exclusive)
  else process.stdout.write(output)
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  main().catch((error) => {
    const safe =
      error.message === usage ||
      /^(Case [a-z0-9-]+, step [a-z0-9-]+ |Invalid adapter check suite: |Expected |Choose a new |Review the current |Report differs |Expired or invalid |OrgKit review-adapter failed|Keep state |Implement the starter |Unexpected or missing |Use an image |Adapter changed)/.test(
        error.message,
      )
    console.error(
      safe
        ? error.message
        : 'Adapter check failed. Check the project, fresh paths, operator policy, suite and verification key.',
    )
    process.exitCode = 1
  })
