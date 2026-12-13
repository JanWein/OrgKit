import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { sign } from 'node:crypto'
import { digest, read, write } from '../core/io.js'
import { keygen, openCatalog, publish } from '../core/registry.js'
import { profile, mirror, trust, inspectProfile, install, updateSnapshot } from '../core/ecosystem.js'
import { scaffold } from '../core/setup.js'
import { publishAdapter } from '../core/distribution.js'
import { compose } from '../core/compose.js'
import { runtime } from '../core/runtime.js'
import { scratch } from './support.js'

async function local(t) {
  const base = await scratch(t)
  const { folder, policy } = await scaffold('guild/note', resolve(base, 'origin'))
  const file = (name) => resolve(base, name)
  const key = resolve(folder, 'keys/guild.key')
  const store = resolve(folder, 'registries/guild')
  await publishAdapter('guild/code', '1.0.0', resolve(folder, 'adapter.mjs'), store, key)
  const details = file('details.json')
  let contacted = 0
  const trap = createServer((req, res) => {
    contacted++
    res.writeHead(500).end()
  })
  trap.listen(0, '127.0.0.1')
  await once(trap, 'listening')
  t.after(() => new Promise((done) => trap.close(done)))
  await write(details, {
    namespace: 'guild',
    source: 'https://example.org/source',
    owner: 'Demo',
    license: 'MIT',
    location: 'http://127.0.0.1:' + trap.address().port + '/guild',
    expires: '2099-01-01T00:00:00Z',
  })
  const doc = await profile(policy, details, key, true)
  const pin = inspectProfile(doc).fingerprint
  const listing = file('offer.json')
  await write(listing, doc)
  const dir = file('mirror')
  const args = [policy, listing, dir]
  const consumer = file('consumer')
  await mkdir(consumer)
  const trustArgs = [
    file('mirror/listing.json'),
    pin,
    file('consumer/policy.json'),
    undefined,
    undefined,
    false,
    true,
  ]
  return {
    file,
    folder,
    policy,
    store,
    key,
    pin,
    listing,
    doc,
    args,
    dir,
    consumer,
    trustArgs,
    contacted: () => contacted,
  }
}

const cli = async (...args) =>
  JSON.parse(
    (
      await promisify(execFile)(process.execPath, [resolve('bin/orgkit.js'), ...args], {
        windowsHide: true,
      })
    ).stdout,
  )

test('a curated mirror exposes only exact signed files and installs offline without transferring any authority', async (t) => {
  const { file, policy, store, folder, key, pin, listing, doc, dir, trustArgs, contacted } =
    await local(t)
  const index = await read(resolve(store, 'index.json'))
  index.packages[0].privateNote = 'private-field'
  await write(resolve(store, 'index.json'), index)
  await write(listing, { ...doc, privateNote: 'private-field' })
  const p = await read(policy)
  p.sources.other = { location: 'http://127.0.0.1:1/missing', publicKey: 'absent.pub' }
  await write(policy, p)
  const commands = ['mirror', listing, dir, '--policy', policy]
  const preview = await cli(...commands)
  assert.equal(preview.adapters, 1)
  assert.equal(preview.releases.length, 4)
  assert.equal(existsSync(dir), false)
  const newer = { ...(await read(resolve(folder, 'component.json'))), version: '1.1.0' }
  await publish(newer, store, key)
  assert.equal((await cli(...commands, '--review', preview.review)).exported, true)
  assert.deepEqual(
    (await readdir(dir)).sort(),
    ['index.json', 'listing.json', ...doc.data.packages.map((p) => p.sha256 + '.json')].sort(),
  )
  for (const name of await readdir(dir)) {
    assert.doesNotMatch(
      await readFile(resolve(dir, name), 'utf8'),
      /PRIVATE KEY|private-field|secretFiles|tokenEnv/,
    )
  }
  await assert.rejects(mirror(policy, listing, dir, preview.review), /EEXIST/)
  await cli('trust', trustArgs[0], pin, trustArgs[2], '--mirror')
  const config = await read(trustArgs[2])
  assert.deepEqual(config.providers, {})
  assert.equal(config.sources.guild.location, dir)
  assert.equal(Object.keys(config.sources.guild.snapshot).length, 4)
  const root = await read(resolve(folder, 'blueprint.json'))
  await assert.rejects(compose(await openCatalog(trustArgs[2]), root))
  const args = [trustArgs[2], 'guild/note@1.0.0', 'guild/code@1.0.0', file('stage')]
  const stage = await install(...args)
  assert.deepEqual(
    await readFile(file('stage/code/adapter.mjs')),
    await readFile(resolve(folder, 'adapter.mjs')),
  )
  const approved = await install(...args, stage.review)
  const cat = await openCatalog(approved.output)
  const engine = runtime(cat, file('state'))
  const plan = await compose(cat, root)
  assert.equal((await engine.apply(plan)).outputs.value, 'Hello from guild')
  assert.equal((await engine.destroy()).length, 1)
  assert.equal(contacted(), 0)
})

