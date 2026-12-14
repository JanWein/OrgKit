import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validatePolicy } from '../core/schema.js'

const source = 'issues/tickets'
const target = 'partner/tickets'
const route = {
  resource: 'engineering/billing/queue',
  port: 'queue',
  contract: 'forge/queue@1.0.0',
  contractSha256: 'a'.repeat(64),
  from: source + '@1.0.0',
  fromSha256: 'b'.repeat(64),
  to: target + '@2.1.0',
  toSha256: 'c'.repeat(64),
}
const local = { runner: 'node', file: 'adapter.mjs', sha256: 'd'.repeat(64), packages: [source] }
const scoped = {
  ...local,
  migrate: [route.contract],
  durableApply: [source],
  migrationRoutes: [route],
}

function policy(grant) {
  return {
    sources: { forge: { location: 'registry', publicKey: 'forge.pub' } },
    providers: { 'issues/queue': grant },
  }
}

function valid(grant) {
  const value = policy(grant)
  const expected = structuredClone(value)
  assert.deepEqual(validatePolicy(value), expected)
}

function invalid(migrationRoutes) {
  assert.throws(() => validatePolicy(policy({ ...scoped, migrationRoutes })), /Operator policy/)
}

test('migration policy preserves omitted and empty route lists as distinct choices', () => {
  valid({ ...local, migrate: [route.contract] })
  valid({ ...local, migrationRoutes: [] })
  valid({ ...scoped, migrationRoutes: [] })
})

test('a provider may authorize either endpoint, including a provider change between versions', () => {
  valid(scoped)
  valid({
    runner: 'remote',
    endpoint: 'https://worker.example.org/v1/execute',
    tokenEnv: 'WORKER_TOKEN',
    sha256: local.sha256,
    packages: [target],
    durableApply: [target],
    migrate: [route.contract],
    migrationRoutes: [route],
  })
  valid({ ...scoped, migrationRoutes: [{ ...route, to: source + '@2.0.0' }] })
  const same = { ...scoped, migrationRoutes: [{ ...route, to: route.from }] }
  assert.throws(() => validatePolicy(policy(same)), /distinct component releases/)
})

test('every route needs its exact migrate contract and the same endpoint in both grants', () => {
  const routes = [route, { ...route, contract: 'forge/queue@2.0.0' }]
  for (const grant of [
    { ...local, durableApply: [source], migrationRoutes: [route] },
    { ...scoped, migrate: ['forge/queue'] },
    { ...scoped, migrationRoutes: routes },
  ])
    assert.throws(() => validatePolicy(policy(grant)), /contract outside migrate grant/)
  for (const grant of [
    { ...local, migrate: scoped.migrate, migrationRoutes: [route] },
    { ...scoped, durableApply: [] },
    { ...scoped, durableApply: [target] },
    { ...scoped, packages: [target] },
    { ...scoped, packages: ['other/queue'], durableApply: ['other/queue'] },
    { ...scoped, migrationRoutes: [route, { ...route, from: 'other/queue@1.0.0' }] },
  ])
    assert.throws(() => validatePolicy(policy(grant)), /endpoint in both packages and durableApply/)
})

test('migration routes are strict unique records with up to 256 entries', () => {
  const routes = Array.from({ length: 256 }, (_, i) => ({ ...route, resource: 'queue-' + i }))
  valid({ ...scoped, migrationRoutes: routes })
  invalid([...routes, route])
  invalid([route, Object.fromEntries(Object.entries(route).reverse())])
  invalid(route)
  invalid([null])
  invalid([{ ...route, provider: 'issues/queue' }])
  for (const key of Object.keys(route)) {
    const partial = { ...route }
    delete partial[key]
    invalid([partial])
  }
})

test('routes require literal nested resource IDs, single ports, exact releases and lowercase hashes', () => {
  const port = 'a'.repeat(48)
  const resource = Array(24).fill(port).join('/')
  valid({ ...scoped, migrationRoutes: [{ ...route, port, resource }] })
  for (const id of ['', '*', 'A', '1', 'queue.name', port + 'a', 'queue\n']) {
    invalid([{ ...route, resource: id }])
    invalid([{ ...route, port: id }])
  }
  invalid([{ ...route, port: 'team/queue' }])
  for (const id of ['/web', 'web/', 'web//queue', 'web/../queue', 'web/*', resource + '/a'])
    invalid([{ ...route, resource: id }])
  for (const key of ['contract', 'from', 'to']) {
    for (const ref of ['queue@1.0.0', 'forge/queue', 'forge/queue@^1.0.0', 'forge/queue@1.00.0'])
      invalid([{ ...route, [key]: ref }])
    for (const hash of ['A'.repeat(64), 'g'.repeat(64), '0'.repeat(63), '0'.repeat(65)])
      invalid([{ ...route, [key + 'Sha256']: hash }])
  }
})
