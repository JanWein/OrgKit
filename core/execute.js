import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { relative, sep } from 'node:path'
import { readFile } from 'node:fs/promises'
import { ensure, MAX_BYTES, parse } from './io.js'

export async function executeLocal(grant, request, dir) {
  ensure(['node', 'python', 'wasm'].includes(grant.runner), 'Expected a local adapter')
  let cmd = grant.runner === 'python' ? 'python' : process.execPath
  let args =
    grant.runner === 'wasm'
      ? [
          '--max-old-space-size=64',
          '--wasm-max-mem-pages=256',
          '--wasm-max-table-size=65536',
          fileURLToPath(new URL('./wasm.js', import.meta.url)),
          grant.file,
          grant.sha256,
        ]
      : [grant.file]
  const env = { PATH: process.env.PATH, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }
  if (grant.destination) env.ORGKIT_DESTINATION = grant.destination
  for (const name of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR'])
    if (process.env[name]) env[name] = process.env[name]
  for (const [alias, name] of Object.entries(grant.secrets || {}))
    env['ORGKIT_SECRET_' + alias] = process.env[name]
  // Pass the reviewed path itself. A secret file instead supplies its
  // current contents, so it remains suitable for credential rotation.
  for (const [alias, path] of Object.entries(grant.paths || {})) env['ORGKIT_SECRET_' + alias] = path
  for (const [alias, path] of Object.entries(grant.secretFiles || {})) {
    const value = (
      await readFile(path, 'utf8').catch(() => {
        throw new Error('Cannot read mounted secret')
      })
    ).trimEnd()
    ensure(value.length > 0 && value.length <= 8192 && !value.includes('\0'), 'Invalid mounted secret')
    env['ORGKIT_SECRET_' + alias] = value
  }
  const instance = grant.container ? 'orgkit-' + randomUUID() : null
  if (grant.container) {
    ensure(
      grant.inventoryRoot && grant.runner !== 'wasm' && !grant.secrets,
      'Containers require a reviewed native bundle without secrets',
    )
    const entry = '/bundle/' + relative(grant.inventoryRoot, grant.file).split(sep).join('/')
    ensure(![dir, grant.inventoryRoot].some((s) => s.includes(',')), 'Unsupported container mount path')
    cmd = 'docker'
    const uid = process.getuid?.() || 1000,
      gid = process.getgid?.() || 1000
    args = [
      'run',
      '--rm',
      '--name',
      instance,
      '--pull=never',
      '-i',
      '--read-only',
      '--network=none',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--memory=128m',
      '--pids-limit=32',
      '--cpus=1',
      '--user=' + uid + ':' + gid,
      '--mount',
      'type=bind,src=' + grant.inventoryRoot + ',dst=/bundle,readonly',
      '--mount',
      'type=bind,src=' + dir + ',dst=/state',
      '-w',
      '/state',
      '--entrypoint',
      grant.runner === 'node' ? 'node' : 'python3',
      grant.container,
      entry,
    ]
  }
  const payload = JSON.stringify(request)
  ensure(Buffer.byteLength(payload) <= MAX_BYTES, 'Provider request exceeds 1 MiB')
  return new Promise((ok, fail) => {
    const child = spawn(cmd, args, { cwd: dir, env, windowsHide: true, shell: false })
    const chunks = []
    let size = 0,
      reason
    function abort(message) {
      if (reason) return
      reason = message
      child.kill('SIGKILL')
      if (instance) {
        const cleanup = spawn('docker', ['rm', '--force', instance], {
          env,
          stdio: 'ignore',
          timeout: 5000,
          windowsHide: true,
        })
        cleanup.on('error', () => {})
      }
    }
    const timeout = setTimeout(() => abort('Provider timed out'), 15000)
    child.on('error', (e) => {
      reason = e.message
    })
    child.stdin.on('error', () => {})
    child.stderr.resume()
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BYTES) abort('Provider response exceeds 1 MiB')
      else chunks.push(chunk)
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      try {
        ensure(!reason, reason)
        ensure(code === 0, 'Provider exited with code ' + code)
        const result = parse(Buffer.concat(chunks), 'Provider')
        ensure(
          result?.ok === true,
          !grant.connection && typeof result?.error === 'string'
            ? result.error.slice(0, 400)
            : 'Provider failed',
        )
        ok(result)
      } catch (e) {
        fail(e)
      }
    })
    child.stdin.end(payload)
  })
}
