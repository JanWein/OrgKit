import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connectionPin, destinationPin, workerBinding } from '../core/connections.js'
import { read } from '../core/io.js'

const vectors = await read(new URL('../examples/interop/connection-vectors.json', import.meta.url))

for (const vector of vectors) {
  test('worker connection pins from resolved references in ' + vector.label, () => {
    const reordered = {}
    for (const key of ['secrets', 'secretFiles', 'paths']) {
      reordered[key] = Object.fromEntries(Object.entries(vector[key] || {}).reverse())
    }
    for (const refs of [vector, reordered]) {
      const pin = connectionPin(vector.provider, vector.package, vector.id, refs)
      assert.equal(pin, vector.pin ?? vector.connection)
      const connection = destinationPin(pin, vector.destination)
      assert.equal(connection, vector.connection)
      assert.equal(workerBinding(vector.workerPin, connection), vector.workerBinding)
    }
  })
}
