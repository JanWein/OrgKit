import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ensure, MAX_BYTES, parse } from './io.js'

export function executeLocal(grant, request, dir) {
  ensure(['node', 'python', 'wasm'].includes(grant.runner), 'Expected a local adapter')
  const cmd = grant.runner === 'python' ? 'python' : process.execPath
  const args =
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
  const env = { PATH: process.env.PATH, PYTHONUTF8: '1' }
  for (const name of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR'])
    if (process.env[name]) env[name] = process.env[name]
  for (const [alias, name] of Object.entries(grant.secrets || {}))
    env['ORGKIT_SECRET_' + alias] = process.env[name]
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
          typeof result?.error === 'string' ? result.error.slice(0, 400) : 'Provider failed',
        )
        ok(result)
      } catch (e) {
        fail(e)
      }
    })
    child.stdin.end(payload)
  })
}
