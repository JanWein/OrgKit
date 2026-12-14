// An unsigned company draft over two signed, pinned releases. No execution grants.
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { designBlueprint } from '../core/closure.js'
import { read, write } from '../core/io.js'
import { keygen, openCatalog, publicFingerprint, publish } from '../core/registry.js'
import { unpackBlueprint } from '../core/transfer.js'

export async function updateFixture(base) {
  await mkdir(base, { recursive: true })
  const sample = (name) =>
    fileURLToPath(new URL('../examples/project-transfer/sample/' + name, import.meta.url))
  const folder = resolve(base, 'catalog')
  const args = [
    sample('trust.json'),
    sample('review.json'),
    folder,
    (await readFile(sample('SHA256.txt'), 'utf8')).trim(),
  ]
  const preview = await unpackBlueprint(...args)
  const { output: policy } = await unpackBlueprint(...args, preview.review)
  const catalog = await openCatalog(policy)
  const config = await read(policy)
  const { publicKey, privateKey } = await keygen(resolve(folder, 'studio'))
  const snapshot = {}
  const name = 'studio/portfolio'
  const project = await read(
    new URL('../examples/projects/blueprints/engineering.json', import.meta.url),
  )
  project.name = name
  project.title = 'Engineering portfolio'
  project.inputs = {
    type: 'object',
    properties: { project: { type: 'string', minLength: 1, maxLength: 48 } },
    required: ['project'],
    additionalProperties: false,
  }
  project.nodes.repo.inputs = { project: { $input: 'project' } }
  for (const version of ['1.0.0', '1.1.0']) {
    project.version = version
    project.workflows.notify.approval = version === '1.0.0'
    const { manifest } = designBlueprint(catalog, { root: project })
    const release = await publish(manifest, resolve(folder, 'registry-studio'), privateKey)
    snapshot[name + '@' + version] = release.sha256
  }
  await unlink(privateKey)
  config.sources.studio = {
    location: 'registry-studio',
    publicKey: 'studio.pub',
    fingerprint: publicFingerprint(await readFile(publicKey)),
    snapshot,
  }
  await write(policy, config)
  const draft = {
    apiVersion: 'orgkit/v1',
    kind: 'Blueprint',
    name: 'workspace/company',
    title: 'Engineering company',
    version: '1.0.0',
    nodes: { source: { use: name + '@1.0.0', inputs: { project: 'engineering' } } },
    provides: { queue: project.provides.queue, channel: project.provides.channel },
    exports: { queue: 'source.queue', channel: 'source.channel' },
  }
  const root = resolve(base, 'company.json')
  await write(root, draft)
  return { policy, root, state: resolve(base, 'state'), draft, updates: { source: name + '@1.1.0' } }
}
