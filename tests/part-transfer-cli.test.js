// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { openCatalog } from '../core/registry.js'
import { scratch } from './support.js'

const cli = resolve('bin/orgkit.js')
const policy = resolve('examples/project-directory/sample/policy.json')
const desk = 'forge/triage@1.1.0'
const revision = 'forge/revision@1.0.0'
const contract = 'head=' + revision
const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], { windowsHide: true })
const result = async (...args) => JSON.parse((await run(...args)).stdout)
const absent = (path) => assert.rejects(stat(path), { code: 'ENOENT' })

test('a team part travels through two CLI reviews and remains a part in the offline recipient catalog', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'team part.json')
  const folder = resolve(base, 'team catalog')
  const pack = ['pack-blueprint', desk, file, '--policy', policy]
  await assert.rejects(run(...pack), /binding head/)
  const preview = await result(...pack, '--part')
  assert.equal(preview.part, true)
  assert.deepEqual(preview.adapters, [])
  assert.equal(preview.providerGrantsAdded, 0)
  const { sha256, signer } = (await openCatalog(policy)).packages.get(revision)
  assert.deepEqual(preview.parentPorts, { head: { request: revision, ref: revision, sha256, signer } })
  await absent(file)
  const exported = await result(...pack, '--part', '--contract', contract, '--review', preview.review)
  assert.equal(exported.sha256, preview.sha256)
  const unpack = ['unpack-blueprint', file, folder, '--policy', policy, '--sha256', preview.sha256]
  await assert.rejects(run(...unpack))
  const receipt = await result(...unpack, '--part')
  assert.deepEqual(receipt.parentPorts, preview.parentPorts)
  assert.deepEqual(receipt.releases, preview.releases)
  assert.notEqual(receipt.review, preview.review)
  await assert.rejects(run(...unpack, '--part', '--review', preview.review))
  await absent(folder)
  const imported = await result(...unpack, '--part', '--review', receipt.review)
  const catalog = await openCatalog(resolve(folder, 'policy.json'))
  assert.equal(imported.providerGrantsAdded, 0)
  assert.deepEqual(catalog.policy.providers, {})
  assert.equal(catalog.packages.get(revision).sha256, sha256)
  assert.deepEqual(catalog.packages.get(desk).manifest.requires, { head: revision })
  const draft = resolve(base, 'starter')
  const source = ['--policy', resolve(folder, 'policy.json')]
  await result('starter', 'blueprint', 'recipient/team', draft, ...source, '--from', desk)
  const design = await result('design', resolve(draft, 'blueprint.json'), '--part', ...source)
  assert.deepEqual(design.parentPorts, receipt.parentPorts)
})

test('the part CLI rejects ambiguous options, unrelated actions and malformed contracts before writing', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'package.json')
  const pack = ['pack-blueprint', desk, file, '--policy', policy, '--part']
  for (const extra of [
    ['--part'],
    ['--adapter', 'forge/project-adapter@1.0.0'],
    ['--policy', policy],
    ['--state', base],
    ['unexpected'],
    ['--contract', 'head=forge/revision@^1.0.0'],
    ['--contract', contract, '--contract', contract],
    ['--contract', 'head=' + revision + '='],
  ])
    await assert.rejects(run(...pack, ...extra), /Use pack-blueprint/)
  await assert.rejects(
    run('pack-blueprint', desk, file, '--policy', policy, '--contract', contract),
    /Use --contract/,
  )
  await absent(file)
  const project = 'forge/engineering-git-channel-log@1.1.0'
  const full = ['pack-blueprint', project, file, '--policy', policy]
  await assert.rejects(run(...full, '--part'))
  const preview = await result(...full)
  await result(...full, '--review', preview.review)
  const folder = resolve(base, 'unused')
  const unpack = [
    'unpack-blueprint',
    file,
    folder,
    '--part',
    '--sha256',
    preview.sha256,
    '--policy',
    policy,
  ]
  await assert.rejects(run(...unpack, '--contract', contract), /Use unpack-blueprint/)
  await assert.rejects(run(...unpack, '--part'), /Use unpack-blueprint/)
  await assert.rejects(run(...unpack))
  await absent(folder)
})

test('bind-part reviews an author’s project and saves a grant-free draft only on approval', async (t) => {
  const base = await scratch(t)
  const file = resolve(base, 'desk.json')
  const parent = resolve('examples/project-directory/parent.json')
  const folder = resolve(base, 'combined project')
  const reader = 'forge/git@1.0.0'
  const pack = ['pack-blueprint', desk, file, '--part', '--policy', policy]
  const offer = await result(...pack)
  await result(...pack, '--review', offer.review)
  const bind = [
    'bind-part',
    file,
    parent,
    folder,
    '--policy',
    policy,
    '--sha256',
    offer.sha256,
    '--include',
    reader,
  ]
  for (const extra of [
    ['--include', reader],
    ['--include', 'forge/git@^1.0.0'],
    ['--sha256', offer.sha256],
    ['--part'],
    ['other.json'],
  ])
    await assert.rejects(run(...bind, ...extra), /Use bind-part/)
  const preview = await result(...bind)
  assert.equal(preview.part, desk)
  assert.equal(preview.sha256, offer.sha256)
  assert.equal(preview.resources, 3)
  assert.equal(preview.approvals, 2)
  assert.equal(preview.providerGrantsAdded, 0)
  await assert.rejects(run(...bind, '--review', offer.review))
  await absent(folder)
  const saved = await result(...bind, '--review', preview.review)
  assert.equal(saved.output, resolve(folder, 'policy.json'))
  const catalog = await openCatalog(saved.output)
  assert.deepEqual(catalog.policy.providers, {})
  assert(catalog.packages.has(desk))
  assert(catalog.packages.has(reader))
  const design = await result('design', resolve(folder, 'draft.json'), '--policy', saved.output)
  assert.equal(design.resources.length, 3)
  assert.equal(design.workflows.length, 2)
  assert(design.workflows.every((item) => item.approval))
})
