import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const request = JSON.parse(readFileSync(0, 'utf8'))
const repo = process.env.ORGKIT_SECRET_CHECKOUT
function head() {
  if (!repo) throw Error()
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--verify', 'HEAD^{commit}'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw Error()
  return commit
}
let reply = { ok: false, error: 'Unsupported request' }
try {
  if (request.op === 'apply')
    reply = { ok: true, outputs: { revision: { project: request.inputs.project, commit: head() } } }
  if (request.op === 'status') reply = { ok: true, healthy: !!head() }
  if (request.op === 'destroy') reply = { ok: true }
} catch {
  reply =
    request.op === 'status'
      ? { ok: true, healthy: false }
      : { ok: false, error: 'Cannot read repository HEAD' }
}
console.log(JSON.stringify(reply))
