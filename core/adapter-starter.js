import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import { z } from 'zod'
import { bounded } from './http.js'
import { digest, ensure, inspect, MAX_BYTES, parse, pretty, sha } from './io.js'
import { openCatalog, resolver } from './registry.js'
import { validateManifest } from './schema.js'
import { adapterFiles } from './adapter-files.js'

const hex = z.string().regex(/^[0-9a-f]{64}$/)
const request = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/),
  language: z.enum(['node', 'python']),
  from: z.string().min(1).max(128),
  sha256: hex,
  signer: hex,
})

function guide(component, source, language, contracts) {
  const ext = language === 'node' ? 'mjs' : 'py'
  const lines = [
    '# ' + component.name,
    '',
    'This is an unimplemented adapter project. The entry point dispatches only declared actions.',
    'No action, secret, network destination or deployment permission has been granted.',
    '',
    '## Verified reference',
    '',
    '- Source `' + source.ref + '`',
    '- Publisher fingerprint `' + source.signer + '`',
    '- Manifest SHA-256 `' + source.sha256 + '`',
    '',
    'Read `contracts.json` for the selected schemas, action effects, events and any behavior vectors.',
    'Review the source license, data ownership, defaults and port semantics before sharing your work.',
    'The reference file is local documentation. Recheck the source with a trusted operator policy.',
    '',
    '## Ports',
    '',
  ]
  for (const [slot, input] of Object.entries(contracts.requires))
    lines.push('- Input `' + slot + '` needs `' + input.request + '`. Inspected `' + input.ref + '`.')
  for (const [port, output] of Object.entries(contracts.provides)) {
    const cap = contracts.definitions[output.ref]
    lines.push('- Output `' + port + '` provides `' + output.ref + '`.')
    for (const [action, op] of Object.entries(cap.actions || {}))
      lines.push('  - Action `' + port + '.' + action + '` (' + (op.effect || 'unclassified') + ')')
    for (const event of Object.keys(cap.events || {}))
      lines.push('  - Event `' + port + '.' + event + '`')
  }
  lines.push(
    '',
    '## Implement and test',
    '',
    '1. Edit `adapter/handlers.' + ext + '`. Keep the SDK and license with your implementation.',
    '2. Read configuration from `inputs` and resolved connections from `dependencies` on apply. Return `outputs` for all provided ports and optionally declared `events`. Preserve the same response when replaying an operation ID.',
    '3. Route actions by `port` and `action`. Read the argument from `input` and return the business value directly. Each request runs in a new process. Store owned data in the working directory. Deduplicate writes using the workflow delivery ID.',
    '4. Check health without changing state. Make repeated teardown safe and document which data survives.',
    '5. Enable migration only if the port contract captures the complete transferable state. Implement `snapshot` for export and readback and handle `migration` on apply. Test this separately before requesting permission.',
    '6. Run `orgkit check component.json` and `orgkit review-adapter . --policy OPERATOR_POLICY`. These checks run no adapter code. Test behavior and failure recovery separately with synthetic data.',
    '',
    '## Publish from your repository',
    '',
    'Review the source and commit it. Create a provenance file outside `adapter/` containing `entry` set to `adapter.' +
      ext +
      '` and your actual `source`, `revision`, `builder` and `license` strings.',
    'Keep keys, secrets and local policies out of this project. Replace the uppercase arguments with your registry, protected signing key and provenance paths. Use a separate unused publisher/name for ADAPTER_NAME.',
    '',
    '```sh',
    'orgkit publish component.json REGISTRY --key PRIVATE_KEY',
    'orgkit bundle ADAPTER_NAME 1.0.0 adapter REGISTRY --key PRIVATE_KEY --provenance PROVENANCE',
    '```',
    '',
    'Bundle the complete directory. Signing the entry file alone omits its dependencies.',
    'Have a consumer inspect the staged files, grant the minimum operations, compose a test blueprint and run `verify` and any applicable `exercise` suites in disposable storage before use.',
    '',
  )
  return lines.join('\n')
}

// Both interfaces use the same verified catalog. Publisher-controlled strings
// such as titles, descriptions and defaults never become executable source.
export async function draftAdapter(catalog, data) {
  return generate(catalog, data, true)
}

