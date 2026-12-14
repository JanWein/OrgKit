// SPDX-License-Identifier: MIT
// Build a controlled example from public templates. No installation or operator input.
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { designBlueprint, makeDraft } from '../../core/closure.js'
import { publishAdapter } from '../../core/distribution.js'
import { profile } from '../../core/ecosystem.js'
import { loopback, serviceURL } from '../../core/http.js'
import { ensure, read, write } from '../../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../../core/registry.js'
import { reusableTemplates, variants } from '../projects/templates.mjs'

const asset = (path) => fileURLToPath(new URL('../' + path, import.meta.url))
const owner = {
  forge: 'OrgKit sample team',
  departments: 'OrgKit sample IT department',
  organisations: 'OrgKit sample organisation',
}

export async function buildDirectory(target, base, expiry) {
  const url = serviceURL(base)
  ensure(
    url.protocol === 'https:' && !loopback(url.hostname) && !/[?#]/.test(base),
    'Use a public HTTPS base URL',
  )
  ensure(
    /^\d{4}-\d\d-\d\d$/.test(expiry) &&
      Date.parse(expiry) > Date.now() &&
      new Date(expiry).toISOString().startsWith(expiry),
    'Use a future date (YYYY-MM-DD)',
  )
  const output = resolve(target)
  const dir = (name) => resolve(output, name)
  const file = dir('policy.json')
  const sources = {}
  const keys = {}
  await mkdir(output, { mode: 0o700 })
  const temp = await mkdtemp(resolve(tmpdir(), 'orgkit-directory-'))
  const signingKey = (name) => resolve(temp, name + '.key')
  async function publisher(namespace) {
    const { publicKey } = await keygen(resolve(temp, namespace))
    keys[namespace] = namespace + '.pub'
    await copyFile(publicKey, dir(keys[namespace]))
    sources[namespace] = {
      location: namespace,
      publicKey: keys[namespace],
      fingerprint: publicFingerprint(await readFile(publicKey)),
      snapshot: {},
    }
  }
  async function release(manifest) {
    const namespace = manifest.name.split('/')[0]
    const entry = await publish(manifest, dir(namespace), signingKey(namespace))
    sources[namespace].snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  async function checkpoint() {
    await write(file, { sources, providers: {} })
    return openCatalog(file)
  }
  try {
    await publisher('forge')
    for (const id of [
      'revision',
      'queue',
      'channel',
      'git',
      'gitea',
      'gitea-issues',
      'tickets',
      'channel-log',
      'matrix',
    ])
      await release(await read(asset('projects/catalog/' + id + '.json')))
    for (const path of [
      'git-cursor/git',
      'projects/status/commit-status',
      'projects/status/gitea-status',
    ])
      await release(await read(asset(path + '.json')))
    // Only the two self-contained entry points are distributable as single files.
    // CI policies and the checked writer are assembled on the recipient worker.
    for (const [name, version, path] of [
      ['forge/project-adapter', '1.0.0', 'projects/provider.mjs'],
      ['forge/cursor-adapter', '1.0.1', 'git-cursor/provider.mjs'],
    ]) {
      const entry = await publishAdapter(name, version, asset(path), dir('forge'), signingKey('forge'))
      sources.forge.snapshot[name + '@' + version] = entry.sha256
    }
    const projects = await Promise.all(variants.map(reusableTemplates))
    const desks = new Map(projects.filter((p) => p.desk).map((p) => [p.desk.name, p.desk]))
    let catalog = await checkpoint()
    for (const root of desks.values())
      await release(designBlueprint(catalog, { root, part: true }).manifest)
    catalog = await checkpoint()
    for (const { root } of projects) await release(designBlueprint(catalog, { root }).manifest)

    // Each publisher sees a verified catalog. The two wrappers forward project
    // through ordinary v1 inputs. No connection or project code is preselected.
    let children = projects.map(({ root }) => root.name + '@' + root.version)
    for (const namespace of ['departments', 'organisations']) {
      catalog = await checkpoint()
      await publisher(namespace)
      const next = []
      for (const child of children) {
        const name = namespace + '/' + child.split('/')[1].split('@')[0] + '@1.0.0'
        const draft = makeDraft(catalog, child, name)
        await release(designBlueprint(catalog, { root: draft.manifest }).manifest)
        next.push(name)
      }
      children = next
    }
    catalog = await checkpoint()
    const indexes = {},
      remote = {},
      local = {},
      online = {}
    for (const [namespace, { fingerprint }] of Object.entries(sources)) {
      const location = url.href.replace(/\/+$/, '') + '/' + namespace
      const details = resolve(temp, namespace + '.json')
      await write(details, {
        namespace,
        owner: owner[namespace],
        license: 'MIT',
        source: 'https://github.com/JanWein/OrgKit',
        location,
        expires: new Date(expiry).toISOString(),
      })
      const listing = await profile(file, details, signingKey(namespace), true)
      await write(dir(namespace + '/listing.json'), listing)
      indexes[namespace] = { file: namespace + '/listing.json' }
      remote[namespace] = { url: location + '/listing.json' }
      local[namespace] = { fingerprint, location: namespace }
      online[namespace] = { fingerprint, location }
    }
    await write(dir('keys.json'), keys)
    await write(dir('indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes })
    await write(dir('online-indexes.json'), { apiVersion: 'orgkit/indexes-v1', indexes: remote })
    await write(dir('sources.json'), { apiVersion: 'orgkit/intake-v1', publishers: local })
    await write(dir('online.json'), { apiVersion: 'orgkit/intake-v1', publishers: online })
    return {
      releases: catalog.packages.size,
      desks: desks.size,
      projects: projects.length,
      organisations: children.length,
      providers: 0,
    }
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  ensure(
    process.argv.length === 5,
    'Usage: node examples/project-directory/build.mjs NEW_DIRECTORY HTTPS_BASE YYYY-MM-DD',
  )
  console.log(JSON.stringify(await buildDirectory(...process.argv.slice(2))))
}
