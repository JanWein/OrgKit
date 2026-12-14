// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { test } from 'node:test'
import { invoke } from './invoke.mjs'

async function fixture(t, source, language = 'node') {
  const root = await mkdtemp(join(tmpdir(), 'orgkit invoke-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const bundle = join(root, 'bundle')
  const cwd = join(root, 'case')
  await mkdir(bundle)
  await mkdir(cwd)
  const entry = join(bundle, language === 'node' ? 'adapter.mjs' : 'adapter.py')
  await writeFile(entry, source)
  const request = {
    apiVersion: 'orgkit/provider-v1',
    id: 'ops/check',
    package: 'acme/test',
    version: '1.0.0',
    op: 'invoke',
    port: 'queue',
    action: 'recent',
    input: { note: 'Prüfung 💡' },
  }
  return { entry, language, cwd, request }
}

function environment(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const old = process.env[name]
    process.env[name] = value
    t.after(() => {
      if (old === undefined) delete process.env[name]
      else process.env[name] = old
    })
  }
}

test('one UTF-8 request and a private case environment per invocation', async (t) => {
  const options = await fixture(
    t,
    `
    import { readFileSync, existsSync, writeFileSync } from 'node:fs'
    import { delimiter, isAbsolute } from 'node:path'
    const request = JSON.parse(readFileSync(0, 'utf8'))
    const cwd = process.cwd()
    const env = process.env
    const privateTmp = ['TMP', 'TEMP', 'TMPDIR'].every(k => env[k] === cwd)
    const clean = !Object.keys(env).some(k => k.startsWith('ORGKIT_') || k === 'UNRELATED_TOKEN')
    const search = env.PATH.split(delimiter).every(p => isAbsolute(p) && p !== cwd)
    const previous = existsSync('receipt')
    writeFileSync('receipt','ok')
    console.error('private diagnostic')
    console.log(JSON.stringify({ok:true,output:{request,cwd,privateTmp,clean,search,previous,pending:42}}))
  `,
  )
  environment(t, {
    ORGKIT_SECRET_TOKEN: 'synthetic',
    ORGKIT_DESTINATION: 'https://example.invalid/',
    UNRELATED_TOKEN: 'synthetic',
    PATH: ['', '.', options.cwd, await realpath(options.cwd), process.env.PATH].join(delimiter),
  })
  for (const previous of [false, true]) {
    assert.deepEqual(await invoke(options), {
      ok: true,
      output: {
        request: options.request,
        cwd: await realpath(options.cwd),
        privateTmp: true,
        clean: true,
        search: true,
        previous,
        pending: 42,
      },
    })
  }
})

test('only an explicit handled failure counts as adapter rejection', async (t) => {
  const options = await fixture(
    t,
    `
    import { readFileSync } from 'node:fs'
    const { input } = JSON.parse(readFileSync(0, 'utf8'))
    console.error('private diagnostic')
    if (input.overflow) process.stdout.write(' '.repeat(1024 * 1024))
    if (input.badByte) {
      process.stdout.write('{"ok":true,"output":"')
      process.stdout.write(Buffer.from([0xff]))
    }
    process.stdout.write(input.text)
    process.exitCode = input.code || 0
  `,
  )
  const run = (input) => invoke({ ...options, request: { ...options.request, input } })
  const failure = { ok: false, error: 'Rejected' }
  assert.deepEqual(await run({ text: JSON.stringify(failure) }), failure)
  for (const input of [
    { text: '{"ok":false}' },
    { text: '{"ok":false,"error":" "}' },
    { text: '{"ok":false,"error":"private","output":{}}' },
    { text: '{"ok":true,"pending":null}' },
    { text: '{"ok":true,"error":"private"}' },
    { text: '{"ok":false,"\\u006fk":true}' },
    { text: '{"ok":true,"output":{"x":1,"x":2}}' },
    { text: '{"ok":true}{"ok":true}' },
    { text: '"}', badByte: true },
    { text: 'private unparseable data' },
    { text: '{"ok":true}', code: 1 },
    { text: '{"ok":true}', overflow: true },
    { text: '💡'.repeat(262144) },
  ]) {
    await assert.rejects(run(input), (error) => {
      assert.doesNotMatch(error.message, /private|Prüfung|💡/)
      return true
    })
  }
})

test('a process still running after 15 seconds is terminated', async (t) => {
  const options = await fixture(t, 'setInterval(() => {}, 1000)')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const result = invoke(options)
  t.mock.timers.tick(15000)
  await assert.rejects(result, /timed out/)
})

test('Python imports from the bundle without writing bytecode', async (t) => {
  const options = await fixture(
    t,
    `import json, sys, helper
print(json.dumps({"ok": True, "output": helper.note(json.load(sys.stdin))}))
`,
    'python',
  )
  const bundle = dirname(options.entry)
  await writeFile(join(bundle, 'helper.py'), 'def note(r): return r["input"]["note"]\n')
  assert.deepEqual(await invoke(options), { ok: true, output: options.request.input.note })
  assert(!existsSync(join(bundle, '__pycache__')))
})

test('the offline container command mounts only the reviewed bundle and writable case', async (t) => {
  const options = await fixture(t, '')
  const bin = dirname(options.cwd)
  const docker = join(bin, process.platform === 'win32' ? 'docker.exe' : 'docker')
  await writeFile(docker, 'stub', { mode: 0o700 })
  environment(t, { PATH: bin, DOCKER_HOST: 'unused', ORGKIT_SECRET_TOKEN: 'synthetic' })
  const { spawn } = childProcess
  const mock = t.mock.method(childProcess, 'spawn', (_file, _args, settings) =>
    spawn(process.execPath, ['-e', `process.stdin.resume(); console.log('{"ok":true}')`], settings),
  )
  const container = 'node:24@sha256:' + 'a'.repeat(64)
  for (const invalid of ['node:latest', '--flag@sha256:' + 'a'.repeat(64)])
    await assert.rejects(invoke({ ...options, container: invalid }), /configuration/)
  assert.deepEqual(await invoke({ ...options, container }), { ok: true })
  assert.equal(mock.mock.callCount(), 1)
  const [cmd, args, settings] = mock.mock.calls[0].arguments
  assert.equal(cmd, docker)
  assert.equal(settings.shell, false)
  assert.equal(settings.env.DOCKER_HOST, undefined)
  assert.equal(settings.env.ORGKIT_SECRET_TOKEN, undefined)
  assert.equal(args[0], '--config')
  assert(!existsSync(args[1]))
  for (const flag of [
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
  ])
    assert(args.includes(flag))
  assert.deepEqual(
    args.filter((arg) => arg.startsWith('type=bind,')),
    [
      'type=bind,src=' + (await realpath(dirname(options.entry))) + ',dst=/bundle,readonly',
      'type=bind,src=' + (await realpath(options.cwd)) + ',dst=/state',
    ],
  )
  assert.deepEqual(args.slice(-4), ['--entrypoint', 'node', container, '/bundle/adapter.mjs'])
})

test('rejects unknown runners and relative Python lookup before execution', async (t) => {
  const options = await fixture(t, 'print("unused")', 'python')
  environment(t, { PATH: ['', '.', options.cwd, await realpath(options.cwd)].join(delimiter) })
  for (const extra of [{}, { language: 'shell' }, { entry: 'adapter.py' }])
    await assert.rejects(invoke({ ...options, ...extra }), /configuration/)
})
