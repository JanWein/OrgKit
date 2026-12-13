import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'

const js = `import { pending, runProvider } from './provider.mjs'
const check = r => pending(r.input)
await runProvider({
  actions: { queue: { check, echo: r => r.input } },
  apply: check, status: check, destroy: check, snapshot: check
})`
const py = `from orgkit_provider import pending, run_provider
def check(r):
    return pending(r["input"])
run_provider(
    actions={"queue": {"check": check, "echo": lambda r: r["input"]}},
    apply=check, status=check, destroy=check, snapshot=check
)`

for (const [language, executable, args] of [
  ['Node', process.execPath, ['--input-type=module', '--eval', js]],
  ['Python', 'python', ['-B', '-c', py]],
]) {
  test(language + ' SDK reserves pending responses for valid workflow actions', () => {
    const delivery = 'abcd0123'.repeat(8)
    function run(fields) {
      const request = {
        apiVersion: 'orgkit/provider-v1',
        op: 'invoke',
        port: 'queue',
        action: 'check',
        delivery,
        input: 5,
        ...fields,
      }
      const result = spawnSync(executable, args, {
        cwd: resolve('sdk'),
        input: JSON.stringify(request),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 15000,
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0)
      assert.equal(result.stderr, '')
      return JSON.parse(result.stdout)
    }

    for (const seconds of [1, 3600]) {
      assert.deepEqual(run({ input: seconds }), { ok: true, pending: { retryAfterSeconds: seconds } })
    }
    const output = { pending: { retryAfterSeconds: 5 } }
    assert.deepEqual(run({ action: 'echo', input: output }), { ok: true, output })
    assert.deepEqual(run({ action: 'echo', input: output, delivery: undefined }), { ok: true, output })

    const denied = { ok: false, error: 'Pending requires a workflow delivery' }
    for (const id of [
      undefined,
      delivery.slice(1),
      delivery.toUpperCase(),
      delivery + '\n',
      [delivery],
    ]) {
      assert.deepEqual(run({ delivery: id }), denied)
    }
    for (const op of ['apply', 'destroy', 'status', 'snapshot']) {
      assert.deepEqual(run({ op }), denied)
    }
    for (const seconds of [0, 3601, 1.5, true, 'private-value', null]) {
      assert.deepEqual(run({ input: seconds }), {
        ok: false,
        error: 'Expected an integer delay of 1 to 3600 seconds',
      })
    }
  })
}