test('a reviewed offline upgrade retains the first mirror for rollback and rechecks the new directory', async (t) => {
  const { args, trustArgs, folder, policy, key, file, store, contacted } = await local(t)
  await mirror(...args, (await mirror(...args)).review)
  const prior = trustArgs[2]
  await write(file('consumer/taken.json'), { example: true })
  const conflict = [...trustArgs]
  conflict[2] = file('consumer/taken.json')
  await assert.rejects(trust(...conflict), /EEXIST/)
  await trust(...trustArgs)
  const addition = await publish(
    { ...(await read(resolve(folder, 'component.json'))), version: '1.1.0' },
    store,
    key,
  )
  const next = await profile(policy, file('details.json'), key, true)
  const updated = file('updated.json')
  await write(updated, next)
  for (const name of ['v2', 'other']) {
    const request = [policy, updated, file(name)]
    await mirror(...request, (await mirror(...request)).review)
  }
  const output = file('consumer/next.json')
  const listing = file('v2/listing.json')
  const command = ['update-snapshot', listing, output, '--policy', prior, '--mirror']
  const plan = await cli(...command)
  assert.equal(plan.additions.length, 1)
  assert.equal(plan.location, file('v2'))
  await assert.rejects(updateSnapshot(prior, listing, output), /same registry/)
  await assert.rejects(
    updateSnapshot(prior, file('other/listing.json'), output, plan.review, true),
    /review changed/,
  )
  const data = file('v2/' + addition.sha256 + '.json')
  const saved = await readFile(data)
  await writeFile(data, '{}')
  await assert.rejects(updateSnapshot(prior, listing, output, plan.review, true), /Digest mismatch/)
  assert.ok(!existsSync(output))
  await writeFile(data, saved)
  await cli(...command, '--review', plan.review)
  assert.equal((await openCatalog(prior)).packages.size, 4)
  assert.equal((await openCatalog(output)).packages.size, 5)
  const k = file('consumer/' + (await read(output)).sources.guild.publicKey)
  await writeFile(k, 'an unrelated file')
  await assert.rejects(trust(...conflict), /Conflicting publisher key/)
  assert.equal(await readFile(k, 'utf8'), 'an unrelated file')
  assert.equal(contacted(), 0)
})

test('mirror review binds the destination, exact releases, listing and current publisher policy', async (t) => {
  const { args, file, policy, listing, dir, doc, key, folder } = await local(t)
  const { review } = await mirror(...args)
  await assert.rejects(mirror(policy, listing, file('other'), review), /review changed/)
  const resign = async () => {
    doc.signature = sign(
      null,
      Buffer.from('orgkit/listing-v1\n' + digest(doc.data)),
      await readFile(key),
    ).toString('base64')
    await write(listing, doc)
  }
  doc.data.owner = 'Revised'
  await resign()
  await assert.rejects(mirror(...args, review), /review changed/)
  const p = await read(policy)
  const source = p.sources.guild
  const [first] = doc.data.packages
  source.revoked = [first.sha256]
  await write(policy, p)
  await assert.rejects(mirror(...args), /Revoked release/)
  delete source.revoked
  source.snapshot = { [first.name + '@' + first.version]: first.sha256 }
  await write(policy, p)
  await assert.rejects(mirror(...args), /outside snapshot/)
  delete source.snapshot
  source.previousKeys = [source.publicKey]
  source.publicKey = (await keygen(resolve(folder, 'new'))).publicKey
  await write(policy, p)
  await assert.rejects(mirror(...args), /Current publisher key/)
  assert.equal(existsSync(dir), false)
  source.publicKey = source.previousKeys[0]
  delete source.previousKeys
  await write(policy, p)
  first.title = 'Mismatched title'
  await resign()
  await assert.rejects(mirror(...args), /does not match/)
})

test('offline enrollment rejects wrong keys, extraneous entries and tampering before creating trust files', async (t) => {
  const { args, trustArgs, doc, dir, consumer, contacted } = await local(t)
  await mirror(...args, (await mirror(...args)).review)
  await assert.rejects(
    trust(...trustArgs.map((v, i) => (i === 1 ? 'a'.repeat(64) : v))),
    /independently/,
  )
  await assert.rejects(trust(...trustArgs.map((v, i) => (i === 4 ? 'READ_TOKEN' : v))), /credentials/)
  const index = resolve(dir, 'index.json')
  const clean = await read(index)
  await write(index, { ...clean, packages: [...clean.packages, clean.packages[0]] })
  await assert.rejects(trust(...trustArgs), /index must match/)
  await write(index, clean)
  const file = resolve(dir, doc.data.packages[0].sha256 + '.json')
  const original = await readFile(file)
  await writeFile(file, Buffer.concat([original, Buffer.from(' ')]))
  await assert.rejects(trust(...trustArgs), /Digest mismatch/)
  assert.deepEqual(await readdir(consumer), [])
  await writeFile(file, original)
  await trust(...trustArgs)
  await writeFile(file, '{}')
  await assert.rejects(openCatalog(trustArgs[2]), /Digest mismatch/)
  assert.equal(contacted(), 0)
})
