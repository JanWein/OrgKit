#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { dirname, resolve } from 'node:path'
import { createReadStream } from 'node:fs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { bounded } from '../core/http.js'
import { checkedDocument, ensure, pretty, read, write, sha } from '../core/io.js'
import { validateManifest } from '../core/schema.js'
import { checkRevocations, loadPolicy, recordRevocations } from '../core/baseline.js'
import {
  openCatalog,
  keygen,
  publish,
  cacheSelections,
  executionPin,
  publicFingerprint,
} from '../core/registry.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { demo, examples, scaffold } from '../core/setup.js'
import { serve } from '../core/studio.js'
import { registry, publishAdapter, fetchAdapter } from '../core/distribution.js'
import { worker } from '../core/worker.js'
import { client } from '../core/client.js'
import { profile, discover, trust, bundle, install, updateSnapshot, mirror } from '../core/ecosystem.js'
import { backup, restore } from '../core/artifacts.js'
import { market, search } from '../core/market.js'

const exactRelease =
  /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@(0|[1-9][0-9]{0,8})(?:\.(0|[1-9][0-9]{0,8})){2}$/
const distinctReleases = (refs, limit) =>
  refs.length >= 1 &&
  refs.length <= limit &&
  new Set(refs).size === refs.length &&
  refs.every((ref) => exactRelease.test(ref))
const intakeUsage =
  'intake <blueprint@exact-version> <new-directory> --indexes <indexes.json> (--anchors <file> | --policy <file>) [--releases <bindings.json>] [--as <draft-name@version>] [--suites REF[,REF...] [--by-output]] [--review <sha256>]\n' +
  '  orgkit intake <package@exact-version>... <new-directory> --catalog-only --indexes <indexes.json> (--anchors <file> | --policy <file>) [--suites REF[,REF...] [--by-output]] [--review <sha256>]'
const designUsage =
  'design <blueprint> [--policy <file>] [--save <new-file>]\n' +
  '  orgkit design <blueprint> --part --policy <file> [--save <new-file>]'
const packUsage =
  'pack-blueprint <blueprint@version> <new-file> --policy <file> [--adapter <name@version>]... [--review <digest>]\n' +
  '  orgkit pack-blueprint <blueprint@version> <new-file> --part --policy <file> [--contract <port=name@version>]... [--review <digest>]'
const unpackUsage =
  'unpack-blueprint <transfer.json> <new-directory> --policy <file> --sha256 <digest> [--part] [--review <digest>]'
const transferStudioUsage =
  'studio --transfer-policy <trust.json> [--before-policy <old-trust.json>] [--port <number>]'
const reviewTransferUsage =
  'review-transfer <transfer.json> --sha256 <digest> --transfer-policy <trust.json> [--from <old-transfer.json> --before-sha256 <digest> [--before-policy <old-trust.json>]] [--review <digest> --save <new-draft.json>]'
const bindPartUsage =
  'bind-part <part.json> <parent.json> <new-directory> --policy <file> --sha256 <digest> [--include <name@version>]... [--review <digest>]'
const harnessUsage =
  'find-harnesses <root.json> --policy <file> --releases <bindings.json> [--offset <n>]\n' +
  '  orgkit find-harnesses <root.json> <blueprint@exact-version> --policy <file> --releases <bindings.json> [--test-releases <map>] [--save <new-dir> --review <digest>]'
const prepareChecksUsage =
  'prepare-checks <root.json> <blueprint@exact-version>... --policy <file> --releases <bindings.json> [--test-releases <map>] [--save <new-dir> --review <sha256>] [--require-complete]'
const combineChecksUsage =
  'combine-checks <root.json> <checks.json>... --policy <file> --releases <bindings.json> [--save <new-file> --review <sha256>] [--require-complete]'
const planChecksCommand = 'plan-checks <root.json> --policy <file> --releases <bindings.json>'
const planChecksUsage =
  planChecksCommand +
  ' [--checks <checks.json>] [--require-complete]\n  orgkit ' +
  planChecksCommand +
  ' --template'
const installBlueprintUsage =
  'install-blueprint <root.json> <new-directory> --policy <file> --releases <bindings.json> (--checks <checks.json> | --without-evidence) [--review <sha256>]'
const activationUsage =
  'review-activation <root.json> <stage> <candidate-policy> --policy <grant-free-policy> --releases <bindings.json> (--checks <checks.json> | --without-evidence) --review <installation-sha256> [--approve <activation-sha256>]'
const routeUsage =
  'migration-route <resource> <port> <from@exact-version> <to@exact-version> --policy <file>'
const installationUsage = {
  'migration-route': routeUsage,
  intake: intakeUsage,
  design: designUsage,
  'pack-blueprint': packUsage,
  'unpack-blueprint': unpackUsage,
  'review-transfer': reviewTransferUsage,
  'bind-part': bindPartUsage,
  'find-harnesses': harnessUsage,
  'prepare-checks': prepareChecksUsage,
  'combine-checks': combineChecksUsage,
  'plan-checks': planChecksUsage,
  'install-blueprint': installBlueprintUsage,
  'review-activation': activationUsage,
}
const releaseUsage = {
  exercise:
    'exercise <harness> <port> --releases <bindings.json> --policy <file> --state <new-dir> [--input <fixtures>]',
  'review-statement':
    'review-statement <statement> <harness> <port> --releases <bindings.json> --policy <file> [--input <fixtures>]',
  endorse: 'endorse <statement> --key <verifier.key> --review <digest>',
  evidence:
    'evidence <envelope> <harness> <port> --releases <bindings.json> --policy <file> --public-key <verifier.pub> --reviewer <fingerprint> [--catalog-only] [--input <fixtures>]',
}

