// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { portfolioConfig } from '../examples/projects/portfolio-config.mjs'

const roles = ['gitea', 'commitStatus', 'matrix']
async function fixture(t, count = 2) {
  const base = await fs.mkdtemp(join(tmpdir(), 'orgkit private-sentinel-'))
  t.after(() => fs.rm(base, { recursive: true, force: true, maxRetries: 5 }))
  const file = join(base, 'connections.json')
  const keys = join(base, 'private keys')
  await fs.mkdir(keys, { mode: 0o700 })
  const teams = []
  for (let n = 1; n <= count; n++) {
    const team = {
      id: 'group-' + n,
      project: n + '_Billing.v2-x',
      gitea: { url: 'https://git.example.org/api/v1/repos/acme/app-' + n + '/' },
      commitStatus: { context: 'orgkit/verify', creator: 'ci-user' },
      matrix: {
        url: 'https://chat.example.org/_matrix/client/v3/rooms/%21room' + n + '%3Aexample.org/',
      },
    }
    for (const role of roles) {
      const path = join('private keys', role + n)
      await fs.writeFile(join(base, path), 'opaque private-sentinel', { mode: 0o600 })
      team[role].credentialFile = path
    }
    teams.push(team)
  }
  const save = (data) => fs.writeFile(file, JSON.stringify(data), { mode: 0o600 })
  async function reject(data, message) {
    await save(data)
    await assert.rejects(portfolioConfig(file), (error) => {
      assert.match(error.message, message)
      assert.doesNotMatch(error.stack, /private-sentinel/)
      return true
    })
  }
  return { base, file, keys, teams, save, reject }
}

test('loads one to twelve private teams using only configuration bytes and file metadata', async (t) => {
  const { base, file, teams, save } = await fixture(t, 12)
  teams[0].id = 'a'.repeat(48)
  teams[0].project = '2' + 'x'.repeat(47)
  teams[0].gitea.url = 'http://127.0.0.1:3210/git/api/v1/repos/Owner/team.v2/'
  teams[0].matrix.url = 'http://127.0.0.1:4567/_matrix/client/v3/rooms/!Room:chat.example.org/'
  teams[0].commitStatus.context = 'review/Windows build (x64)'
  teams[0].commitStatus.creator = 'My.Bot_2'
  teams[1].commitStatus.context = 'x'.repeat(100)
  teams[1].commitStatus.creator = 'B'.repeat(100)
  teams[1].matrix.credentialFile = resolve(base, teams[1].matrix.credentialFile)
  const expected = structuredClone(teams)
  for (const team of expected)
    for (const role of roles) team[role].credentialFile = resolve(base, team[role].credentialFile)
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected request')
  })
  const reads = t.mock.method(fs, 'readFile')
  syncBuiltinESMExports()
  try {
    for (const n of [1, 12]) {
      await save({ teams: teams.slice(0, n) })
      assert.deepEqual(await portfolioConfig(file), { teams: expected.slice(0, n) })
    }
    assert.deepEqual(
      reads.mock.calls.map((c) => c.arguments[0]),
      [file, file],
    )
    assert.equal(fetch.mock.callCount(), 0)
  } finally {
    reads.mock.restore()
    syncBuiltinESMExports()
  }
})

test('only the configured fields, unique IDs and project codes are accepted', async (t) => {
  const { teams, reject } = await fixture(t)
  const [a, b] = teams
  for (const data of [
    null,
    [],
    {},
    { teams: [] },
    { teams: Array(13).fill(a) },
    { teams, token: 'private-sentinel' },
  ])
    await reject(data, /one to twelve/)
  for (const item of [null, [], { ...a, matrix: undefined }, { ...a, checkout: 'private-sentinel' }])
    await reject({ teams: [item] }, /each team/)
  for (const id of [
    null,
    1,
    '',
    b.id,
    'Upper',
    '1group',
    'unsafe/id',
    'prototype',
    'constructor',
    'a'.repeat(49),
  ])
    await reject({ teams: [{ ...a, id }, b] }, /team ID/)
  for (const project of [42, '', b.project, '_start', 'a b', '../project', 'x'.repeat(49)])
    await reject({ teams: [{ ...a, project }, b] }, /project code/)
  for (const role of ['gitea', 'matrix'])
    for (const value of [
      null,
      { ...a[role], token: 'private-sentinel' },
      { ...a[role], url: undefined },
    ])
      await reject({ teams: [{ ...a, [role]: value }] }, /credentialFile/)
  for (const fields of [
    { context: ' ' },
    { context: ' x' },
    { context: 'x ' },
    { context: 'x\ny' },
    { context: 1 },
    { context: 'x'.repeat(101) },
    { creator: '' },
    { creator: 1 },
    { creator: '-ci' },
    { creator: 'ci/bot' },
    { creator: 'x'.repeat(101) },
    { url: 'private-sentinel' },
    { credentialFile: undefined },
  ])
    await reject({ teams: [{ ...a, commitStatus: { ...a.commitStatus, ...fields } }] }, /Commit status/)
})