async function generate(catalog, data, fresh) {
  const parsed = request.safeParse(data)
  ensure(parsed.success, 'Supply a new publisher/name, node or python, exact source, sha256 and signer')
  const { name, language, from, sha256, signer } = parsed.data
  const source = catalog.packages.get(from)
  ensure(source, 'Choose an exact release in the approved catalog')
  ensure(
    source.sha256 === sha256 && source.signer === signer,
    'Source digest or signer changed. Refresh the catalog.',
  )
  const m = source.manifest
  ensure(['Component', 'Capability'].includes(m.kind), 'Choose a Capability or Component release')
  ensure(name !== m.name, 'Choose a new package name')
  if (fresh)
    ensure(
      ![...catalog.packages.values()].some((p) => p.manifest.name === name),
      'Choose a new package name',
    )
  const component = validateManifest({
    apiVersion: 'orgkit/v1',
    kind: 'Component',
    name,
    version: '1.0.0',
    title: name.split('/')[1],
    provider: name,
    ...(m.kind === 'Component' && m.inputs && { inputs: m.inputs }),
    ...(m.kind === 'Component' && m.requires && { requires: m.requires }),
    provides: m.kind === 'Capability' ? { value: from } : m.provides || {},
  })
  const { select } = resolver(catalog)
  const definitions = {}
  let remaining = 4 * MAX_BYTES
  function inspectPorts(ports) {
    return Object.fromEntries(
      Object.entries(ports || {}).map(([slot, request]) => {
        const contract = select(request)
        ensure(contract.kind === 'Capability', 'Expected a Capability for ' + slot)
        const ref = contract.name + '@' + contract.version
        if (!Object.hasOwn(definitions, ref)) {
          remaining -= Buffer.byteLength(pretty(contract))
          ensure(remaining >= 0, 'Adapter project exceeds 4 MiB')
          definitions[ref] = contract
        }
        const { sha256, signer } = catalog.packages.get(ref)
        return [slot, { request, ref, sha256, signer }]
      }),
    )
  }
  const contracts = {
    source: { ref: from, sha256, signer },
    language,
    requires: inspectPorts(component.requires),
    provides: inspectPorts(component.provides),
    definitions,
  }
  const routeNames = (kind) =>
    Object.fromEntries(
      Object.entries(contracts.provides).map(([port, { ref }]) => [
        port,
        Object.keys(definitions[ref][kind] || {}).sort(),
      ]),
    )
  const bundle = await adapterFiles(language, {
    name,
    actions: routeNames('actions'),
    events: routeNames('events'),
  })
  const files = {
    'component.json': pretty(component),
    'contracts.json': pretty(inspect(contracts)),
    'README.md': guide(component, contracts.source, language, contracts),
    '.gitattributes': '* text=auto eol=lf\n/adapter/** -text\n',
    '.gitignore':
      '*.key\n*.secret\n.orgkit/\ndeployment/\n.env\n.env.*\n*.sqlite*\npolicy*.json\n__pycache__/\n*.pyc\n',
    ...Object.fromEntries(Object.entries(bundle).map(([path, content]) => ['adapter/' + path, content])),
  }
  ensure(Buffer.byteLength(files['component.json']) <= MAX_BYTES, 'Starter manifest exceeds 1 MiB')
  ensure(Buffer.byteLength(JSON.stringify(files)) <= 4 * MAX_BYTES, 'Adapter project exceeds 4 MiB')
  return { ...parsed.data, files }
}

export async function startAdapter(name, directory, policy, from, language = 'node') {
  ensure(policy && from, 'Supply --policy and --from with an exact release')
  const catalog = await openCatalog(policy)
  const source = catalog.packages.get(from)
  ensure(source, 'Choose an exact --from publisher/name@version in the approved catalog')
  const { files } = await draftAdapter(catalog, {
    name,
    language,
    from,
    signer: source.signer,
    sha256: source.sha256,
  })
  const folder = resolve(directory)
  await mkdir(folder, { mode: 0o700 })
  await mkdir(resolve(folder, 'adapter'), { mode: 0o700 })
  for (const [path, content] of Object.entries(files))
    await writeFile(resolve(folder, path), content, { flag: 'wx', mode: 0o600 })
  return {
    folder,
    from,
    language,
    manifest: resolve(folder, 'component.json'),
    adapter: resolve(folder, language === 'node' ? 'adapter/adapter.mjs' : 'adapter/adapter.py'),
    contracts: resolve(folder, 'contracts.json'),
  }
}

