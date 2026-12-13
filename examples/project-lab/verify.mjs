// SPDX-License-Identifier: MIT
// Read only the JSON from the disposable repository. Never run checkout code.
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
test('Das Projekt hat eine verantwortliche Person und einen Testplan', () => {
  const sha = process.env.SAMPLE_REVISION
  assert.match(sha, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
  const data = execFileSync('git', ['show', sha + ':projekt.json'], {
    windowsHide: true,
    encoding: 'utf8',
    maxBuffer: 8192,
  })
  const project = JSON.parse(data)
  assert.equal(project.name, 'werkstatt')
  assert(project.owner?.trim())
  assert(
    project.plan?.length > 0 && project.plan.every((step) => typeof step === 'string' && step.trim()),
  )
})
