import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { appendFile, lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { projects } from '../../examples/projects/setup.mjs'
import { launchOffice } from '../../tests/office-stack.js'
import { keygen, publish } from '../../core/registry.js'
import { profile } from '../../core/ecosystem.js'
import { checkReview } from '../../core/pins.js'
import { MAX_BYTES, parse, pretty, read, sha, write } from '../../core/io.js'

assert.equal(process.argv.length, 3, 'Usage: node qualification/handoff/produce.mjs NEW_FILE')
const target = resolve(process.argv[2])
const dir = await mkdtemp(resolve(tmpdir(), 'orgkit-producer-'))
const boot =
  process.env.GITHUB_ACTIONS === 'true'
    ? sha(await readFile('/proc/sys/kernel/random/boot_id'))
    : 'local'
const file = (name) => resolve(dir, name)
const cli = fileURLToPath(new URL('../../bin/orgkit.js', import.meta.url))
const run = promisify(execFile)
const privateData = /PRIVATE KEY|127\.0\.0\.1|workerPin|secretFiles|tokenEnv/

async function pack(version, policy, snapshot) {
  const ref = 'workshop/engineering@' + version
  const output = file(version + '.json')
  const command = [cli, 'pack-blueprint', ref, output, '--policy', policy]
  const options = {
    cwd: dir,
    windowsHide: true,
    timeout: 30000,
    maxBuffer: MAX_BYTES,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: dir, TMPDIR: dir },
  }
  const preview = parse((await run(process.execPath, command, options)).stdout)
  assert.equal(preview.root, ref)
  assert.match(preview.review, /^[a-f0-9]{64}$/)
  await assert.rejects(lstat(output), { code: 'ENOENT' })
  await run(process.execPath, [...command, '--review', preview.review], options)
  const archive = await readFile(output, 'utf8')
  assert.equal(sha(archive), preview.sha256)
  const transfer = parse(archive)
  assert.equal(transfer.apiVersion, 'orgkit/transfer-v1')
  assert.equal(transfer.root, ref)
  assert.deepEqual(transfer.adapters, [])
  assert.equal(transfer.records.length, 8)
  const names = []
  for (const { entry, bytes } of transfer.records) {
    const raw = Buffer.from(bytes, 'base64')
    assert.doesNotMatch(raw.toString(), privateData)
    assert.equal(sha(raw), entry.sha256)
    assert.ok(['Capability', 'Component', 'Blueprint'].includes(parse(raw).kind))
    const name = entry.name + '@' + entry.version
    names.push(name)
    if (name !== ref) assert.equal(entry.sha256, snapshot[name])
  }
  assert.deepEqual(names.sort(), [...Object.keys(snapshot), ref].sort())
  return { sha256: preview.sha256, archive }
}

async function produce({ api, apply }) {
  const author = api('planner', 'engineering')
  const owner = api('operator', 'engineering')
  const { root } = await owner('workspace')
  root.name = 'workshop/engineering'
  const first = await author('prepare', { root })
  const deployed = await apply('engineering', first.manifest)
  assert.equal(deployed.resources.length, 3)
  assert.equal((await owner('status')).filter((r) => r.healthy).length, 3)
  const [review] = await owner('deliveries')
  assert.equal(review.input.commit, deployed.outputs.head.commit)
  assert.equal(review.status, 'waiting')
  await owner('decide', { id: review.id, decision: 'reject' })
  assert.equal((await apply('engineering')).removed.length, 3)

  const keys = await keygen(file('workshop'))
  const registry = file('workshop-registry')
  const policy = file('export.json')
  const selections = first.manifest.metadata['orgkit.dependencies'].selections
  const snapshot = Object.fromEntries(Object.entries(selections).map(([ref, p]) => [ref, p.sha256]))
  assert.equal(Object.keys(snapshot).length, 7)
  const forge = 'lab/publisher'
  await write(policy, {
    sources: {
      forge: { location: forge + '/registries/forge', publicKey: forge + '/keys/forge.pub', snapshot },
      workshop: { location: 'workshop-registry', publicKey: 'workshop.pub' },
    },
    providers: {},
  })
  async function listing(namespace, key) {
    const details = file('details.json')
    await write(details, {
      namespace,
      owner: 'Controlled ' + namespace + ' exercise',
      license: 'MIT',
      source: 'https://github.com/JanWein/OrgKit',
      location: 'https://example.org/' + namespace,
      expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    })
    return profile(policy, details, key, true)
  }
  async function release({ manifest, review }) {
    checkReview(manifest, review)
    await publish(manifest, registry, keys.privateKey)
    return listing('workshop', keys.privateKey)
  }
  const initial = await release(first)
  // Compatible update: expose the Git project code as an optional input with
  // its original default. The operator still owns the repository binding.
  root.version = '1.1.0'
  root.inputs = (await read(new URL('../../examples/projects/catalog/git.json', import.meta.url))).inputs
  root.nodes.repo.inputs = { project: { $input: 'project' } }
  const update = await release(await author('prepare', { root }))
  const contracts = await listing('forge', file(forge + '/keys/forge.key'))
  // Both versions are available when packing. Each archive must carry only
  // its selected root and seven dependencies, with no executable adapters.
  const firstPack = await pack('1.0.0', policy, snapshot)
  const nextPack = await pack('1.1.0', policy, snapshot)
  return { boot, contracts, initial, update, firstPack, nextPack }
}

try {
  const stack = await launchOffice(file('lab'), undefined, projects)
  let handoff
  try {
    handoff = await produce(stack)
  } finally {
    await stack.close()
  }
  const bytes = Buffer.from(pretty(handoff))
  assert.ok(bytes.length <= MAX_BYTES)
  assert.doesNotMatch(bytes.toString(), privateData)
  const anchor = sha(bytes)
  await writeFile(target, bytes, { flag: 'wx' })
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'anchor=' + anchor + '\n')
  console.log(JSON.stringify({ anchor, archives: 2, recordsPerArchive: 8, producerResources: 3 }))
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
