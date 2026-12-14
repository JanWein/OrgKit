import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validatePolicy } from '../core/schema.js'

const name = 'forge/gitea'
const shared = { packages: [name], sha256: 'a'.repeat(64) }
const local = { ...shared, runner: 'node', file: 'adapter.mjs' }
const remote = {
  ...shared,
  runner: 'remote',
  endpoint: 'https://worker.example.org/v1/execute',
  workerPin: 'b'.repeat(64),
  tokenEnv: 'WORKER_TOKEN',
}
const pin = 'c'.repeat(64)
const target = 'https://forge.example.org/api/v1/repos/team/web/'
const nativeEntry = { package: name, secretFiles: { TOKEN: 'web.token' } }
const remoteEntry = { package: name, pin }

function policy(grant, connections) {
  return {
    sources: { forge: { location: 'registry', publicKey: 'forge.pub' } },
    providers: { [name]: { ...grant, connections } },
  }
}

function valid(grant, connections) {
  const value = policy(grant, connections)
  const original = structuredClone(value)
  assert.deepEqual(validatePolicy(value), original)
}

test('native connections can use a destination alone or with distinct aliases', () => {
  const connections = {
    'web/repo': { package: name, destination: target },
    'mobile/repo': {
      ...nativeEntry,
      destination: 'https://forge.example.org/api/v1/repos/team/mobile/',
      secrets: { CONTEXT: 'BUILD_CONTEXT' },
      paths: { REPORT: 'reports/mobile.json' },
    },
    'support/repo': nativeEntry,
  }
  valid(local, connections)
  valid({ ...local, runner: 'python', file: 'adapter.py' }, connections)
  const duplicate = { ...nativeEntry, destination: target, paths: { TOKEN: 'other' } }
  assert.throws(
    () => validatePolicy(policy(local, { repo: duplicate })),
    /Duplicate connection secret alias/,
  )
})

test('a remote destination still needs both pins and cannot grant secrets or change workers', () => {
  const entry = { ...remoteEntry, destination: target }
  valid(remote, { 'web/repo': entry, 'support/repo': remoteEntry })
  const { workerPin, ...unpinned } = remote
  assert.throws(() => validatePolicy(policy(unpinned, { repo: entry })), /workerPin/)
  for (const binding of [
    { package: name, destination: target },
    { ...entry, endpoint: target },
    { ...entry, secrets: { TOKEN: 'WEB_TOKEN' } },
    { ...entry, secretFiles: { TOKEN: 'token' } },
    { ...entry, paths: { REPOSITORY: 'web' } },
  ])
    assert.throws(() => validatePolicy(policy(remote, { repo: binding })), /Operator policy/)
})

test('legacy grant destinations remain unchanged and cannot mix with any entry destination', () => {
  for (const [grant, binding] of [
    [local, nativeEntry],
    [remote, remoteEntry],
  ]) {
    valid({ ...grant, destination: 'https://Forge.example.org:443' }, { repo: binding })
    for (const destination of [target, 'https://other.example.org/']) {
      const value = policy(
        { ...grant, destination },
        {
          'web/repo': binding,
          'mobile/repo': { ...binding, destination: target },
        },
      )
      assert.throws(() => validatePolicy(value), /Operator policy/)
    }
  }
})

test('entry destinations accept canonical HTTPS and loopback HTTP through 512 characters', () => {
  for (const destination of [
    target,
    'https://forge.example.org/team/@review',
    'https://forge.example.org:8443/v1/room/%23web',
    'http://127.0.0.1:8080/',
    'http://[::1]:8080/v1/',
    'http://localhost/',
    target.padEnd(512, 'x'),
  ]) {
    valid(local, { repo: { package: name, destination } })
    valid(remote, { repo: { ...remoteEntry, destination } })
  }
})

test('invalid destinations are rejected without retaining the URL or credentials in the error', () => {
  for (const destination of [
    '',
    null,
    target.padEnd(513, 'x'),
    '/relative/private-marker',
    'http://forge.example.org/private-marker',
    'ftp://localhost/private-marker',
    'https://forge.example.org',
    'https://Forge.example.org/private-marker',
    'https://forge.example.org:443/private-marker',
    'https://forge.example.org/team/../private-marker',
    'https://forge.example.org:invalid/private-marker',
    'https://private-marker@example.org/',
    'https://user:private-marker@example.org/',
    'https://@example.org/',
    'https://:@example.org/',
    target + '?',
    target + '#',
    target + '?token=private-marker',
    target + '#private-marker',
    target + ' ',
    target + 'a\tb',
    target + 'a\nb',
    target + 'a\0b',
    target + 'a\u007fb',
    target + 'a\u0085b',
    target + 'a\u00a0b',
  ]) {
    for (const [grant, binding] of [
      [local, nativeEntry],
      [remote, remoteEntry],
    ]) {
      const value = policy(grant, { repo: { ...binding, destination } })
      assert.throws(
        () => validatePolicy(value),
        (error) => {
          assert.match(error.message, /Operator policy|Invalid connection destination/)
          const diagnostics = [error.stack, JSON.stringify(error)].join('\n')
          assert.doesNotMatch(diagnostics, /private-marker/)
          if (destination) assert.ok(!diagnostics.includes(destination))
          assert.equal(error.input, undefined)
          assert.equal(error.cause, undefined)
          return true
        },
      )
    }
  }
})
