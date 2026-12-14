// SPDX-License-Identifier: MIT
// Only project names and codes go to the publisher. The operator supplies
// destinations and credentials after the disposable issuer has gone away.
import assert from 'node:assert/strict'
import { createPublicKey, verify } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { MAX_BYTES, read, sha, write } from '../core/io.js'
import { signatureData } from '../core/registry.js'
import { publishStages } from '../examples/projects/publish-stages.mjs'
import { stagedPortfolio } from '../examples/projects/staged-portfolio.mjs'

const privateData = /PRIVATE KEY|127\.0\.0\.1|\.secret|secretFiles|credentialFile|tokenEnv|workerPin/
const root = 'forge/live-portfolio@'
const publicFiles = ['blueprint.json', 'forge.pub', 'initial.json']

function inspect(bytes, digest, key, version, projects) {
  assert.equal(sha(bytes), digest)
  assert.doesNotMatch(bytes.toString(), privateData)
  const archive = JSON.parse(bytes)
  assert.equal(archive.apiVersion, 'orgkit/transfer-v1')
  assert.equal(archive.root, root + version)
  assert.deepEqual(archive.adapters, [])
  assert.equal(archive.records.length, 11)
  assert.equal(new Set(archive.records.map(({ entry }) => entry.name + '@' + entry.version)).size, 11)
  const snapshot = {}
  let release
  for (const { entry, bytes: payload } of archive.records) {
    const raw = Buffer.from(payload, 'base64')
    assert.doesNotMatch(raw.toString(), privateData)
    assert.equal(sha(raw), entry.sha256)
    assert(verify(null, signatureData(entry), key, Buffer.from(entry.signature, 'base64')))
    const manifest = JSON.parse(raw)
    const ref = entry.name + '@' + entry.version
    assert.equal(manifest.name + '@' + manifest.version, ref)
    assert(['Capability', 'Component', 'Blueprint'].includes(manifest.kind))
    if (ref === archive.root) {
      release = entry.sha256
      assert.deepEqual(
        manifest.nodes,
        Object.fromEntries(
          projects.map(({ id, project }) => [
            id,
            { use: 'forge/checked-project@1.0.0', inputs: { project } },
          ]),
        ),
      )
    } else snapshot[ref] = entry.sha256
  }
  assert.equal(Object.keys(snapshot).length, 10)
  assert(release)
  return { release, snapshot }
}

async function localSource(home, projects, initial) {
  const input = resolve(home, 'projects.json')
  await write(input, { teams: projects })
  assert.doesNotMatch(await readFile(input, 'utf8'), privateData)
  const publisherDir = resolve(home, 'publisher')
  const { transfer, publisher, sha256, initialSha256, targets } = await publishStages(
    publisherDir,
    input,
    initial,
  )
  assert.deepEqual(targets.initial, initial)
  assert.equal(targets.publisher, publisher)
  const folder = resolve(publisherDir, 'Outbox')
  assert.deepEqual(transfer, {
    publisher,
    sha256,
    initialSha256,
    publicKey: resolve(folder, 'forge.pub'),
    archive: resolve(folder, 'blueprint.json'),
    initialArchive: resolve(folder, 'initial.json'),
  })
  return { folder, publisher, sha256, initialSha256, targets }
}

async function suppliedSource() {
  const {
    ORGKIT_STAGE_INBOX: path,
    ORGKIT_STAGE_PUBLISHER: publisher,
    ORGKIT_STAGE_INITIAL_SHA256: initialSha256,
    ORGKIT_STAGE_SHA256: sha256,
  } = process.env
  if ([path, publisher, initialSha256, sha256].every((v) => v === undefined)) return
  assert(path?.trim() && !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:\/\/)/i.test(path))
  for (const digest of [publisher, initialSha256, sha256]) assert.match(digest, /^[a-f0-9]{64}$/)
  const folder = resolve(path)
  assert((await lstat(folder)).isDirectory())
  assert.deepEqual((await readdir(folder)).sort(), publicFiles)
  return { folder, publisher, initialSha256, sha256 }
}

async function handoff(source, inbox, projects, initial) {
  const { folder, publisher, initialSha256, sha256 } = source
  assert.notEqual(sha256, initialSha256)
  async function original(name) {
    const path = resolve(folder, name)
    const info = await lstat(path)
    assert(info.isFile() && info.size <= (name === 'forge.pub' ? 4096 : 32 * MAX_BYTES))
    return readFile(path)
  }
  const pem = await original('forge.pub')
  const key = createPublicKey(pem)
  assert.equal(key.asymmetricKeyType, 'ed25519')
  assert.equal(pem.toString(), key.export({ type: 'spki', format: 'pem' }))
  assert.equal(sha(key.export({ type: 'spki', format: 'der' })), publisher)
  const first = await original('initial.json')
  const full = await original('blueprint.json')
  const subset = projects.filter(({ id }) => initial.includes(id))
  const start = inspect(first, initialSha256, key, '0.9.0', subset)
  const finish = inspect(full, sha256, key, '1.0.0', projects)
  assert.deepEqual(start.snapshot, finish.snapshot)
  const targets = {
    publisher,
    initial,
    versions: { '0.9.0': start.release, '1.0.0': finish.release },
  }
  if (source.targets) assert.deepEqual(targets, source.targets)

  await mkdir(inbox, { mode: 0o700 })
  async function receive(name, data) {
    const path = resolve(inbox, name)
    await writeFile(path, data, { mode: 0o600, flag: 'wx' })
    return path
  }
  return {
    targets,
    snapshot: {
      ...start.snapshot,
      [root + '0.9.0']: start.release,
      [root + '1.0.0']: finish.release,
    },
    transfer: {
      publisher,
      sha256,
      initialSha256,
      publicKey: await receive('forge.pub', pem),
      archive: await receive('blueprint.json', full),
      initialArchive: await receive('initial.json', first),
    },
  }
}

export async function adoptStages(base, settings, teams, initial) {
  const projects = teams.map(({ id, project }) => ({ id, project }))
  const parent = dirname(base)
  const source = await suppliedSource()
  const inbox = resolve(parent, 'operator-inbox')
  let received
  if (source) received = await handoff(source, inbox, projects, initial)
  else {
    const home = await mkdtemp(resolve(parent, 'issuer-'))
    try {
      const local = await localSource(home, projects, initial)
      received = await handoff(local, inbox, projects, initial)
    } finally {
      assert.equal(dirname(home), parent)
      assert(basename(home).startsWith('issuer-'))
      await rm(home, { recursive: true, force: true, maxRetries: 3 })
    }
    await assert.rejects(lstat(home), { code: 'ENOENT' })
  }
  assert.deepEqual((await readdir(inbox)).sort(), publicFiles)
  const { transfer, targets } = received
  const stack = await stagedPortfolio(base, settings, initial, 4344, transfer)
  assert.deepEqual(stack.targets, targets)
  assert.deepEqual(await read(resolve(base, 'staged-targets.json')), targets)
  assert.equal(stack.publisher, transfer.publisher)
  assert.equal(stack.sha256, transfer.sha256)
  for (const name of ['catalog/policy.json', 'worker/policy.json', 'policy.json']) {
    const policy = await read(resolve(base, name))
    assert.deepEqual(policy.sources.forge.snapshot, received.snapshot)
  }
  assert.equal(
    (await readdir(base, { recursive: true })).some((name) => name.endsWith('.key')),
    false,
  )
  assert.deepEqual(
    await readFile(resolve(base, 'catalog/forge.pub')),
    await readFile(transfer.publicKey),
  )
  return { ...stack, handoffSource: source ? 'inbox' : 'local' }
}