const help = `OrgKit • Enterprise as Code
  orgkit --version                         print the installed OrgKit version
  orgkit demo                              initialize three local demo registries
  orgkit studio [blueprint.json]           local visual builder (--port 4317) [--indexes <file>]
  orgkit ${transferStudioUsage}
  orgkit create <publisher/name> <dir>     standalone signed starter project
  orgkit starter capability <publisher/name> <dir>
  orgkit starter component <publisher/name> <dir> --policy <file> --from <capability@version>
  orgkit starter adapter <publisher/name> <dir> --policy <file> --from <capability-or-component@version> [--language node|python]
  orgkit review-adapter <dir> --policy <file>    check contracts and handler inventory without execution
  orgkit starter blueprint <publisher/name> <dir> --policy <file> --from <package@version>
  orgkit openapi <openapi.json> <mapping.json> <new-dir> [--policy <file>]    generate a read adapter
  orgkit check <manifest.json>             validate shape & data schemas
  orgkit compare-capabilities <before.json> <after.json>   review a proposed contract change
  orgkit verify <blueprint> --state <new-dir> [--cases <actions.json>]   exercise test lifecycle
  orgkit exercise <blueprint> <port> --policy <file> --state <new-dir> [--input <fixtures>]
  orgkit endorse <statement.json> --key <verifier.key>    sign a separately reviewed report
  orgkit evidence <envelope.json> <blueprint> <port> --public-key <verifier.pub> --policy <file> [--input <fixtures>]
  orgkit ${releaseUsage.exercise}
  orgkit ${releaseUsage['review-statement']}
  orgkit ${releaseUsage.endorse}
  orgkit ${releaseUsage.evidence}
  orgkit hash <file>                       SHA-256 for an operator policy
  orgkit fingerprint <publisher.pub>       SHA-256 of an Ed25519 public key's SPKI DER
  orgkit pin <provider> --policy <file>    print the worker execution pin
  orgkit ${routeUsage}
  orgkit connection-pins --policy <file>   print worker connection digests for a remote policy
  orgkit keygen <prefix>                   create .pub and .key files
  orgkit registry <config.json>            serve signed public/private namespaces
  orgkit profile <details.json> --policy <file> --key <private.key> [--detailed]
  orgkit discover <directory.json> [search]
  orgkit market <config.json>              serve a curated marketplace index
  orgkit search <indexes.json> [words] [--offset <n>] [--listing <digest> --save <new-file>]
  orgkit ${intakeUsage}
  orgkit ${planChecksUsage}
  orgkit ${harnessUsage}
  orgkit ${prepareChecksUsage}
  orgkit ${combineChecksUsage}
  orgkit ${installBlueprintUsage}
  orgkit ${activationUsage}
  orgkit mirror <listing.json> <new-directory> --policy <approved> [--review <digest>]
  orgkit ${packUsage}
  orgkit ${unpackUsage}
  orgkit ${reviewTransferUsage}
  orgkit ${bindPartUsage}
  orgkit trust <profile.json> <fingerprint> <new-policy> [--policy <existing>] [--token-env <var>] [--snapshot] [--mirror]
  orgkit update-snapshot <listing.json> <new-policy> --policy <existing> [--review <digest>] [--mirror]
  orgkit resign-snapshot <listing.json> <new-directory> --policy <approved> --key <new.private> [--review <digest>]
  orgkit rotate-publisher <listing.json> <fingerprint> <new-policy> --policy <existing> [--until <utc>] [--mirror] [--review <digest>]
  orgkit revoke <file.json> <new-policy> --policy <existing> [--review <digest>]
  orgkit record-revocations <notice.json> <absolute-file> --policy <file> [--previous-key <fingerprint>] [--review <digest>]
  orgkit check-revocations --policy <file>    inspect ORGKIT_REVOCATIONS against this policy
  orgkit bundle <name> <version> <build-dir> <registry> --key <private.key> --provenance <file>
  orgkit install <component@version> <adapter@version> <staging> --policy <file> [--review <hash>] [--replace]
  orgkit backup <stores.json> <new-directory>
  orgkit restore <snapshot> <new-directory> --review <backup-digest>
  orgkit worker <config.json>              run approved adapters on a separate host
  orgkit hub <config.json> [--standby]     run authenticated projects or await local failover
  orgkit init-stack <dir> [--port 4320]    generate registry, worker and Hub configs
  orgkit team <dir> [--port 4320]          start the local three-service demo
  orgkit api <operation> [body.json] --url <hub> --project <id> [--token-env <var>]
  orgkit mcp --url <hub> --project <id> [--token-env <var>]  start agent bridge
  orgkit publish <manifest> <dir-or-url> --key <private.key> [--token-env <var>]
  orgkit prepare <blueprint> [--save <new-file>]    prepare a reusable release for publish --review
  orgkit ${designUsage}
  orgkit review-update <draft.json> <updates.json> --policy <candidate> [--before-policy <initial>] [--pin] [--save <new-draft.json> --review <digest>]
  orgkit adapter <name> <version> <file> <dir-or-url> --key <private.key> [--token-env <var>]
  orgkit fetch-adapter <name@version> <new-file>     stage verified code for review
  orgkit catalog [search]                  verified packages and capabilities
  orgkit recommend <requirements.json> [--save <new-dir>]   compare reviewed implementations
  orgkit plan <blueprint>                  resolve, validate and preview
  orgkit model <blueprint>                 export the planned architecture as JSON-LD
  orgkit lock <blueprint> <lock.json>      pin root, releases and adapters
  orgkit apply <blueprint> [--prune]       reconcile, optionally remove old resources
  orgkit status                            probe resources
  orgkit actions                           discover authorized actions and schemas
  orgkit events [cursor]                   read the next page of deployment events
  orgkit invoke <id> <port> <action> <input.json>
  orgkit destroy --yes                     decommission in reverse order

Options: --policy <file> (default .orgkit/policy.json)
         --state <dir>   (default deployment/ beside policy)
         --input <file>  root inputs for plan, lock, apply
         --locked <file> require a matching lock on plan or apply
         --expect-blueprint <sha256> require an exact pinned blueprint for plan, lock or apply
         --review <hash> identify a reviewed plan, installation, update or release statement
         --approve <hash> return Hub activation settings for a matching review-activation report
         --reviewer <fingerprint> trusted reviewer's SHA-256 fingerprint in lowercase hex
         --catalog-only intake design packages or verify evidence without checking installed providers
         --part review or transfer a reusable blueprint that expects bindings from its parent
`
const updateDocument = (file) => checkedDocument(file, 'Update document')
const behaviorDocument = (file) => checkedDocument(file, 'Behavior document')

