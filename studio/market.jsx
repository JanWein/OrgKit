import React, { useState, useRef } from 'react'
import { BadgeCheck, Search, Plus, TriangleAlert } from 'lucide-react'
import { api } from './model'

function Offer({ item, records, add, inspect }) {
  const { name, version, title, kind, publisher: p, offers, requires, sha256, listing, indexes } = item
  const local = records.find((r) => r.manifest.name === name && r.manifest.version === version)
  const conflict = item.conflictingKeys || item.conflictingDigests
  const matches =
    local && local.signer === p.fingerprint && local.sha256 === sha256 && local.manifest.kind === kind
  const available = matches && !conflict
  return (
    <article>
      <div className="offer-title">
        <strong>
          {matches ? local.manifest.title : title} · {version}
        </strong>
        {kind && <small>{kind}</small>}
      </div>
      <span>
        {name} · {p.owner} · {p.license}
      </span>
      {item.description && <span>{item.description}</span>}
      {!!offers.length && <span>Provides {offers.join(', ')}</span>}
      {!!requires.length && <span>Requires {requires.join(', ')}</span>}
      {conflict && (
        <div className="offer-alert">
          <TriangleAlert /> {item.conflictingKeys ? 'Multiple keys claim this namespace. ' : ''}
          {item.conflictingDigests ? 'Different digests claim this release. ' : ''}
          Check with your operator.
        </div>
      )}
      <details>
        <summary>Source and fingerprint</summary>
        <div>Index · {indexes.join(', ')}</div>
        <div>Registry · {p.location}</div>
        <div>Source · {p.source}</div>
        <div>{p.compatibility || 'No compatibility report supplied'}</div>
        <div>Expires {p.expires}</div>
        <div>
          Key <code>SHA-256 {p.fingerprint}</code>
        </div>
        {sha256 && (
          <div>
            Release <code>{sha256}</code>
          </div>
        )}
        <div>
          Listing <code>{listing}</code>
        </div>
      </details>
      {available ? (
        <>
          <div className="offer-match">
            <BadgeCheck /> Key and release match your catalog
          </div>
          <div className="market-controls">
            {['Component', 'Blueprint'].includes(kind) && (
              <button
                className="primary"
                onClick={() => add(local.manifest)}
                aria-label={'Add ' + name + '@' + version + ' to blueprint'}
              >
                <Plus />
                Add to blueprint
              </button>
            )}
            <button className="secondary" onClick={() => inspect(local.manifest)}>
              Inspect release
            </button>
          </div>
        </>
      ) : (
        !conflict && (
          <span>
            {!sha256
              ? 'Ask for a detailed listing to verify this release.'
              : local
                ? 'The signing key or digest differs from the local release.'
                : 'Requires operator review before use.'}
          </span>
        )
      )}
    </article>
  )
}

export function DirectoryExplorer({ enabled, records, add, inspect }) {
  const [results, setResults] = useState(null)
  const [query, search] = useState('')
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pages, setPages] = useState([])
  const serial = useRef(0)
  async function find(input, words, history = []) {
    const attempt = ++serial.current
    setError('')
    setBusy(true)
    setResults(null)
    try {
      if (input?.size > 1024 * 1024) throw Error('Choose a directory smaller than 1 MiB.')
      const legacy = enabled === undefined && input
      const result = await api(legacy ? 'discover' : 'search', {
        query: words,
        offset: history.at(-1) || 0,
        ...(input ? { profiles: JSON.parse(await input.text()) } : {}),
      })
      if (legacy) {
        result.total = result.matches.length
        result.matches = result.matches
          .slice(0, 50)
          .map((m) => ({ ...m, indexes: ['upload'], listing: 'Legacy profile' }))
        result.next = null
      }
      if (attempt === serial.current) {
        setResults(result)
        setPages(history)
      }
    } catch (e) {
      if (attempt === serial.current) setError(e.message)
    } finally {
      if (attempt === serial.current) setBusy(false)
    }
  }
  return (
    <details className="publisher-directory">
      <summary>Compare independent publishers</summary>
      <p>
        Search signed listings. Verify ownership independently before trusting a key. Adding a local
        match changes the draft only.
      </p>
      <label>
        Upload a profile or directory
        <input
          type="file"
          aria-label="Publisher directory"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files[0]
            if (f) {
              setFile(f)
              search('')
              find(f, '')
            }
          }}
        />
      </label>
      {(file || enabled) && (
        <form
          className="market-controls"
          onSubmit={(e) => {
            e.preventDefault()
            find(file, query)
          }}
        >
          <input
            type="search"
            aria-label="Search publisher offers"
            placeholder="Capability, publisher or release"
            maxLength="160"
            value={query}
            onChange={(e) => {
              const value = e.target.value
              search(value)
              if (file) find(file, value)
              else {
                setResults(null)
                serial.current++
                setBusy(false)
              }
            }}
          />
          <button className="secondary" disabled={busy}>
            <Search />
            {file ? 'Search file' : 'Search indexes'}
          </button>
        </form>
      )}
      {file && enabled && (
        <button
          className="link"
          onClick={() => {
            setFile(null)
            find(null, query)
          }}
        >
          Switch to configured indexes
        </button>
      )}
      {busy && <p role="status">Checking signatures…</p>}
      {error && <p role="alert">{error}</p>}
      {results && (
        <>
          <p role="status">
            {results.total} {results.total === 1 ? 'match' : 'matches'} · {results.errors.length}{' '}
            {file
              ? results.errors.length === 1
                ? 'invalid profile'
                : 'invalid profiles'
              : results.errors.length === 1
                ? 'index warning'
                : 'index warnings'}{' '}
            · No trust changes
          </p>
          {!file && <p>{results.sources.map((s) => s.name + ' (' + s.accepted + ')').join(' · ')}</p>}
          {results.errors.map((e, i) => (
            <p key={i} role="alert">
              {e.source}
              {e.index != null ? ' #' + (e.index + 1) : ''} · {e.error}
            </p>
          ))}
          {results.matches.map((item, i) => (
            <Offer key={item.listing + i} item={item} records={records} add={add} inspect={inspect} />
          ))}
          <div className="market-controls">
            {pages.length > 0 && (
              <button className="secondary" onClick={() => find(file, query, pages.slice(0, -1))}>
                Previous releases
              </button>
            )}
            {results.next !== null && (
              <button className="secondary" onClick={() => find(file, query, [...pages, results.next])}>
                More releases
              </button>
            )}
          </div>
        </>
      )}
    </details>
  )
}
