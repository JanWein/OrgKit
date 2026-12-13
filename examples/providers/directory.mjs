// Standalone adapter. It imports no OrgKit code and owns only its working directory.
import { readFileSync, writeFileSync, existsSync, rmSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const request = JSON.parse(readFileSync(0, 'utf8'))
const { op, inputs, version } = request
const sample = [
  ['c01', 'Emilia Chen', 'emilia@example.org', 'Customer', 'Europe'],
  ['c02', 'Sam Rivera', 'sam@example.org', 'Lead', 'Americas'],
  ['c03', 'Anika Patel', 'anika@example.org', 'Customer', 'Americas'],
  ['c04', 'Noah Keller', 'noah@example.org', 'Customer', 'Europe'],
  ['c05', 'Jules Roy', 'jules@example.org', 'Lead', 'Europe'],
]
function selectContacts() {
  if (request.package === 'atlas/contact-list') return inputs.records
  const db = new DatabaseSync('crm.sqlite')
  try {
    db.exec('BEGIN IMMEDIATE')
    const level = db.prepare('PRAGMA user_version').get().user_version
    if (level === 0) {
      db.exec(
        'CREATE TABLE contacts (id TEXT PRIMARY KEY, name TEXT, email TEXT, stage TEXT, region TEXT)',
      )
      const insert = db.prepare('INSERT INTO contacts VALUES (?,?,?,?,?)')
      for (const row of sample) insert.run(...row)
      db.exec('PRAGMA user_version=1')
    }
    if (version === '1.1.0' && level < 2)
      db.exec('CREATE INDEX by_region ON contacts(region); PRAGMA user_version=2')
    if (request.migration) {
      db.exec('DELETE FROM contacts')
      const insert = db.prepare('INSERT INTO contacts VALUES (?,?,?,?,?)')
      for (const row of request.migration.snapshot)
        insert.run(row.id, row.name, row.email, row.stage, row.region)
    }
    const rows = db
      .prepare("SELECT id,name,email,stage,region FROM contacts WHERE ?='All' OR region=? ORDER BY id")
      .all(inputs.region, inputs.region)
    db.exec('COMMIT')
    return rows
  } finally {
    db.close()
  }
}
function handle() {
  const snapshot = 'contacts.json'
  if (op === 'snapshot' && request.package === 'atlas/sqlite-crm') {
    const db = new DatabaseSync('crm.sqlite', { readOnly: true })
    try {
      return {
        snapshot: db.prepare('SELECT id,name,email,stage,region FROM contacts ORDER BY id').all(),
      }
    } finally {
      db.close()
    }
  }
  if (op === 'destroy') {
    for (const file of [snapshot, snapshot + '.tmp', 'crm.sqlite', 'crm.sqlite-journal'])
      rmSync(file, { force: true })
    return {}
  }
  if (op === 'apply') {
    const contacts = selectContacts()
    writeFileSync(snapshot + '.tmp', JSON.stringify(contacts, null, 2))
    renameSync(snapshot + '.tmp', snapshot)
    return { outputs: { contacts }, summary: contacts.length + ' contacts' }
  }
  const contacts = JSON.parse(readFileSync(snapshot, 'utf8'))
  if (op === 'status')
    return {
      healthy: request.package !== 'atlas/sqlite-crm' || existsSync('crm.sqlite'),
      summary: contacts.length + ' contacts',
    }
  if (op === 'invoke' && request.action === 'search') {
    const term = request.input.query.toLowerCase()
    return { output: contacts.filter((c) => (c.name + ' ' + c.email).toLowerCase().includes(term)) }
  }
  throw new Error('Unsupported request')
}
try {
  console.log(JSON.stringify({ ok: true, ...handle() }))
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message }))
}
