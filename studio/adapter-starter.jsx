import React, { useState } from 'react'
import { strToU8, zipSync } from 'fflate'
import { BadgeCheck, ChevronDown, FileArchive, LoaderCircle, Radio, Zap } from 'lucide-react'
import { api, lookup } from './model'
import './adapter-starter.css'

const release = (m) => m.name + '@' + m.version
const common = [
  'README.md',
  '.gitattributes',
  '.gitignore',
  'component.json',
  'contracts.json',
  'adapter/LICENSE',
  'adapter/routes.json',
]
const implementations = {
  node: ['adapter/adapter.mjs', 'adapter/handlers.mjs', 'adapter/provider.mjs'],
  python: ['adapter/adapter.py', 'adapter/handlers.py', 'adapter/orgkit_provider.py'],
}

function verifyContracts(text, request, ports) {
  let actual
  const changed = 'The source or one of its contracts changed. Reload the catalog and try again.'
  try {
    actual = JSON.parse(text)
  } catch {
    throw new Error('The project contains an unreadable contracts.json. Download cancelled.')
  }
  const matches = (pin, record) =>
    pin?.ref === release(record.manifest) && pin.sha256 === record.sha256 && pin.signer === record.signer
  if (
    actual?.language !== request.language ||
    actual.source?.ref !== request.from ||
    actual.source.sha256 !== request.sha256 ||
    actual.source.signer !== request.signer
  )
    throw new Error(changed)
  for (const [kind, expected] of Object.entries(ports)) {
    const received = actual[kind]
    if (!received || Object.keys(received).length !== expected.length) throw new Error(changed)
    for (const { port, ref, record } of expected) {
      const pin = received[port]
      if (pin?.request !== ref || !matches(pin, record)) throw new Error(changed)
    }
  }
}

function downloadProject(request, project, ports) {
  if (!project || Object.keys(request).some((key) => project[key] !== request[key]))
    throw new Error('The project does not match your selection. Refresh the catalog and try again.')
  const { files } = project
  const paths = [...common, ...implementations[request.language]]
  // Only these literal paths can become ZIP entries, including on Windows.
  if (
    !files ||
    Object.keys(files).length !== paths.length ||
    paths.some((path) => !Object.hasOwn(files, path) || typeof files[path] !== 'string')
  )
    throw new Error('The project has missing or unexpected files. Download cancelled.')
  verifyContracts(files['contracts.json'], request, ports)
  const contents = Object.fromEntries(
    paths.map((path) => ['orgkit-adapter/' + path, strToU8(files[path])]),
  )
  const archive = new Blob([zipSync(contents, { level: 6 })], { type: 'application/zip' })
  const link = document.createElement('a')
  link.download = request.name.replace('/', '-') + '-' + request.language + '.zip'
  link.href = URL.createObjectURL(archive)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  return link.download
}

function Operations({ title, icon, names }) {
  return (
    <div>
      <h4>
        {icon}
        {title} <span>{names.length}</span>
      </h4>
      {names.length ? (
        <ul>
          {names.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
      ) : (
        <small>None declared</small>
      )}
    </div>
  )
}

export default function AdapterStarter({ record, records, catalog, back, busy, setBusy }) {
  const { manifest, sha256, signer } = record
  const from = release(manifest)
  const [name, setName] = useState('my-team/' + manifest.name.split('/')[1])
  const [language, setLanguage] = useState('node')
  const [error, setError] = useState('')
  const [download, setDownload] = useState('')
  const invalid = !/^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}$/.test(name)
    ? 'Use publisher/name. Start each part with a lowercase letter and use up to 48 lowercase letters, digits or hyphens.'
    : records.some((item) => item.manifest.name === name)
      ? 'This package name is already in your catalog. Choose a different name.'
      : ''
  // Drafting uses the current catalog, independently of any deployment lock.
  const missing = []
  function resolvePorts(requests) {
    return Object.entries(requests || {}).map(([port, ref]) => {
      const cap = lookup(catalog, ref)
      const record = cap?.kind === 'Capability' && records.find((r) => r.manifest === cap)
      if (!record) missing.push(ref)
      return { port, ref, record }
    })
  }
  const ports = {
    requires: resolvePorts(manifest.requires),
    provides: resolvePorts(manifest.kind === 'Capability' ? { value: from } : manifest.provides),
  }
  const actions = []
  const events = []
  for (const { port, record } of ports.provides) {
    if (!record) continue
    const cap = record.manifest
    for (const key of Object.keys(cap.actions || {}).sort()) actions.push(port + '.' + key)
    for (const key of Object.keys(cap.events || {}).sort()) events.push(port + '.' + key)
  }
  function reset() {
    setError('')
    setDownload('')
  }
  async function submit(event) {
    event.preventDefault()
    if (busy || invalid || missing.length) return
    reset()
    setBusy(true)
    try {
      const request = { name, language, from, sha256, signer }
      const project = await api('draftadapter', request)
      setDownload(downloadProject(request, project, ports))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="adapter-starter" onSubmit={submit} onChange={reset}>
      <div className="body">
        <details className="adapter-proof">
          <summary>
            <BadgeCheck aria-hidden="true" />
            <span>
              Verified {manifest.kind.toLowerCase()}
              <code>{from}</code>
            </span>
            <span>Signing details</span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <dl>
            <dt>Publisher key fingerprint (SHA-256)</dt>
            <dd>{signer}</dd>
            <dt>Manifest SHA-256</dt>
            <dd>{sha256}</dd>
          </dl>
        </details>
        <label>
          Publisher and name
          <input
            autoFocus
            required
            value={name}
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!invalid}
            aria-describedby="adapter-name-help"
          />
        </label>
        <small id="adapter-name-help" aria-live="polite" className={invalid ? 'invalid' : undefined}>
          {invalid || 'Choose a new package name in a namespace you control.'}
        </small>
        <fieldset disabled={busy}>
          <legend>Implementation language</legend>
          <div>
            {['node', 'python'].map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="language"
                  value={value}
                  checked={value === language}
                  onChange={() => setLanguage(value)}
                />
                {value === 'node' ? 'Node.js' : 'Python'}
                <code aria-hidden="true">{value === 'node' ? '.mjs' : '.py'}</code>
              </label>
            ))}
          </div>
        </fieldset>
        {missing.length ? (
          <p role="alert">
            Missing verified capabilities for {missing.join(', ')}. Refresh your catalog.
          </p>
        ) : (
          <section aria-label="Declared operations" className="adapter-operations">
            <Operations title="Actions" icon={<Zap aria-hidden="true" />} names={actions} />
            <Operations title="Events" icon={<Radio aria-hidden="true" />} names={events} />
          </section>
        )}
        <p>
          The ZIP includes the component manifest, contracts, SDK and handler stubs. Nothing is installed
          or published.
        </p>
      </div>
      {error && <div role="alert">{error}</div>}
      {download && (
        <div role="status">Download started for {download}. Open README.md to get started.</div>
      )}
      <footer>
        <button type="button" className="secondary" disabled={busy} onClick={back}>
          Back to manifest
        </button>
        <button className="primary" type="submit" disabled={busy || !!invalid || !!missing.length}>
          {busy ? (
            <LoaderCircle aria-hidden="true" className="spin" />
          ) : (
            <FileArchive aria-hidden="true" />
          )}
          {busy ? 'Preparing ZIP…' : 'Download ZIP'}
        </button>
      </footer>
    </form>
  )
}
