// A second publisher implementing the same directory contract plus two consumers.
import { readFileSync, writeFileSync, rmSync, renameSync, existsSync } from 'node:fs'

const request = JSON.parse(readFileSync(0, 'utf8'))
const { op, inputs, dependencies } = request
function save(file, content) {
  writeFileSync(file + '.tmp', content, { flush: true, mode: 0o600 })
  renameSync(file + '.tmp', file)
}
function csvCell(value) {
  const text = /^[\s]*[=+@-]/.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}
function apply() {
  let records = dependencies.source
  switch (request.package) {
    case 'relay/segment': {
      const contacts = records
        .filter((c) => inputs.stage === 'All' || c.stage === inputs.stage)
        .slice(0, inputs.limit)
      return { outputs: { contacts }, summary: contacts.length + ' matches' }
    }
    case 'relay/welcome': {
      const drafts = records.map((c) => ({
        to: c.email,
        subject: inputs.subject,
        body: `Hi ${c.name},\n\nWelcome to ${inputs.company}! We’re glad you’re here.\n\nThe ${inputs.company} team`,
      }))
      return { outputs: { drafts }, summary: drafts.length + ' drafts saved' }
    }
    case 'relay/export': {
      // Journal the event before replacing the CSV. A lost reply replays this
      // operation even if the current upstream selection has since changed.
      const journal = 'export-intent.json'
      if (request.operationId && existsSync(journal)) {
        const previous = JSON.parse(readFileSync(journal, 'utf8'))
        if (previous.id === request.operationId) {
          save('contacts.csv', previous.contents)
          return previous.result
        }
      }
      const delimiter = { Comma: ',', Semicolon: ';', Tab: '\t' }[inputs.delimiter]
      const columns = ['id', 'name', 'email', 'stage', 'region']
      const lines = [columns, ...records.map((c) => columns.map((k) => c[k]))]
      const file = { file: 'contacts.csv', rows: records.length }
      const contents = lines.map((row) => row.map(csvCell).join(delimiter)).join('\r\n') + '\r\n'
      const changed = !existsSync(file.file) || readFileSync(file.file, 'utf8') !== contents
      const events =
        request.version === '2.0.0' && changed ? [{ port: 'file', event: 'exported', data: file }] : []
      const result = { outputs: { file }, summary: file.rows + ' rows exported', events }
      if (request.operationId)
        save(journal, JSON.stringify({ id: request.operationId, contents, result }))
      if (changed) save(file.file, contents)
      return result
    }
    default:
      throw new Error('Unknown component')
  }
}
function handle() {
  const file = 'result.json'
  if (op === 'destroy') {
    for (const f of [file, 'contacts.csv', 'export-intent.json'])
      for (const suffix of ['', '.tmp']) rmSync(f + suffix, { force: true })
    return {}
  }
  if (op === 'apply') {
    const result = apply()
    save(file, JSON.stringify(result, null, 2))
    return result
  }
  const { outputs, summary } = JSON.parse(readFileSync(file, 'utf8'))
  if (op === 'status') return { healthy: !outputs.file || existsSync('contacts.csv'), summary }
  if (op === 'invoke' && request.action === 'summary') return { output: outputs.file }
  if (op === 'invoke' && request.action === 'search') {
    const term = request.input.query.toLowerCase()
    return {
      output: outputs.contacts.filter((c) => (c.name + ' ' + c.email).toLowerCase().includes(term)),
    }
  }
  throw new Error('Unsupported request')
}
try {
  console.log(JSON.stringify({ ok: true, ...handle() }))
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message }))
}