async function startStudio(options) {
  const server = await serve(options)
  console.log('OrgKit Studio is running at http://127.0.0.1:' + server.address().port)
}

async function transferFile(file, sha256) {
  const { transferLimit } = await import('../core/transfer.js')
  try {
    const bytes = await bounded(createReadStream(file), transferLimit)
    return { bytes, sha256 }
  } catch {
    throw Error('Could not read the transfer file within the 32 MiB limit.')
  }
}

function validContracts(contracts = []) {
  const ports = new Set()
  return (
    contracts.length <= 100 &&
    contracts.every((entry) => {
      const [port, ref, extra] = entry.split('=')
      if (
        extra !== undefined ||
        !/^[a-z][a-z0-9-]{0,47}$/.test(port) ||
        !exactRelease.test(ref) ||
        ports.has(port)
      )
        return false
      ports.add(port)
      return true
    })
  )
}

function releaseArguments(cmd, args, options, unique) {
  const required = cmd === 'endorse' ? ['key', 'review'] : ['policy', 'releases']
  if (cmd === 'exercise') required.push('state')
  if (cmd === 'evidence') required.push('public-key', 'reviewer')
  const allowed = new Set(required)
  if (cmd !== 'endorse') allowed.add('input')
  if (cmd === 'evidence') allowed.add('catalog-only')
  const arity = cmd === 'endorse' ? 1 : cmd === 'exercise' ? 2 : 3
  const argument = (value) => typeof value === 'string' && value.length && !value.startsWith('-')
  ensure(
    unique &&
      args.length === arity &&
      args.every(argument) &&
      required.every((key) => Object.hasOwn(options, key)) &&
      Object.entries(options).every(
        ([key, value]) => allowed.has(key) && (key === 'catalog-only' || argument(value)),
      ) &&
      [options.review, options.reviewer].every(
        (digest) => digest === undefined || /^[a-f0-9]{64}$/.test(digest),
      ),
    'Use ' + releaseUsage[cmd],
  )
}