test('duplicate JSON keys are rejected even with escapes or identical values', async (t) => {
  const { file, teams } = await fixture(t)
  teams[0].commitStatus.context = 'CI: "test" on Windows\\release'
  const source = JSON.stringify({ teams })
  const escaped = source.replace('"context":', '"cont\\u0065xt":')
  await fs.writeFile(file, escaped)
  assert.equal(
    (await portfolioConfig(file)).teams[0].commitStatus.context,
    teams[0].commitStatus.context,
  )
  for (const duplicate of [
    source.replace('"teams":', '"teams":[],"teams":'),
    source.replace('"id":', '"i\\u0064":"group-1","id":'),
    source.replace('"gitea":', '"gitea":{"url":"private-sentinel"},"gitea":'),
    source.replace('"url":', '"url":"private-sentinel","u\\u0072l":'),
    source.replace('"credentialFile":', '"credential\\u0046ile":"private-sentinel","credentialFile":'),
    escaped.replace('"commitStatus":{', '"commitStatus":{"context":"private-sentinel",'),
    source.replace('"matrix":{', '"matrix":{"url":"private-sentinel",'),
  ]) {
    // A plain JSON parser would see exactly the approved settings.
    assert.deepEqual(JSON.parse(duplicate), { teams })
    await fs.writeFile(file, duplicate)
    await assert.rejects(portfolioConfig(file), (error) => {
      assert.match(error.message, /Duplicate JSON property/)
      assert.doesNotMatch(error.stack, /private-sentinel/)
      return true
    })
  }
})

test('repository and room URLs respect the 512-character policy limit', async (t) => {
  const { file, teams, save, reject } = await fixture(t, 1)
  for (const role of ['gitea', 'matrix']) {
    const service = teams[0][role]
    const name = role === 'gitea' ? 'app-1' : 'room1'
    service.url = service.url.replace(name, name + 'x'.repeat(512 - service.url.length))
    assert.equal(service.url.length, 512)
    await save({ teams })
    assert.equal((await portfolioConfig(file)).teams[0][role].url, service.url)
    const tooLong = structuredClone(teams)
    tooLong[0][role].url = service.url.replace(name, name + 'x')
    await reject({ teams: tooLong }, /canonical/)
  }
})

test('rejects malformed or ambiguous repository and room destinations', async (t) => {
  const { teams, reject } = await fixture(t)
  const [a] = teams
  for (const role of ['gitea', 'matrix']) {
    const path = new URL(a[role].url).pathname
    for (const url of [
      null,
      'private-sentinel',
      'http://localhost' + path,
      'http://127.1' + path,
      'http://service.example.org' + path,
      'https://private-sentinel@example.org' + path,
      'https://EXAMPLE.ORG' + path,
      'https://example.org.' + path,
      'https://example.org:443' + path,
      'https://example.org/x/..' + path,
      'https://example.org/%2E%2E' + path,
      'https://example.org/' + path,
      'https://example.org/secret%2Fpath' + path,
      a[role].url.slice(0, -1),
      a[role].url + 'extra/',
      a[role].url + '?',
      a[role].url + '#',
      a[role].url + '?token=private-sentinel',
      a[role].url + '#private-sentinel',
      ...['%2F', '%252F', '%5C', '%3F', '%23', '%00', '%0d', '%61', '%'].map((s) =>
        a[role].url.replace(role === 'gitea' ? 'app-' : 'room', 'invalid' + s),
      ),
    ])
      await reject({ teams: [{ ...a, [role]: { ...a[role], url } }] }, /canonical/)
  }
})

test('two teams cannot share a repository or a room via spelling aliases', async (t) => {
  const { teams, reject } = await fixture(t)
  const [a, b] = teams
  for (const url of [a.gitea.url, a.gitea.url.replace('acme/app', 'ACME/App')])
    await reject({ teams: [a, { ...b, gitea: { ...b.gitea, url } }] }, /distinct Gitea/)
  for (const url of [a.matrix.url, a.matrix.url.replace('%21room1%3Aexample.org', '!room1:EXAMPLE.ORG')])
    await reject({ teams: [a, { ...b, matrix: { ...b.matrix, url } }] }, /distinct Matrix/)
})

test('credentials are regular files with distinct identities across roles and teams', async (t) => {
  const { base, file, keys, teams, reject } = await fixture(t)
  const [a, b] = teams
  const change = (team, credentialFile) => ({
    ...team,
    commitStatus: { ...team.commitStatus, credentialFile },
  })
  for (const bad of [
    false,
    null,
    {},
    '',
    '  ',
    keys,
    join(base, 'private-sentinel'),
    'test\u0000path',
    '//server/private-sentinel',
  ])
    await reject({ teams: [change(a, bad)] }, /regular credential file/)
  for (const duplicate of [file, a.gitea.credentialFile, resolve(base, a.matrix.credentialFile)])
    await reject({ teams: [change(a, duplicate)] }, /separate credential files/)
  const key = resolve(base, a.gitea.credentialFile)
  const hard = join(base, 'alternate')
  const symbolic = join(base, 'links')
  await fs.link(key, hard)
  await fs.symlink(keys, symbolic, process.platform === 'win32' ? 'junction' : 'dir')
  for (const duplicate of [key, hard, join(symbolic, 'gitea1')])
    await reject({ teams: [a, change(b, duplicate)] }, /separate credential files/)
})

test('configuration and filesystem errors do not disclose input values', async (t) => {
  const { file } = await fixture(t)
  for (const bytes of [null, '{"private-sentinel":', Buffer.from([0xff]), Buffer.alloc(1048577)]) {
    if (bytes) await fs.writeFile(file, bytes)
    await assert.rejects(portfolioConfig(file), (error) => {
      assert.match(error.message, /portfolio configuration/)
      assert.doesNotMatch(error.stack, /private-sentinel/)
      return true
    })
  }
})
