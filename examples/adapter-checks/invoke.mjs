// SPDX-License-Identifier: MIT
import childProcess from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { accessSync, constants, lstatSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { limit, parse } from './json.mjs'

const image = /^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/

// Resolve Windows short names and junctions before excluding the working
// directories from PATH. Use the same spelling for the child and bind mounts.
const canonical = realpathSync.native

function outside(root, path) {
  const rel = relative(root, path)
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)
}

// Use absolute executable names even on Windows, where an implicit search can
// otherwise find a program left in the case directory by an earlier operation.
function programs(bundle, cwd) {
  function allowed(path) {
    try {
      const actual = canonical(path)
      return [path, actual].every((p) => outside(bundle, p) && outside(cwd, p))
    } catch {
      return false
    }
  }
  const paths = (process.env.PATH || '').split(delimiter).filter((p) => isAbsolute(p) && allowed(p))
  const executable = (name) => {
    for (const dir of paths) {
      const file = join(dir, process.platform === 'win32' ? name + '.exe' : name)
      try {
        accessSync(file, constants.X_OK)
        if (allowed(file) && statSync(file).isFile()) return file
      } catch {
        // Continue through the operator's PATH.
      }
    }
    throw Error()
  }
  return { PATH: paths.join(delimiter) || dirname(process.execPath), executable }
}

function command({ language, entry, cwd, container }) {
  const file = language === 'node' ? 'adapter.mjs' : language === 'python' ? 'adapter.py' : null
  if (!isAbsolute(entry) || !isAbsolute(cwd) || basename(entry) !== file || !lstatSync(entry).isFile())
    throw Error()
  const bundle = canonical(dirname(entry))
  cwd = canonical(cwd)
  if (!outside(bundle, cwd) || !outside(cwd, bundle) || !statSync(cwd).isDirectory()) throw Error()
  const { PATH, executable } = programs(bundle, cwd)
  const env = { PATH, TMP: cwd, TEMP: cwd, TMPDIR: cwd, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' }
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  const options = { cwd, env, windowsHide: true, shell: false }
  if (container === undefined)
    return {
      cmd: language === 'node' ? process.execPath : executable('python'),
      args: [join(bundle, file)],
      options,
    }

  if (
    typeof container !== 'string' ||
    !image.test(container) ||
    [bundle, cwd].some((p) => /[,"\r\n]/.test(p))
  )
    throw Error()
  const instance = 'orgkit-check-' + randomUUID()
  const args = [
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
    '--log-driver=none',
    '--user=' + (process.getuid?.() || 1000) + ':' + (process.getgid?.() || 1000),
    '--mount',
    'type=bind,src=' + bundle + ',dst=/bundle,readonly',
    '--mount',
    'type=bind,src=' + cwd + ',dst=/state',
    '-w',
    '/state',
    '--env=PYTHONUTF8=1',
    '--env=PYTHONDONTWRITEBYTECODE=1',
    '--env=TMPDIR=/state',
    '--env=TEMP=/state',
    '--env=TMP=/state',
    '--entrypoint',
    language === 'node' ? 'node' : 'python3',
    container,
    '/bundle/' + file,
  ]
  // A host Docker profile may select a remote context or inject proxy credentials.
  const cmd = executable('docker')
  const config = mkdtempSync(join(tmpdir(), 'orgkit-cli-'))
  return { cmd, args: ['--config', config, ...args], options, instance, config }
}

function run({ cmd, args, options, instance, config }, payload) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = childProcess.spawn(cmd, args, { ...options, stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      return reject(Error('Adapter process failed'))
    }
    const chunks = []
    let bytes = 0,
      failure
    function stop(message) {
      if (failure) return
      failure = Error(message)
      child.kill('SIGKILL')
      child.stdin.destroy()
      child.stdout.destroy()
    }
    const timer = setTimeout(() => stop('Adapter timed out'), 15000)
    const failed = () => stop('Adapter process failed')
    child.on('error', failed)
    child.stdin.on('error', failed)
    child.stdout.on('error', failed)
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > limit) stop('Adapter response exceeds 1 MiB')
      else chunks.push(chunk)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (failure && instance) {
        // Killing the Docker client alone can leave a running container behind.
        childProcess.execFile(
          cmd,
          ['--config', config, 'rm', '--force', instance],
          { ...options, timeout: 5000, killSignal: 'SIGKILL' },
          () => reject(failure),
        )
      } else if (failure || code !== 0) reject(failure || Error('Adapter process failed'))
      else resolve(Buffer.concat(chunks))
    })
    child.stdin.end(payload)
  })
}

export async function invoke(options) {
  let payload, launch
  try {
    payload = JSON.stringify(options.request)
    if (options.request?.apiVersion !== 'orgkit/provider-v1' || Buffer.byteLength(payload) > limit)
      throw Error()
    launch = command(options)
  } catch {
    throw Error('Invalid adapter request or runner configuration')
  }
  let bytes
  try {
    bytes = await run(launch, payload)
  } finally {
    if (launch.config) rmSync(launch.config, { recursive: true, force: true })
  }
  try {
    const reply = parse(bytes)
    if (!Object.hasOwn(reply, 'ok') || Object.hasOwn(reply, 'pending')) throw Error()
    if (reply.ok === true && !Object.hasOwn(reply, 'error')) return reply
    if (
      reply.ok === false &&
      Object.keys(reply).length === 2 &&
      typeof reply.error === 'string' &&
      reply.error.trim()
    )
      return reply
  } catch {
    // Neither parse diagnostics nor adapter data belong in a failure report.
  }
  throw Error('Invalid adapter response')
}
