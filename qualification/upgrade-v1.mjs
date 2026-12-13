import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { read, write, sha } from '../core/io.js'
import assert from 'node:assert/strict'
assert.ok(process.argv[2], 'Supply the path to a separate installed 1.1.0 checkout')
const base = resolve(process.argv[2])
assert.equal((await read(resolve(base, 'package.json'))).version, '1.1.0')
const current = fileURLToPath(new URL('../', import.meta.url))
const old = resolve(base, 'bin/orgkit.js'),
  latest = resolve(current, 'bin/orgkit.js')
const oldRoot = resolve(base, 'examples/onboarding.json')
const dir = await mkdtemp(resolve(tmpdir(), 'orgkit-v1-upgrade-'))
const cli = async (path, ...args) =>
  JSON.parse(
    (await promisify(execFile)(process.execPath, [path, ...args], { cwd: dir, windowsHide: true }))
      .stdout,
  )
try {
  await cli(old, 'demo')
  await cli(old, 'lock', oldRoot, 'old.lock.json')
  const run = (path, state = 'live') =>
    cli(path, 'apply', oldRoot, '--locked', 'old.lock.json', '--state', state)
  const original = await run(old)
  const record = resolve(original.resources.find((s) => s.id === 'sales/crm').directory, 'crm.sqlite')
  const db = new DatabaseSync(record)
  try {
    assert.equal(
      db.prepare('update contacts set name=? where id=?').run('Upgrade fixture', 'c01').changes,
      1,
    )
  } finally {
    db.close()
  }
  const baseline = await run(old)
  assert.match(baseline.outputs.drafts[0].body, /Upgrade fixture/)
  await write(resolve(dir, 'stores.json'), { deployment: 'live' })
  const backup = await cli(old, 'backup', 'stores.json', 'checkpoint')
  const next = await run(latest)
  assert.deepEqual(next.outputs, baseline.outputs)
  const status = await cli(latest, 'status', '--state', 'live')
  assert.ok(status.every((s) => s.healthy))
  const model = await cli(latest, 'model', oldRoot, '--locked', 'old.lock.json')
  const release = await cli(latest, 'prepare', oldRoot, '--locked', 'old.lock.json')
  await assert.rejects(
    cli(latest, 'plan', resolve(current, 'examples/onboarding.json'), '--locked', 'old.lock.json'),
    /Root or inputs differ/,
  )
  await cli(latest, 'restore', 'checkpoint', 'restored', '--review', backup.sha256)
  const again = await run(old, 'restored/deployment')
  assert.deepEqual(again.outputs, baseline.outputs)
  assert.ok(
    again.resources.every((r) => resolve(r.directory).startsWith(resolve(dir, 'restored') + sep)),
  )
  const report = {
    from: '1.1.0',
    to: (await read(resolve(current, 'package.json'))).version,
    recovery: '1.1.0',
    lock: sha(await readFile(resolve(dir, 'old.lock.json'))),
    checkpoint: backup.sha256,
    editedRecordRetained: true,
    restoredToSeparateStorage: true,
    changedRootRejected: true,
    systems: model.systems.length,
    dependencies: release.dependencies,
    healthy: status.length,
  }
  console.log(JSON.stringify(report))
} finally {
  await rm(dir, { recursive: true, force: true })
}