async function main() {
  const {
    values: v,
    positionals,
    tokens,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      ...Object.fromEntries(
        [
          'port',
          'key',
          'public-key',
          'previous-key',
          'policy',
          'before-policy',
          'transfer-policy',
          'before-sha256',
          'expect-blueprint',
          'state',
          'input',
          'locked',
          'review',
          'approve',
          'releases',
          'test-releases',
          'checks',
          'reviewer',
          'until',
          'from',
          'language',
          'provenance',
          'token-env',
          'url',
          'project',
          'cases',
          'indexes',
          'anchors',
          'suites',
          'as',
          'listing',
          'save',
          'offset',
          'sha256',
        ].map((k) => [k, { type: 'string' }]),
      ),
      yes: { type: 'boolean' },
      pin: { type: 'boolean' },
      'catalog-only': { type: 'boolean' },
      'by-output': { type: 'boolean' },
      part: { type: 'boolean' },
      'require-complete': { type: 'boolean' },
      template: { type: 'boolean' },
      'without-evidence': { type: 'boolean' },
      adapter: { type: 'string', multiple: true },
      contract: { type: 'string', multiple: true },
      include: { type: 'string', multiple: true },
      detailed: { type: 'boolean' },
      snapshot: { type: 'boolean' },
      mirror: { type: 'boolean' },
      replace: { type: 'boolean' },
      prune: { type: 'boolean' },
      standby: { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const [cmd, a, b, c, d] = positionals
  const expected = v['expect-blueprint']
  const optionNames = tokens.filter((t) => t.kind === 'option').map((t) => t.name)
  const uniqueExcept = (repeatable) => {
    const names = optionNames.filter((name) => name !== repeatable)
    return names.length === new Set(names).size
  }
  const uniqueOptions = uniqueExcept()
  const path = (value) => typeof value === 'string' && value.trim() && !value.startsWith('-')
  const localPath = (value) => path(value) && !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(value)
  const preparingChecks = cmd === 'prepare-checks'
  const batchChecks = preparingChecks || cmd === 'combine-checks'
  if (
    Object.hasOwn(installationUsage, cmd) &&
    v.help &&
    uniqueOptions &&
    positionals.length === 1 &&
    Object.keys(v).length === 1
  ) {
    console.log('orgkit ' + installationUsage[cmd])
    if (cmd === 'migration-route')
      console.log(
        'Print one proposed migrationRoutes entry from a verified catalog. No grants, deployment checks or adapter execution.',
      )
    if (cmd === 'intake')
      console.log(
        'Use --catalog-only for 1 to 32 distinct exact Capability, Component or Blueprint releases.\n' +
          'In either mode, --suites selects 1 to 8 distinct Blueprint releases by exact version, separated by commas without spaces.\n' +
          'Use --by-output with --suites to bind the same test cases to individual component outputs for a contract.\n' +
          'Review the preview, then repeat with --review and its digest. Catalog-only mode omits adapters and draft generation.',
      )
    if (cmd === 'design')
      console.log(
        'Pin a blueprint without execution grants. Use --part to review bindings its parent must supply.\n' +
          'Use --save to write the pinned manifest to a new file.',
      )
    if (cmd === 'review-transfer')
      console.log(
        'Use operator-approved trust policies and independently confirmed SHA-256 digests.\n' +
          'Inspect a signed blueprint or part, or compare it with the older edition supplied by --from.\n' +
          'Pass the returned digest to --review with --save to write a new draft. No adapters are installed or run.',
      )
    if (cmd === 'pack-blueprint' || cmd === 'unpack-blueprint') {
      console.log(
        'Use --part on both sides for a blueprint that needs parent bindings. Parts carry no adapters.\n' +
          'Review the releases and parent ports, then repeat with --review and its digest.',
      )
      if (cmd === 'pack-blueprint')
        console.log(
          'For each parent port with a version range, supply an exact choice such as --contract head=forge/revision@1.0.0.',
        )
    }
    if (cmd === 'bind-part')
      console.log(
        'Bind a signed part to your local parent blueprint. Use the approved SHA-256 of the part file.\n' +
          'Repeat --include for each exact release the parent needs outside the archive.\n' +
          'Review the combined design, then repeat with --review and its digest to save draft.json and a policy without provider grants.',
      )
    if (cmd === 'find-harnesses')
      console.log(
        'List candidate test blueprints from the local catalog. Use nextOffset with --offset (0 to 1000000) to continue.\n' +
          'Select an exact release to inspect its exports and adapter bindings. Use --test-releases for test bindings.\n' +
          'Repeat with --save and the returned review digest to write the test files. Discovery runs no adapters and verifies no behavior.',
      )
    if (batchChecks)
      console.log(
        (preparingChecks
          ? 'Prepare 1 to 16 distinct test blueprints in the given order. Coverage describes planned tests only.\n'
          : 'Verify and combine 1 to 32 local checklists with signed evidence.\n') +
          'Review the JSON preview, then repeat with --save and the returned --review digest. No adapters run.\n' +
          'With --require-complete, incomplete coverage returns JSON and exits 2 without saving. Invalid input exits 1.',
      )
    if (cmd === 'plan-checks')
      console.log(
        'List required behavior checks from a local catalog without running adapters. Supply --checks to verify signed reports.\n' +
          'Use --require-complete to return the JSON report and exit 2 for incomplete coverage. Invalid input exits 1.\n' +
          'Use --template on its own with the same blueprint, policy and release map to print a checklist to fill in.',
      )
    if (cmd === 'review-activation')
      console.log(
        'Use the same files, stage and evidence choice as install-blueprint. Pass its review digest with --review.\n' +
          'Inspect the proposed rights. When ready is true, repeat with --approve and the new review digest to obtain Hub settings.\n' +
          'Both passes read a local catalog and return JSON without writing files or running adapters.',
      )
    return
  }
  if (cmd === 'review-transfer' || (cmd === 'studio' && v['transfer-policy'] !== undefined)) {
    const studio = cmd === 'studio'
    const allowed = ['transfer-policy', 'before-policy']
    if (studio) allowed.push('port')
    else allowed.push('sha256', 'from', 'before-sha256', 'review', 'save')
    ensure(
      uniqueOptions &&
        Object.keys(v).every((key) => allowed.includes(key)) &&
        localPath(v['transfer-policy']) &&
        (v['before-policy'] === undefined || localPath(v['before-policy'])),
      'Use ' + (studio ? transferStudioUsage : reviewTransferUsage),
    )
    const policies = {
      transferPolicy: resolve(v['transfer-policy']),
      previousTransferPolicy: v['before-policy'] && resolve(v['before-policy']),
    }
    if (studio) {
      const port = v.port ?? '4317'
      ensure(
        positionals.length === 1 && /^[1-9]\d{0,4}$/.test(port) && Number(port) < 65536,
        'Use ' + transferStudioUsage,
      )
      return startStudio({ ...policies, port: Number(port) })
    }
    const hash = (value) => /^[a-f0-9]{64}$/.test(value)
    ensure(
      positionals.length === 2 &&
        localPath(a) &&
        hash(v.sha256) &&
        (v.from === undefined
          ? v['before-sha256'] === undefined && v['before-policy'] === undefined
          : localPath(v.from) && hash(v['before-sha256'])) &&
        (v.save === undefined ? v.review === undefined : localPath(v.save) && hash(v.review)),
      'Use ' + reviewTransferUsage,
    )
    const { reviewEditions } = await import('../core/review-editions.js')
    const candidate = await transferFile(a, v.sha256)
    const previous = v.from && (await transferFile(v.from, v['before-sha256']))
    const result = await reviewEditions(policies, candidate, previous, v.review)
    if (!v.save) return result
    const output = resolve(v.save)
    const bytes = pretty(result.manifest)
    ensure(sha(bytes) === result.sha256, 'Transfer draft digest changed')
    try {
      await writeFile(output, bytes, { flag: 'wx', mode: 0o600 })
    } catch {
      throw Error('Cannot save the draft. Choose a new file in a writable directory.')
    }
    return { output, sha256: result.sha256 }
  }
  ensure(
    v['transfer-policy'] === undefined && v['before-sha256'] === undefined,
    'Use --transfer-policy with studio or review-transfer and --before-sha256 with review-transfer',
  )
  if (cmd === 'bind-part') {
    ensure(
      uniqueExcept('include') &&
        Object.keys(v).every((key) => ['policy', 'sha256', 'include', 'review'].includes(key)) &&
        positionals.length === 4 &&
        [a, b, c, v.policy].every(localPath) &&
        /^[a-f0-9]{64}$/.test(v.sha256) &&
        (v.review === undefined || /^[a-f0-9]{64}$/.test(v.review)) &&
        (v.include === undefined || distinctReleases(v.include, 511)),
      'Use ' + bindPartUsage,
    )
    const { bindPart } = await import('../core/bind-part.js')
    return bindPart(v.policy, a, b, c, v.sha256, v.include, v.review)
  }
  ensure(v.include === undefined, 'Use --include only with bind-part')
  if (v.part && (cmd === 'pack-blueprint' || cmd === 'unpack-blueprint')) {
    const packing = cmd === 'pack-blueprint'
    const allowed = ['policy', 'part', 'review', packing ? 'contract' : 'sha256']
    ensure(
      uniqueExcept('contract') &&
        Object.keys(v).every((key) => allowed.includes(key)) &&
        positionals.length === 3 &&
        localPath(v.policy) &&
        localPath(b) &&
        (v.review === undefined || /^[a-f0-9]{64}$/.test(v.review)) &&
        (packing
          ? exactRelease.test(a) && validContracts(v.contract)
          : localPath(a) && /^[a-f0-9]{64}$/.test(v.sha256)),
      'Use ' + installationUsage[cmd],
    )
    const { packPart, unpackPart } = await import('../core/transfer.js')
    return packing
      ? packPart(v.policy, a, b, v.contract, v.review)
      : unpackPart(v.policy, a, b, v.sha256, v.review)
  }
  ensure(v.contract === undefined, 'Use --contract with pack-blueprint --part')
  ensure(
    v.part === undefined || cmd === 'design',
    'Use --part with design, pack-blueprint or unpack-blueprint',
  )
  ensure(v['by-output'] === undefined || cmd === 'intake', 'Use --by-output only with intake --suites')
  ensure(v.suites === undefined || cmd === 'intake', 'Use --suites only with intake')
  if (cmd === 'migration-route') {
    ensure(
      uniqueOptions &&
        Object.keys(v).length === 1 &&
        path(v.policy) &&
        positionals.length === 5 &&
        /^[a-z][a-z0-9-]{0,47}(?:\/[a-z][a-z0-9-]{0,47}){0,23}$/.test(a) &&
        /^[a-z][a-z0-9-]{0,47}$/.test(b) &&
        exactRelease.test(c) &&
        exactRelease.test(d) &&
        c !== d,
      'Use ' + routeUsage,
    )
    const { proposeRoute } = await import('../core/migration-routes.js')
    return proposeRoute(await openCatalog(resolve(v.policy)), a, b, c, d)
  }
  if (cmd === 'find-harnesses') {
    const { validOffset } = await import('../core/harness-candidates.js')
    const selected = b !== undefined
    const allowed = selected
      ? ['policy', 'releases', 'test-releases', 'save', 'review']
      : ['policy', 'releases', 'offset']
    const offset = v.offset === undefined ? undefined : Number(v.offset)
    ensure(
      uniqueOptions &&
        positionals.length === (selected ? 3 : 2) &&
        path(a) &&
        (!selected || exactRelease.test(b)) &&
        v.policy &&
        v.releases &&
        Object.entries(v).every(([key, value]) => allowed.includes(key) && path(value)) &&
        (offset === undefined || (/^(0|[1-9][0-9]*)$/.test(v.offset) && validOffset(offset))) &&
        (v.save === undefined) === (v.review === undefined) &&
        (v.review === undefined || /^[a-f0-9]{64}$/.test(v.review)),
      'Use ' + harnessUsage,
    )
    const { findHarnesses } = await import('../core/harnesses.js')
    return findHarnesses({
      root: a,
      ref: b,
      policy: v.policy,
      releases: v.releases,
      offset,
      testReleases: v['test-releases'],
      save: v.save,
      review: v.review,
    })
  }
  if (batchChecks) {
    const items = positionals.slice(2)
    const allowed = ['policy', 'releases', 'save', 'review']
    if (preparingChecks) allowed.push('test-releases')
    ensure(
      uniqueOptions &&
        path(a) &&
        items.length >= 1 &&
        (preparingChecks
          ? items.length <= 16 &&
            new Set(items).size === items.length &&
            items.every((ref) => exactRelease.test(ref))
          : items.length <= 32 &&
            items.every((file) => path(file) && !/^[a-z][a-z0-9+.-]+:\/\//i.test(file))) &&
        v.policy &&
        v.releases &&
        Object.entries(v).every(
          ([key, value]) => key === 'require-complete' || (allowed.includes(key) && path(value)),
        ) &&
        (v.save === undefined) === (v.review === undefined) &&
        (v.review === undefined || /^[a-f0-9]{64}$/.test(v.review)),
      'Use ' + installationUsage[cmd],
    )
    const options = {
      root: a,
      policy: v.policy,
      releases: v.releases,
      save: v.save,
      review: v.review,
      requireComplete: v['require-complete'] === true,
    }
    const { prepareChecks, combineChecks } = await import('../core/checks-batch.js')
    const report = preparingChecks
      ? await prepareChecks({ ...options, refs: items, testReleases: v['test-releases'] })
      : await combineChecks({ ...options, checks: items })
    if (options.requireComplete && !report.complete) process.exitCode = 2
    return report
  }
  ensure(
    v['test-releases'] === undefined,
    'Use --test-releases only with find-harnesses or prepare-checks',
  )
  if (cmd === 'plan-checks') {
    const allowed = ['policy', 'releases', 'checks', 'require-complete', 'template']
    ensure(
      uniqueOptions &&
        positionals.length === 2 &&
        path(a) &&
        path(v.policy) &&
        path(v.releases) &&
        (v.checks === undefined || path(v.checks)) &&
        !(v.template && (v.checks !== undefined || v['require-complete'])) &&
        Object.keys(v).every((key) => allowed.includes(key)),
      'Use ' + planChecksUsage,
    )
    const { planChecks } = await import('../core/checklist.js')
    const report = await planChecks({
      root: a,
      policy: v.policy,
      releases: v.releases,
      checks: v.checks,
    })
    if (v.template) {
      const { checkTemplate } = await import('../core/check-template.js')
      return checkTemplate(report)
    }
    if (v['require-complete'] && !report.complete) process.exitCode = 2
    return report
  }
  ensure(v.template === undefined, 'Use --template only with plan-checks')
  ensure(
    v['require-complete'] === undefined,
    'Use --require-complete only with plan-checks, prepare-checks or combine-checks',
  )
  const activation = cmd === 'review-activation'
  ensure(v.approve === undefined || activation, 'Use --approve only with review-activation')
  if (cmd === 'install-blueprint' || activation) {
    const allowed = ['policy', 'releases', 'checks', 'review', 'approve']
    const withoutEvidence = v['without-evidence'] === true
    ensure(
      uniqueOptions &&
        positionals.length === (activation ? 4 : 3) &&
        positionals.slice(1).every(path) &&
        (!activation || v.review !== undefined) &&
        v.policy &&
        v.releases &&
        (v.checks !== undefined) !== withoutEvidence &&
        Object.entries(v).every(
          ([key, value]) => key === 'without-evidence' || (allowed.includes(key) && path(value)),
        ) &&
        [v.review, v.approve].every((digest) => digest === undefined || /^[a-f0-9]{64}$/.test(digest)),
      'Use ' + installationUsage[cmd],
    )
    const request = {
      root: a,
      destination: b,
      policy: v.policy,
      releases: v.releases,
      checks: v.checks,
      withoutEvidence,
      review: v.review,
    }
    if (activation) {
      const { reviewActivation } = await import('../core/activation.js')
      return reviewActivation({ ...request, candidate: c, approve: v.approve })
    }
    const { installBlueprint } = await import('../core/install-blueprint.js')
    return installBlueprint(request)
  }
  ensure(
    v.checks === undefined && v['without-evidence'] === undefined,
    'Use --checks with install-blueprint, review-activation or plan-checks. Use --without-evidence with install-blueprint or review-activation',
  )
  if (cmd === 'intake') {
    const catalogOnly = v['catalog-only'] === true
    const byOutput = v['by-output'] === true
    const roots = positionals.slice(1, -1)
    const suites = v.suites?.split(',')
    const destination = positionals.at(-1)
    const allowed = ['indexes', 'anchors', 'policy', 'suites', 'review']
    if (!catalogOnly) allowed.push('releases', 'as')
    const file = catalogOnly ? localPath : path
    ensure(
      uniqueOptions &&
        distinctReleases(roots, catalogOnly ? 32 : 1) &&
        (suites === undefined ? !byOutput : distinctReleases(suites, 8)) &&
        (v.as === undefined || exactRelease.test(v.as)) &&
        file(destination) &&
        v.indexes &&
        (v.anchors === undefined) !== (v.policy === undefined) &&
        Object.entries(v).every(
          ([key, value]) =>
            key === 'catalog-only' || key === 'by-output' || (allowed.includes(key) && file(value)),
        ) &&
        (v.review === undefined || /^[a-f0-9]{64}$/.test(v.review)),
      'Use ' + intakeUsage,
    )
    const { intake } = await import('../core/intake.js')
    return intake({
      ...(catalogOnly ? { roots, catalogOnly } : { root: a, releases: v.releases, as: v.as }),
      ...(suites && { suites }),
      ...(byOutput && { byOutput }),
      destination,
      indexes: v.indexes,
      anchors: v.anchors,
      policy: v.policy,
      review: v.review,
    })
  }
  ensure(v.anchors === undefined, 'Use --anchors with intake')
  ensure(v.as === undefined, 'Use --as with intake')
  ensure(v.offset === undefined || cmd === 'search', 'Use --offset with search or find-harnesses')
  const releases = v.releases !== undefined
  ensure(
    !releases || ['exercise', 'review-statement', 'evidence'].includes(cmd),
    'Use --releases with intake, plan-checks, find-harnesses, prepare-checks, combine-checks, install-blueprint, review-activation, exercise, review-statement or evidence',
  )
  ensure(
    (v.reviewer === undefined && !v['catalog-only']) || (cmd === 'evidence' && releases),
    'Use --reviewer with evidence --releases. Use --catalog-only with intake or evidence --releases',
  )
  if (releases || cmd === 'review-statement' || (cmd === 'endorse' && v.review !== undefined))
    releaseArguments(cmd, positionals.slice(1), v, uniqueOptions)
  ensure(
    expected === undefined ||
      (['plan', 'apply', 'lock'].includes(cmd) && /^[a-f0-9]{64}$/.test(expected) && uniqueOptions),
    'Use --expect-blueprint once with a lowercase SHA-256 digest on plan, apply or lock',
  )
  ensure(v.pin === undefined || cmd === 'review-update', 'Use --pin with review-update')
  if (cmd === 'review-update') {
    const options = ['policy', 'before-policy', 'save', 'review']
    ensure(
      a &&
        b &&
        c === undefined &&
        v.policy &&
        Object.keys(v).every(
          (key) => key === 'pin' || (options.includes(key) && v[key] && !v[key].startsWith('-')),
        ) &&
        uniqueOptions &&
        (v.save === undefined) === (v.review === undefined),
      'Use review-update <draft.json> <updates.json> --policy <candidate> [--before-policy <initial>] [--pin] [--save <new-draft.json> --review <digest>]',
    )
    const { reviewUpdate, stagedUpdate } = await import('../core/update.js')
    const root = await updateDocument(a)
    const updates = await updateDocument(b)
    const catalog = await openCatalog(resolve(v.policy))
    const prior = v['before-policy'] ? await openCatalog(resolve(v['before-policy'])) : catalog
    const report = reviewUpdate(catalog, { root, updates, ...(v.pin && { pin: true }) }, prior)
    if (!v.save) return report
    ensure(v.review === report.review, 'Update review changed')
    const draft = stagedUpdate(root, report)
    const output = resolve(v.save)
    await writeFile(output, pretty(draft), { flag: 'wx', mode: 0o600 })
    return { ...report, output }
  }
  ensure(
    v['before-policy'] === undefined,
    'Use --before-policy with review-update, review-transfer or studio --transfer-policy',
  )
  if (cmd === 'design') {
    const file = v.part ? localPath : path
    ensure(
      uniqueOptions &&
        positionals.length === 2 &&
        file(a) &&
        (!v.part || v.policy !== undefined) &&
        Object.entries(v).every(
          ([key, value]) => key === 'part' || (['policy', 'save'].includes(key) && file(value)),
        ),
      'Use ' + designUsage,
    )
    const { designBlueprint } = await import('../core/closure.js')
    const root = v.part ? await checkedDocument(a, 'Blueprint part') : await read(a)
    const catalog = await openCatalog(resolve(v.policy || '.orgkit/policy.json'))
    const result = designBlueprint(catalog, v.part ? { root, part: true } : { root })
    if (v.save !== undefined)
      await writeFile(v.save, pretty(result.manifest), { flag: 'wx', mode: 0o600 })
    return result
  }
  if (v.version) {
    ensure(!cmd, 'Use --version on its own')
    console.log(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version)
    return
  }
  if (!cmd || v.help || cmd === 'help') {
    console.log(help)
    return
  }
  ensure(
    !v.mirror || ['trust', 'update-snapshot', 'rotate-publisher'].includes(cmd),
    'Use --mirror with trust or update-snapshot or rotate-publisher',
  )
  ensure(v.until === undefined || cmd === 'rotate-publisher', 'Use --until with rotate-publisher')
  ensure(v.from === undefined || cmd === 'starter', 'Use --from with starter or review-transfer')
  ensure(
    v.language === undefined || (cmd === 'starter' && a === 'adapter'),
    'Use --language only with starter adapter',
  )
  ensure(
    v['previous-key'] === undefined || cmd === 'record-revocations',
    'Use --previous-key with record-revocations',
  )
  ensure(v.adapter === undefined || cmd === 'pack-blueprint', 'Use --adapter with pack-blueprint')
  ensure(
    v.sha256 === undefined || cmd === 'unpack-blueprint',
    'Use --sha256 with unpack-blueprint, bind-part or review-transfer',
  )
  switch (cmd) {
    case 'pack-blueprint': {
      ensure(
        a && b && !c && v.policy,
        'Use pack-blueprint <blueprint@version> <new-file> --policy <file>',
      )
      const { packBlueprint } = await import('../core/transfer.js')
      return packBlueprint(v.policy, a, b, v.adapter, v.review)
    }
    case 'unpack-blueprint': {
      ensure(
        a && b && !c && v.policy && v.sha256,
        'Use unpack-blueprint <transfer.json> <new-directory> --policy <file> --sha256 <digest>',
      )
      const { unpackBlueprint } = await import('../core/transfer.js')
      return unpackBlueprint(v.policy, a, b, v.sha256, v.review)
    }
    case 'pin': {
      const grant = (await loadPolicy(v.policy)).providers[a]
      ensure(grant && grant.runner !== 'remote', 'Choose a local worker provider')
      return { provider: a, workerPin: executionPin(grant) }
    }
    case 'profile':
      return profile(v.policy, a, v.key, v.detailed)
    case 'search':
      ensure(!!v.listing === !!v.save, 'Use --listing and --save together')
      return search(
        a,
        b,
        Number(v.offset || 0),
        v.listing ? { listing: v.listing, file: v.save } : undefined,
      )
    case 'market': {
      const server = await market(a)
      console.log('OrgKit market listening on port ' + server.address().port + ' at /v1/profiles')
      return
    }
    case 'discover':
      return discover(a, b)
    case 'mirror':
      ensure(a && b && v.policy, 'Use mirror <listing.json> <new-directory> --policy <approved>')
      return mirror(v.policy, a, b, v.review)
    case 'trust':
      return trust(a, b, c, v.policy, v['token-env'], v.snapshot, v.mirror)
    case 'update-snapshot':
      return updateSnapshot(v.policy, a, b, v.review, v.mirror)
    case 'resign-snapshot': {
      ensure(
        a && b && v.policy && v.key && !c,
        'Use resign-snapshot <listing.json> <new-directory> --policy <approved> --key <new.private>',
      )
      const { resign } = await import('../core/resign.js')
      return resign(v.policy, a, b, v.key, v.review)
    }
    case 'rotate-publisher': {
      ensure(
        a && b && c && v.policy && !d,
        'Use rotate-publisher <listing.json> <fingerprint> <new-policy> --policy <existing>',
      )
      const { rotatePublisher } = await import('../core/rotation.js')
      return rotatePublisher(v.policy, a, b, c, { until: v.until, mirror: v.mirror, review: v.review })
    }
    case 'record-revocations':
      ensure(
        a && b && !c && v.policy,
        'Use record-revocations <notice.json> <absolute-file> --policy <file>',
      )
      return recordRevocations(v.policy, a, b, v.review, v['previous-key'])
    case 'check-revocations':
      ensure(!a && v.policy && v.review === undefined, 'Use check-revocations --policy <file>')
      return checkRevocations(v.policy)
    case 'revoke': {
      ensure(a && b && v.policy && !c, 'Use revoke <file.json> <new-policy> --policy <existing>')
      const { revoke } = await import('../core/revocation.js')
      return revoke(v.policy, a, b, v.review)
    }
    case 'bundle':
      return bundle(a, b, c, d, v.key, v['token-env'], v.provenance)
    case 'install':
      return install(v.policy, a, b, c, v.review, v.replace)
    case 'backup':
      return backup(a, b)
    case 'restore':
      return restore(a, b, v.review)
    case 'init-stack':
    case 'team': {
      const { initStack, team } = await import('../core/stack.js')
      return (cmd === 'team' ? team : initStack)(a, Number(v.port || 4320))
    }
    case 'api':
      return client(v.url, v.project, v['token-env'])(a, b ? await read(b) : undefined)
    case 'mcp': {
      const { bridge } = await import('../core/mcp.js')
      await bridge(client(v.url, v.project, v['token-env']), v.project)
      return
    }
    case 'demo':
      return demo(resolve('.orgkit'))
    case 'check':
      return { valid: true, manifest: validateManifest(await read(a)) }
    case 'compare-capabilities': {
      const { compareCapabilities } = await import('../core/evolution.js')
      const report = compareCapabilities(await read(a), await read(b))
      if (['breaking', 'review'].includes(report.impact) || report.version !== 'sufficient')
        process.exitCode = 2
      return report
    }
    case 'keygen':
      return keygen(a)
    case 'create':
      return scaffold(a, b)
    case 'starter': {
      ensure(a && b && c && d === undefined, 'Use starter <kind> <publisher/name> <new-directory>')
      const { starter } = await import('../core/starter.js')
      return starter(a, b, c, v.policy, v.from, v.language)
    }
    case 'review-adapter': {
      ensure(a && !b && v.policy, 'Use review-adapter <dir> --policy <file>')
      const { reviewAdapter } = await import('../core/adapter-starter.js')
      return reviewAdapter(a, v.policy)
    }
    case 'openapi': {
      const { generate } = await import('../core/openapi.js')
      return generate(a, await read(b), c, v.policy)
    }
    case 'hash':
      return { sha256: sha(await readFile(a)) }
    case 'fingerprint':
      ensure(a && b === undefined, 'Use fingerprint <publisher.pub>')
      return { fingerprint: publicFingerprint(await readFile(a)) }
    case 'publish': {
      ensure(a && b && v.key, 'Expected manifest, directory and --key path')
      const { checkReview } = await import('../core/pins.js')
      const manifest = await read(a)
      checkReview(manifest, v.review)
      return publish(manifest, b, v.key, v['token-env'])
    }
    case 'adapter':
      return publishAdapter(a, b, c, d, v.key, v['token-env'])
    case 'fetch-adapter':
      return fetchAdapter(v.policy || '.orgkit/policy.json', a, b)
    case 'hub': {
      const { hub } = await import('../core/hub.js')
      const server = await hub(a, { standby: v.standby })
      console.log('OrgKit Hub listening on port ' + server.address().port)
      return
    }
    case 'worker':
    case 'registry': {
      const server = await (cmd === 'worker' ? worker(a) : registry(a))
      console.log('OrgKit ' + cmd + ' listening on port ' + server.address().port)
      return
    }
  }
  const policy = resolve(v.policy || '.orgkit/policy.json')
  if (cmd === 'connection-pins') {
    ensure(
      a === undefined && v.policy && Object.keys(v).length === 1,
      'Use connection-pins --policy <file>',
    )
    const { connectionPins } = await import('../core/connections.js')
    return connectionPins(dirname(policy), await loadPolicy(policy))
  }
  if (Object.hasOwn(releaseUsage, cmd)) {
    const { exercise, evidence, endorse, reviewStatement } = await import('../core/behavior.js')
    if (cmd === 'endorse') return endorse(await behaviorDocument(a), v.key, v.review)
    const document = releases ? behaviorDocument : read
    const options = {
      policy,
      root: await document(cmd === 'exercise' ? a : b),
      port: cmd === 'exercise' ? b : c,
      fixtures: v.input ? await document(v.input) : {},
      directory: v.state,
    }
    if (releases) {
      const bindings = await behaviorDocument(v.releases)
      ensure(
        bindings && typeof bindings === 'object' && !Array.isArray(bindings),
        'Expected release bindings object',
      )
      options.releases = bindings
      if (cmd === 'evidence') {
        options.reviewer = v.reviewer
        options.catalogOnly = v['catalog-only'] === true
      }
    }
    if (cmd === 'exercise') return exercise(options)
    const report = await behaviorDocument(a)
    if (cmd === 'review-statement') return reviewStatement(report, options)
    return evidence(report, v['public-key'], options)
  }
  if (cmd === 'recommend') {
    const { recommend } = await import('../core/recommend.js')
    const request = await read(a)
    const catalog = await openCatalog(policy)
    const result = await recommend(catalog, request)
    if (!result.solutions.length) process.exitCode = 2
    else if (v.save) {
      await mkdir(v.save, { mode: 0o700 })
      await write(resolve(v.save, 'requirements.json'), request)
      await write(resolve(v.save, 'comparison.json'), result)
      const { root, lock } = result.solutions[0]
      await write(resolve(v.save, 'blueprint.json'), root)
      await write(resolve(v.save, 'selection.lock.json'), lock)
    }
    return result
  }
  if (cmd === 'verify') {
    const { verify } = await import('../core/conformance.js')
    return verify({
      policy,
      root: await read(a),
      directory: v.state,
      inputs: v.input ? await read(v.input) : {},
      cases: v.cases ? await read(v.cases) : [],
    })
  }
  const base = dirname(policy)
  const state = v.state || resolve(base, 'deployment')
  if (cmd === 'studio') {
    if (!v.policy) await demo(base)
    const port = Number(v.port || 4317)
    ensure(Number.isInteger(port) && port > 0 && port < 65536, 'Invalid port')
    return startStudio({
      policy,
      state,
      root: a || resolve(examples, 'onboarding.json'),
      port,
      indexes: v.indexes,
    })
  }
  if (cmd === 'destroy' || cmd === 'status' || cmd === 'events') {
    const engine = runtime({ base, policy: await loadPolicy(policy) }, state)
    if (cmd === 'events') return engine.events(Number(a || 0))
    if (cmd === 'destroy') {
      ensure(v.yes, 'Confirm destroy with --yes')
      return engine.destroy()
    }
    const status = await engine.status()
    if (status.some((r) => !r.healthy)) process.exitCode = 2
    return status
  }
  ensure(
    ['catalog', 'plan', 'apply', 'lock', 'invoke', 'actions', 'model', 'prepare'].includes(cmd),
    'Unknown command. Run orgkit --help',
  )
  let reviewedRoot
  if (expected !== undefined) {
    const { dependencies } = await import('../core/pins.js')
    reviewedRoot = await updateDocument(a)
    ensure(sha(pretty(reviewedRoot)) === expected, 'Blueprint digest differs from --expect-blueprint')
    ensure(
      reviewedRoot?.kind === 'Blueprint' && dependencies(reviewedRoot),
      'Expected a blueprint with dependency pins',
    )
  }
  const locked = v.locked ? await read(v.locked) : undefined
  const cache = resolve(state, 'verified')
  const catalog = await openCatalog(policy, locked, cache)
  if (cmd === 'catalog')
    return [...catalog.packages.values()].filter(
      (p) => !a || JSON.stringify(p.manifest).toLowerCase().includes(a.toLowerCase()),
    )
  const engine = runtime(catalog, state)
  if (cmd === 'actions') return engine.actions()
  if (cmd === 'invoke') return engine.invoke(a, b, c, await read(d))
  const root = reviewedRoot ?? (await read(a))
  const plan = await compose(catalog, root, v.input ? await read(v.input) : {}, locked)
  if (cmd === 'prepare') {
    const { prepareRelease } = await import('../core/pins.js')
    const result = prepareRelease(catalog, root, plan)
    if (v.save) await writeFile(v.save, pretty(result.manifest), { flag: 'wx', mode: 0o600 })
    return result
  }
  if (cmd === 'model') {
    const { operatingModel } = await import('../core/semantics.js')
    return operatingModel(catalog, root, plan)
  }
  if (cmd === 'lock') {
    ensure(b, 'Specify lock output path')
    await cacheSelections(catalog, plan.lock, cache)
    await write(b, plan.lock)
    return plan.lock
  }
  if (cmd === 'plan') return engine.plan(plan)
  return engine.apply(plan, { prune: v.prune, review: v.review })
}
try {
  const result = await main()
  if (result !== undefined) process.stdout.write(pretty(result))
} catch (e) {
  console.error('OrgKit: ' + e.message)
  process.exitCode = 1
}
