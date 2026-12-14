import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validatePolicy } from '../core/schema.js'

const sha256 = 'a'.repeat(64)
const workerPin = 'b'.repeat(64)
const pin = 'c'.repeat(64)
const packages = ['forge/git', 'lab/local-check']
const local = { runner: 'node', file: 'adapter.mjs', sha256, packages }
const remote = { runner: 'remote', endpoint: 'https://worker.example.org/v1/execute', sha256, packages }
const token = { tokenEnv: 'WORKER_TOKEN' }
const repo = { package: 'forge/git', secretFiles: { REPOSITORY: 'web.path' } }
const remoteRepo = { package: 'forge/git', pin }
const isolated = { inventoryRoot: 'code', inventory: sha256, container: 'test@sha256:' + sha256 }

function policy(grant) {
  return {
    sources: { forge: { location: 'registry', publicKey: 'forge.pub' } },
    providers: { 'forge/reader': grant },
  }
}

function valid(grant) {
  const value = policy(grant)
  const expected = structuredClone(value)
  assert.deepEqual(validatePolicy(value), expected)
}

function invalid(grant, reason = /Operator policy/) {
  assert.throws(() => validatePolicy(policy(grant)), reason)
}

test('native connections bind exact resource IDs to a granted package and local aliases', () => {
  const connections = {
    'web/repo': repo,
    'mobile/repo': { package: 'forge/git', secrets: { REPOSITORY: 'MOBILE_CHECKOUT' } },
    'support/check': {
      package: 'lab/local-check',
      secretFiles: { REPORT: 'support.path' },
      secrets: { CONTEXT: 'SUPPORT_CONTEXT' },
    },
  }
  valid({ ...local, connections })
  valid({ ...local, runner: 'python', file: 'adapter.py', connections })
  valid({ ...local, connections: { repo: { ...repo, secrets: {} } } })
})

test('connection selectors match the worker path and size limits without wildcards', () => {
  const grant = (connections) => ({ ...local, connections })
  const deepest = Array(24).fill('a'.repeat(48)).join('/')
  valid(grant({ [deepest]: repo }))
  for (const id of [
    '',
    '/',
    '/web',
    'web/',
    'web//repo',
    'Web',
    '*',
    'web/*',
    'web.repo',
    'web/../repo',
    'web\\repo',
    'r'.repeat(49),
    deepest + '/extra',
  ])
    invalid(grant({ [id]: repo }))
  for (const empty of [{}, [], null]) invalid(grant(empty))
  const full = Object.fromEntries(Array.from({ length: 1024 }, (_, i) => ['repo-' + i, repo]))
  valid(grant(full))
  invalid(grant({ ...full, extra: repo }))
})

test('local bindings without a destination need a valid alias and cannot broaden a grant', () => {
  const grant = (binding) => ({ ...local, connections: { repo: binding } })
  for (const binding of [
    { package: 'forge/git' },
    { package: 'forge/git', secrets: {}, secretFiles: {} },
    { secretFiles: repo.secretFiles },
    { ...repo, package: 'forge/git@1.0.0' },
    { ...repo, secretFiles: { REPOSITORY: '' } },
    { ...repo, secrets: { TOKEN: 'invalid-name' } },
    { ...repo, secrets: { token: 'GIT_TOKEN' } },
    { ...repo, secretFiles: { 'BAD-ALIAS': 'file' } },
    { ...repo, pin },
    { ...repo, actions: ['forge/revision#current'] },
    { ...repo, endpoint: 'https://service.example.org/' },
    { ...repo, file: 'other.mjs' },
  ])
    invalid(grant(binding))
  invalid(grant({ ...repo, package: 'forge/other' }), /Connection package outside provider grant/)
  invalid(grant({ ...repo, secrets: { REPOSITORY: 'CHECKOUT' } }), /Duplicate connection secret alias/)
})

test('native path aliases bind a checkout or report without colliding with secret aliases', () => {
  const paths = { REPOSITORY: '../repos/web project' }
  const binding = { package: 'forge/git', paths }
  const grant = (value) => ({ ...local, connections: { 'web/repo': value } })
  valid(grant(binding))
  valid(grant({ ...binding, secrets: { TOKEN: 'WEB_TOKEN' }, secretFiles: { KEY: 'private.key' } }))
  valid({
    ...local,
    runner: 'python',
    file: 'check.py',
    connections: { 'web/check': { package: 'lab/local-check', paths: { REPORT: 'reports/web.json' } } },
  })
  invalid(grant({ ...binding, paths: {} }))
  invalid(grant({ ...binding, paths: { repository: 'dir' } }))
  invalid(grant({ ...binding, paths: { REPOSITORY: '' } }))
  invalid(grant({ ...binding, paths: { REPOSITORY: 'dir\0name' } }))
  invalid(grant({ ...binding, secretFiles: { KEY: '\0' } }))
  invalid(grant({ ...binding, secrets: { REPOSITORY: 'REPO' } }), /Duplicate connection secret alias/)
  invalid(grant({ ...binding, secretFiles: repo.secretFiles }), /Duplicate connection secret alias/)
  invalid({ ...local, paths })
})

test('connections exclude global aliases, containers and Wasm', () => {
  const grant = { ...local, connections: { repo } }
  invalid({ ...grant, secrets: {} })
  invalid({ ...grant, secretFiles: { REPORT: 'common.path' } })
  invalid({ ...grant, ...isolated })
  invalid({ ...grant, runner: 'wasm', file: 'guest.wasm' })
  invalid({ ...remote, ...token, workerPin, connections: { repo: remoteRepo }, ...isolated })
})

test('remote bindings require a package and digest with an independent worker pin', () => {
  const connections = { 'web/repo': remoteRepo }
  const grant = { ...remote, ...token, workerPin }
  valid({ ...grant, connections })
  valid({ ...remote, workerPin, workerClient: 'web', tokenFile: 'workload.jwt', connections })
  invalid({ ...remote, ...token, connections })
  invalid({ ...grant, connections, workerPin: 'invalid' })
  invalid({ ...grant, connections, secretFiles: {} })
  for (const binding of [
    repo,
    { pin },
    { package: 'forge/git' },
    { ...remoteRepo, pin: 'A'.repeat(64) },
    { ...remoteRepo, pin: '0'.repeat(63) },
    { ...remoteRepo, secrets: { TOKEN: 'WEB_TOKEN' } },
    { ...remoteRepo, secretFiles: repo.secretFiles },
    { ...remoteRepo, paths: { REPOSITORY: 'repos/web' } },
    { ...remoteRepo, workerClient: 'other' },
    { ...remoteRepo, endpoint: remote.endpoint },
  ])
    invalid({ ...grant, connections: { repo: binding } })
  invalid(
    { ...grant, connections: { repo: { ...remoteRepo, package: 'forge/other' } } },
    /Connection package outside provider grant/,
  )
})

test('v1.11 policies still accept existing grants without connections or new defaults', () => {
  valid({ ...local, secrets: { TOKEN: 'GIT_TOKEN' }, secretFiles: repo.secretFiles })
  valid({ ...local, ...isolated })
  valid({ ...local, runner: 'wasm', file: 'guest.wasm' })
  valid({ ...remote, ...token })
  valid({ ...remote, workerClient: 'web', tokenFile: 'workload.jwt' })
})
