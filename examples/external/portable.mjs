// An independent contacts implementation with portable JSON storage.
import { readFileSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs'
const req = JSON.parse(readFileSync(0, 'utf8'))
const file = 'records.json'
function persist(name, data) {
  writeFileSync(name + '.tmp', JSON.stringify(data), { mode: 0o600 })
  renameSync(name + '.tmp', name)
}
function handle() {
  if (req.op === 'destroy') {
    for (const name of [file, 'selection.json']) rmSync(name, { force: true })
    return {}
  }
  if (req.op === 'status') return { healthy: existsSync(file) && existsSync('selection.json') }
  if (req.op === 'apply' && (req.migration || !existsSync(file)))
    persist(file, req.migration?.snapshot || [])
  const rows = JSON.parse(readFileSync(file, 'utf8'))
  if (req.op === 'snapshot') return { snapshot: rows }
  if (req.op === 'apply') {
    const contacts = rows.filter((c) => req.inputs.region === 'All' || c.region === req.inputs.region)
    persist('selection.json', contacts)
    return { outputs: { contacts } }
  }
  if (req.op === 'invoke' && req.action === 'search') {
    const query = req.input.query.toLowerCase()
    return {
      output: JSON.parse(readFileSync('selection.json', 'utf8')).filter((c) =>
        (c.name + ' ' + c.email).toLowerCase().includes(query),
      ),
    }
  }
  throw Error('Unsupported request')
}
try {
  console.log(JSON.stringify({ ok: true, ...handle() }))
} catch {
  console.log(JSON.stringify({ ok: false, error: 'Directory operation failed' }))
}
