import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ensure, MAX_BYTES, pretty } from './io.js'
import { openCatalog } from './registry.js'
import { validateManifest } from './schema.js'

// This file stays identical for every contract. Keep registry data out of executable code.
const adapter = `import { readFileSync } from 'node:fs'

const request = JSON.parse(readFileSync(0, 'utf8'))
let result = { ok: false, error: 'Unsupported provider request' }
if (request.apiVersion === 'orgkit/provider-v1') {
  if (request.op === 'apply' && Object.hasOwn(request.inputs || {}, 'value')) {
    // OrgKit checks the configured value before apply and checks the output again.
    result = { ok: true, outputs: { value: request.inputs.value } }
  } else if (request.op === 'status') {
    // This adapter is stateless. A response establishes local process health.
    result = { ok: true, healthy: true }
  } else if (request.op === 'destroy') {
    result = { ok: true }
  }
}
process.stdout.write(JSON.stringify(result))
`

function component(source, ref, name) {
  ensure(source.kind === 'Capability', 'Choose an exact Capability release')
  ensure(
    !Object.keys(source.actions || {}).length && !Object.keys(source.events || {}).length,
    'The local adapter supports values only. Use starter adapter for actions or events.',
  )
  return {
    kind: 'Component',
    provider: name,
    inputs: {
      type: 'object',
      properties: { value: source.schema },
      required: ['value'],
      additionalProperties: false,
    },
    provides: { value: ref },
  }
}

function blueprint(source, ref) {
  ensure(['Component', 'Blueprint'].includes(source.kind), 'Choose a Component or Blueprint release')
  ensure(Object.keys(source.provides || {}).length, 'Choose a source with a port to export')
  ensure(
    !Object.keys(source.moves || {}).length &&
      !Object.values(source.nodes || {}).some((n) => n.transfer),
    'Remove one-time moves and transfers before reuse',
  )
  const node = { use: ref }
  const m = { kind: 'Blueprint', nodes: { source: node }, provides: source.provides }
  m.exports = Object.fromEntries(Object.keys(source.provides).map((key) => [key, 'source.' + key]))
  if (source.requires) {
    m.requires = source.requires
    node.bindings = Object.fromEntries(Object.keys(m.requires).map((key) => [key, '$parent.' + key]))
  }
  if (source.inputs) {
    const properties = source.inputs.properties || {}
    const keys = Object.keys(properties)
    ensure(
      (source.inputs.required || []).every((key) => Object.hasOwn(properties, key)),
      'Source requires an undeclared input',
    )
    // A v1 $input reference must resolve. Expose optional values without defaults
    // as required on this wrapper instead of dropping them or inventing a value.
    const required = new Set(source.inputs.required)
    for (const key of keys) if (!Object.hasOwn(properties[key], 'default')) required.add(key)
    m.inputs = { ...source.inputs, required: [...required] }
    node.inputs = Object.fromEntries(keys.map((key) => [key, { $input: key }]))
  }
  return m
}

function guide(m, file, ref, record) {
  const lines = [
    '# ' + m.name,
    '',
    'Check the draft with `orgkit check ' + file + '`. Review the schema and version before signing.',
    'Keep keys and operator policy outside this directory.',
  ]
  if (record) {
    lines.push(
      '',
      '## Verified source at generation time',
      '',
      '- Release `' + ref + '`',
      '- Manifest SHA-256 `' + record.sha256 + '`',
      '- Publisher fingerprint `' + record.signer + '`',
      '',
      'Use an operator-approved catalog for this release and its dependencies. Check the release digest again before deployment.',
    )
  }
  if (m.kind === 'Capability') {
    lines.push(
      '',
      'Replace the sample nonempty string schema with the value other publishers can rely on.',
    )
  } else if (m.kind === 'Component') {
    lines.push(
      '',
      'The stateless Node adapter returns the configured `value` on the `value` port.',
      'Supply synthetic data that matches `inputs.properties.value`. Inputs and outputs can persist in deployment state.',
      'Health checks cover the local process only. The adapter has no actions, events or external connections.',
      'Sign the component and adapter as separate releases. An operator must review and install the adapter before use.',
    )
  } else {
    lines.push(
      '',
      'The `source` node forwards every declared input. Supply any property without a default, even if optional on the source.',
      'Review copied defaults and all nested providers and workflows before running this blueprint.',
      'Use `orgkit prepare` to pin the resolved dependencies of a deployable root before publication.',
      '',
      '## Exported ports',
      '',
      ...Object.entries(m.provides).map(
        ([key, contract]) => '- `' + key + '` provides `' + contract + '`',
      ),
    )
    if (Object.keys(m.requires || {}).length) {
      lines.push(
        '',
        '## Required parent bindings',
        '',
        'Use this blueprint as a child. A parent blueprint must supply each binding before planning.',
        '',
        ...Object.entries(m.requires).map(
          ([key, contract]) => '- `' + key + '` needs `' + contract + '`',
        ),
      )
    }
  }
  return lines.join('\n') + '\n'
}

export async function starter(kind, name, directory, policy, ref, language) {
  if (kind === 'adapter') {
    ensure(name && directory, 'Supply publisher/name and a new directory')
    const { startAdapter } = await import('./adapter-starter.js')
    return startAdapter(name, directory, policy, ref, language)
  }
  ensure(language === undefined, 'Use --language only with starter adapter')
  ensure(
    ['capability', 'component', 'blueprint'].includes(kind),
    'Choose capability, component, adapter or blueprint',
  )
  ensure(name && directory, 'Supply publisher/name and a new directory')
  const base = { apiVersion: 'orgkit/v1', name, version: '1.0.0', title: name.split('/')[1] }
  let draft, record
  if (kind === 'capability') {
    ensure(ref === undefined, 'A capability starter takes no --from')
    draft = { kind: 'Capability', schema: { type: 'string', minLength: 1 } }
  } else {
    ensure(policy && ref, 'Supply --policy and --from with an exact release')
    const { packages } = await openCatalog(policy)
    record = packages.get(ref)
    ensure(record, 'Choose an exact --from publisher/name@version in the approved catalog')
    ensure(!packages.has(name + '@' + base.version), 'Choose a new package name')
    draft =
      kind === 'component' ? component(record.manifest, ref, name) : blueprint(record.manifest, ref)
  }
  const m = validateManifest({ ...base, ...draft })
  const bytes = pretty(m)
  ensure(Buffer.byteLength(bytes) <= MAX_BYTES, 'Starter manifest exceeds 1 MiB')
  const folder = resolve(directory)
  const file = kind + '.json'
  const files = {
    [file]: bytes,
    'README.md': guide(m, file, ref, record),
    '.gitattributes': '* text=auto eol=lf\nregistries/** -text\n/adapter.mjs -text\n',
    '.gitignore': '*.key\n*.secret\n.orgkit/\ndeployment/\n.env\n.env.*\n*.sqlite*\npolicy*.json\n',
  }
  if (kind === 'component') files['adapter.mjs'] = adapter
  await mkdir(folder, { mode: 0o700 })
  for (const [path, content] of Object.entries(files))
    await writeFile(resolve(folder, path), content, { flag: 'wx', mode: 0o600 })
  return {
    folder,
    manifest: resolve(folder, file),
    ...(record && { from: ref }),
    ...(kind === 'component' && { adapter: resolve(folder, 'adapter.mjs') }),
  }
}
