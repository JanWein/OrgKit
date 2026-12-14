// SPDX-License-Identifier: MIT
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { endorse } from '../core/behavior.js'
import { installBlueprint } from '../core/install-blueprint.js'
import { digest, read, sha, write } from '../core/io.js'
import { keygen, publicFingerprint, publish } from '../core/registry.js'
import { scratch } from './support.js'

export const provider = 'forge/worker'
export const contract = 'forge/queue@1.0.0'
export const component = 'forge/inbox'
const release = 'forge/adapter@1.0.0'
const common = { apiVersion: 'orgkit/v1', title: 'Review queue', version: '1.0.0' }
const suite = { apiVersion: 'orgkit/behavior-v1', cases: [{ id: 'empty', inputs: {}, expected: 0 }] }

// A synthetic reviewer signs one catalog observation. The test execution lock
// is opaque here. The real Git and SQLite trial exercises the live adapters.
async function signObservation(file, source, harness, runner) {
  const reviewer = await keygen(file('reviewer'))
  const names = Object.keys(source.snapshot).sort()
  const proof = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1',
    subject: names.map((name) => ({ name, digest: { sha256: source.snapshot[name] } })),
    predicate: {
      contract,
      port: 'queue',
      suite: digest(suite),
      fixtures: digest({}),
      blueprint: digest(harness),
      completed: new Date().toISOString(),
      cases: [{ id: 'empty', lock: digest('test host'), reads: 0, events: null }],
      publishers: names.map((name) => ({ name, signer: source.fingerprint })),
      adapters: [{ provider, release, runner }],
    },
  }
  const check = {
    harness: 'harness.json',
    port: 'queue',
    evidence: 'proof.jws',
    publicKey: 'reviewer.pub',
    reviewer: publicFingerprint(await readFile(reviewer.publicKey)),
    review: digest(proof),
  }
  await write(file(check.harness), harness)
  await write(file(check.evidence), await endorse(proof, reviewer.privateKey, check.review))
  const checks = file('checks.json')
  await write(checks, { apiVersion: 'orgkit/install-checks-v1', checks: [check] })
  return checks
}

export async function activationFixture(
  t,
  withEvidence = false,
  { program, noWorkflow, runner = 'node' } = {},
) {
  const base = await scratch(t)
  const file = (name) => resolve(base, name)
  const key = await keygen(file('publisher'))
  const source = {
    publicKey: 'publisher.pub',
    fingerprint: publicFingerprint(await readFile(key.publicKey)),
    location: 'registry',
    snapshot: {},
  }
  const count = { type: 'integer', minimum: 0 }
  const action = { description: 'Queue operation', input: count, output: count }
  const marker = JSON.stringify(file('unexpected-execution'))
  const code = Buffer.from(
    program ?? "import {writeFileSync} from 'node:fs'; writeFileSync(" + marker + ", 'ran')",
  )
  for (const manifest of [
    {
      kind: 'Capability',
      name: 'forge/queue',
      schema: count,
      events: { changed: count },
      actions: { open: { ...action, effect: 'write' }, recent: { ...action, effect: 'read' } },
      metadata: { 'orgkit.behavior': suite },
    },
    { kind: 'Component', name: component, provider, provides: { tickets: contract } },
    {
      kind: 'Blueprint',
      name: 'forge/project',
      nodes: { desk: { use: component + '@1.0.0' } },
      provides: { issues: contract },
      exports: { issues: 'desk.tickets' },
    },
    {
      kind: 'Adapter',
      name: 'forge/adapter',
      runner,
      sha256: sha(code),
      content: code.toString('base64'),
    },
  ]) {
    const entry = await publish({ ...common, ...manifest }, file(source.location), key.privateKey)
    source.snapshot[entry.name + '@' + entry.version] = entry.sha256
  }
  const project = { use: 'forge/project@1.0.0' }
  const harness = {
    ...common,
    name: 'team/desk',
    kind: 'Blueprint',
    nodes: { web: project },
    provides: { queue: contract },
    exports: { queue: 'web.issues' },
  }
  const request = {
    root: file('root.json'),
    policy: file('catalog.json'),
    destination: file('installed adapters'),
    releases: file('bindings.json'),
    ...(withEvidence
      ? { checks: await signObservation(file, source, harness, runner) }
      : { withoutEvidence: true }),
  }
  await write(request.root, {
    ...harness,
    nodes: { web: project, mobile: project },
    workflows: noWorkflow
      ? undefined
      : {
          review: { on: 'web.issues.changed', invoke: 'mobile.issues.open', approval: true },
        },
  })
  await write(request.policy, { sources: { forge: source }, providers: {} })
  await write(request.releases, { [provider]: release })
  const { review } = await installBlueprint(request)
  const { output } = await installBlueprint({ ...request, review })
  const installed = await read(output)
  const candidate = file('operation.json')
  const options = { ...request, review, candidate }
  const propose = async (change) => {
    const policy = structuredClone(installed)
    change(policy.providers[provider], policy)
    await write(candidate, policy)
    return policy
  }
  return { base, file, options, output, installed, propose }
}
