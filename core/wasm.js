// The guest receives JSON bytes through a bounded memory import. It has no WASI,
// filesystem, clock, environment, networking or JavaScript function imports.
import { readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { ensure, MAX_BYTES, optional, parse, sha, write } from './io.js'

async function execute() {
  const bytes = await readFile(process.argv[2])
  ensure(bytes.length <= MAX_BYTES && sha(bytes) === process.argv[3], 'Invalid Wasm artifact')
  const module = await WebAssembly.compile(bytes)
  const imports = WebAssembly.Module.imports(module)
  ensure(
    imports.length === 1 &&
      imports[0].kind === 'memory' &&
      imports[0].module === 'orgkit' &&
      imports[0].name === 'memory',
    'Wasm imports must be limited to orgkit.memory',
  )
  const memory = new WebAssembly.Memory({ initial: 64, maximum: 256 })
  const { exports } = await WebAssembly.instantiate(module, { orgkit: { memory } })
  const request = parse(readFileSync(0))
  const stateFile = 'wasm-state.json'
  const state = await optional(stateFile, null)
  const data = Buffer.from(JSON.stringify({ ...request, state }))
  ensure(data.length <= 2 * MAX_BYTES, 'Guest input too large')
  const ptr = exports.alloc(data.length)
  ensure(Number.isInteger(ptr) && ptr >= 0, 'Invalid allocator result')
  new Uint8Array(memory.buffer, ptr, data.length).set(data)
  const packed = exports.handle(ptr, data.length)
  const size = Number(packed & 0xffffffffn),
    offset = Number(packed >> 32n)
  ensure(
    size <= MAX_BYTES && offset >= 0 && offset + size <= memory.buffer.byteLength,
    'Guest result outside bounds',
  )
  const result = parse(Buffer.from(memory.buffer, offset, size))
  if (result.ok === true) {
    if (request.op === 'destroy') await rm(stateFile, { force: true })
    else if (['apply', 'invoke'].includes(request.op) && Object.hasOwn(result, 'state'))
      await write(stateFile, result.state)
  }
  delete result.state
  return result
}
try {
  console.log(JSON.stringify(await execute()))
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message }))
}