// Inspect using fixed local paths. Never import, spawn, or resolve paths
// supplied by the draft. The review intentionally allows editing the handlers.
async function localFile(folder, path, limit = MAX_BYTES) {
  const file = resolve(folder, path)
  const stat = await lstat(file)
  ensure(
    stat.isFile() && stat.nlink === 1 && stat.size <= limit,
    'Expected one bounded regular file for ' + path,
  )
  return bounded(createReadStream(file), limit)
}

export async function reviewAdapter(directory, policy) {
  const folder = resolve(directory)
  const root = resolve(folder, 'adapter')
  for (const dir of [folder, root])
    ensure((await lstat(dir)).isDirectory(), 'Expected separate adapter project directories')
  const m = validateManifest(parse(await localFile(folder, 'component.json'), 'Component'))
  ensure(
    m.kind === 'Component' && m.provider === m.name,
    'Expected a component with its own provider name',
  )
  const contracts = parse(await localFile(folder, 'contracts.json', 4 * MAX_BYTES), 'Adapter contracts')
  const { source, language } = contracts || {}
  ensure(source?.ref && source?.sha256 && source?.signer, 'Missing adapter source')
  const catalog = await openCatalog(policy)
  const { files } = await generate(
    catalog,
    { name: m.name, language, from: source.ref, sha256: source.sha256, signer: source.signer },
    false,
  )
  const expected = JSON.parse(files['component.json'])
  const sourceKind = catalog.packages.get(source.ref).manifest.kind
  const fields =
    sourceKind === 'Capability' ? ['requires', 'provides'] : ['inputs', 'requires', 'provides']
  for (const field of fields)
    ensure(isDeepStrictEqual(m[field], expected[field]), 'Component interface changed at ' + field)
  ensure(
    isDeepStrictEqual(contracts, JSON.parse(files['contracts.json'])),
    'Contracts or selected releases changed. Regenerate in a new directory.',
  )
  const component = m.name + '@' + m.version
  ensure(Buffer.byteLength(pretty(m)) <= MAX_BYTES, 'Component exceeds 1 MiB')
  const componentDigest = sha(pretty(m))
  ensure(
    !catalog.policy.sources[m.name.split('/')[0]]?.revoked?.includes(componentDigest),
    'Revoked component release',
  )
  const published = catalog.packages.get(component)
  ensure(!published || published.sha256 === componentDigest, 'Existing release differs from draft')
  const paths = Object.keys(files)
    .filter((f) => f.startsWith('adapter/'))
    .map((f) => f.slice(8))
    .sort()
  ensure(isDeepStrictEqual((await readdir(root)).sort(), paths), 'Unexpected or missing adapter files')
  const extension = language === 'node' ? 'mjs' : 'py'
  const handlers = 'handlers.' + extension
  const entries = []
  let handlerChanged = false
  let encodedBytes = 0
  for (const path of paths) {
    const bytes = await localFile(root, path)
    encodedBytes += Math.ceil(bytes.length / 3) * 4
    ensure(encodedBytes <= MAX_BYTES, 'Encoded adapter payload exceeds 1 MiB before provenance')
    const same = bytes.equals(Buffer.from(files['adapter/' + path]))
    if (path === handlers) handlerChanged = !same
    else ensure(same, 'Generated adapter file changed: ' + path)
    entries.push([path, sha(bytes)])
  }
  const actions = []
  const events = []
  for (const [port, { ref }] of Object.entries(contracts.provides)) {
    const cap = contracts.definitions[ref]
    for (const [action, op] of Object.entries(cap.actions || {}))
      actions.push({ port, action, contract: ref, effect: op.effect || 'unclassified' })
    for (const event of Object.keys(cap.events || {})) events.push({ port, event, contract: ref })
  }
  return {
    component,
    componentDigest,
    source,
    language,
    entry: 'adapter.' + extension,
    requires: contracts.requires,
    provides: contracts.provides,
    actions,
    events,
    inventory: digest(entries),
    files: entries,
    handlerChanged,
    executed: false,
    providerGrantsAdded: 0,
  }
}
