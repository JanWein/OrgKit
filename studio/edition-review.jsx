import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Download,
  FileJson,
  FileUp,
  GitCompareArrows,
  LoaderCircle,
  Monitor,
  ShieldCheck,
  X,
} from 'lucide-react'
import { EditionReport } from './edition-report.jsx'
import { download, formattedJson } from './model'
import './edition-review.css'

const empty = { file: null, hash: '' }
const limit = 32 * 1024 * 1024
const digest = /^[a-f0-9]{64}$/

function hashInput(value) {
  const hash = value
    .trim()
    .replace(/^sha256:\s*/i, '')
    .toLowerCase()
  return digest.test(hash) ? hash : value
}

function ready({ file, hash }) {
  return file && file.size > 0 && file.size <= limit && digest.test(hash)
}

// Demo archives come from the opt-in local launcher. Manual file selection
// always requires a separately supplied hash, even after loading an example.
function sampleFile({ name, base64, sha256 }) {
  if (!digest.test(sha256) || !base64 || base64.length > 4 * Math.ceil(limit / 3)) {
    throw Error('Invalid example')
  }
  const raw = atob(base64)
  if (!raw.length || raw.length > limit) throw Error('Invalid example length')
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i)
  const transfer = new DataTransfer()
  transfer.items.add(new File([bytes], name, { type: 'application/json' }))
  return { file: transfer.files[0], hash: sha256, selection: transfer.files }
}

function EditionFile({ previous = false, value, change }) {
  const chooser = useRef()
  const { file, hash, selection } = value
  useLayoutEffect(() => {
    if (selection) chooser.current.files = selection
  }, [selection])
  const name = previous ? 'Previous' : 'Candidate'
  const id = 'edition-' + name.toLowerCase()
  const required = !previous || Boolean(file || hash)
  const error =
    file && (file.size === 0 || file.size > limit)
      ? 'Choose a nonempty file up to 32 MiB.'
      : hash && !digest.test(hash)
        ? 'Enter a SHA-256 value with 64 hexadecimal characters.'
        : hash && !file
          ? 'Select the matching file.'
          : ''
  function clear() {
    chooser.current.value = ''
    change(empty)
    chooser.current.focus()
  }
  return (
    <section className="edition-file" aria-labelledby={id + '-title'}>
      <div className="edition-file-title">
        <h2 id={id + '-title'}>{name} edition</h2>
        {previous && <span>Optional</span>}
        {(file || hash) && (
          <button
            type="button"
            className="edition-clear"
            id={id + '-clear'}
            onClick={clear}
            aria-label={'Clear ' + name.toLowerCase() + ' edition'}
          >
            <X aria-hidden="true" /> Clear
          </button>
        )}
      </div>
      <label className={'edition-picker' + (file ? ' edition-selected' : '')}>
        <input
          ref={chooser}
          id={id + '-file'}
          type="file"
          accept=".json,application/json"
          required={required}
          aria-label={name + ' file'}
          onChange={(event) =>
            change({
              file: event.target.files[0] ?? null,
              hash: file ? '' : hash,
            })
          }
        />
        {file ? <FileJson aria-hidden="true" /> : <FileUp aria-hidden="true" />}
        <span>
          <strong>{file ? <bdi>{file.name}</bdi> : 'Choose a transfer file'}</strong>
          <small>{file ? file.size.toLocaleString('en') + ' bytes' : 'JSON · Up to 32 MiB'}</small>
        </span>
        <span className="edition-browse">{file ? 'Replace' : 'Browse'}</span>
      </label>
      <label>
        Expected SHA-256
        <textarea
          id={id + '-sha256'}
          aria-label={name + ' SHA-256'}
          rows={2}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required={required}
          value={hash}
          placeholder="Paste the independently confirmed hash"
          aria-invalid={Boolean(hash && !digest.test(hash))}
          onChange={(event) => change({ file, hash: hashInput(event.target.value) })}
        />
      </label>
      {error && (
        <small className="edition-field-error" role="status">
          {error}
        </small>
      )}
    </section>
  )
}

async function request(candidate, previous, signal, draft) {
  const response = await fetch('/api/editions', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-OrgKit-SHA256': candidate.hash,
      'X-OrgKit-Bytes': String(candidate.file.size),
      ...(previous.file && { 'X-OrgKit-Previous-SHA256': previous.hash }),
      ...(draft && { 'X-OrgKit-Draft': draft }),
    },
    body: new Blob(previous.file ? [candidate.file, previous.file] : [candidate.file]),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw Error(data?.error || 'Studio could not review these files.')
  return data
}

async function checkDraft({ manifest, sha256 }) {
  if (!manifest || !digest.test(sha256)) throw Error('Studio returned an incomplete parent draft.')
  const bytes = new TextEncoder().encode(formattedJson(manifest))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const actual = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (actual !== sha256) throw Error('Draft checksum mismatch. Review the files again.')
}

export function EditionReview({ workspace }) {
  const [candidate, setCandidate] = useState(empty)
  const [previous, setPrevious] = useState(empty)
  const [example, setExample] = useState('')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const current = useRef(null)
  const result = useRef()
  const warning = useRef()
  const canReview = ready(candidate) && ((!previous.file && !previous.hash) || ready(previous))

  useEffect(() => () => current.current?.abort(), [])
  useEffect(() => {
    if (error) warning.current?.focus()
    else if (report) result.current?.focus()
  }, [report, error])

  function invalidate() {
    current.current?.abort()
    current.current = null
    setBusy('')
    setError('')
    setReport(null)
    setExample('')
  }

  function edit(setValue, value) {
    invalidate()
    setValue(value)
  }

  function chooseExample(sample) {
    invalidate()
    try {
      const next = sampleFile(sample.candidate)
      const old = sampleFile(sample.previous)
      setCandidate(next)
      setPrevious(old)
      setExample(sample.level)
    } catch {
      setError('Could not load the generated example. Restart the demo and try again.')
    }
  }

  async function review(exportDraft = false) {
    if (current.current || !canReview || (exportDraft && !report)) return
    const controller = new AbortController()
    current.current = controller
    setError('')
    setBusy(exportDraft ? 'draft' : 'review')
    if (!exportDraft) setReport(null)
    try {
      const data = await request(candidate, previous, controller.signal, exportDraft && report.digest)
      if (controller.signal.aborted) return
      if (exportDraft) {
        await checkDraft(data)
        if (!controller.signal.aborted) download(data.manifest, 'parent-draft.json')
      } else {
        if (
          !digest.test(data.digest) ||
          !data.candidate ||
          Boolean(previous.file) !== Boolean(data.previous)
        ) {
          throw Error('Studio returned an incomplete review.')
        }
        setReport(data)
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setReport(null)
        setError(reason.message || 'Check the transfer files and try again.')
      }
    } finally {
      if (current.current === controller) {
        current.current = null
        setBusy('')
      }
    }
  }

  return (
    <div className="edition-review">
      <header>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          OrgKit
        </div>
        <span className="edition-studio">Studio</span>
        <span className="edition-local">
          <Monitor aria-hidden="true" /> Local review
        </span>
      </header>
      <main>
        <div className="edition-intro">
          <h1>Review signed editions</h1>
          <p>
            Check a blueprint or a reusable part before adopting it. Add a previous edition to see what
            changed.
          </p>
        </div>
        <form
          className="edition-form"
          onSubmit={(event) => {
            event.preventDefault()
            review()
          }}
        >
          {workspace.editionSamples?.length > 0 && (
            <section className="edition-examples" aria-labelledby="edition-example-title">
              <div>
                <h2 id="edition-example-title">Try a generated example</h2>
                <p>
                  Load both editions with demo keys and hashes. Select Review editions to check them.
                </p>
              </div>
              <div className="edition-levels">
                {workspace.editionSamples.map((sample) => (
                  <button
                    type="button"
                    key={sample.level}
                    className="secondary"
                    aria-pressed={example === sample.level}
                    onClick={() => chooseExample(sample)}
                  >
                    {sample.level}
                  </button>
                ))}
              </div>
            </section>
          )}
          <div className="edition-files">
            <EditionFile value={candidate} change={(value) => edit(setCandidate, value)} />
            <EditionFile previous value={previous} change={(value) => edit(setPrevious, value)} />
          </div>
          <div className="edition-review-bar">
            <div className="edition-note">
              <ShieldCheck aria-hidden="true" />
              <div>
                <strong>Confirm each hash through a separate trusted channel.</strong>
                <p>
                  {workspace.separatePreviousPolicy
                    ? 'Studio uses a separate operator policy for the previous edition.'
                    : 'Studio uses the same operator policy for both editions.'}{' '}
                  Files go to this local Studio for verification. Nothing is installed or granted.
                </p>
              </div>
            </div>
            <button
              type="submit"
              className="primary"
              id="edition-review-submit"
              disabled={!canReview || Boolean(busy)}
            >
              {busy === 'review' ? (
                <LoaderCircle aria-hidden="true" className="spin" />
              ) : (
                <GitCompareArrows aria-hidden="true" />
              )}
              {busy === 'review' ? 'Reviewing…' : 'Review editions'}
            </button>
          </div>
        </form>
        {error && (
          <div role="alert" ref={warning} className="error" tabIndex={-1} id="edition-review-error">
            <AlertCircle aria-hidden="true" />
            {error}
          </div>
        )}
        {report && (
          <section id="edition-report" aria-label="Edition review results" ref={result} tabIndex={-1}>
            <EditionReport report={report}>
              <div className="edition-exports">
                <div>
                  <h3>Save a local copy</h3>
                  <p>
                    Exporting a parent draft rechecks the files. Inspect input defaults for sensitive
                    values before sharing the draft.
                  </p>
                </div>
                <div className="edition-buttons">
                  <button
                    type="button"
                    id="edition-report-download"
                    className="secondary"
                    disabled={Boolean(busy)}
                    onClick={() => download(report, 'edition-report.json')}
                  >
                    <Download aria-hidden="true" />
                    Download report
                  </button>
                  <button
                    type="button"
                    id="edition-draft-download"
                    className="primary"
                    disabled={Boolean(busy)}
                    onClick={() => review(true)}
                  >
                    {busy === 'draft' ? (
                      <LoaderCircle aria-hidden="true" className="spin" />
                    ) : (
                      <FileJson aria-hidden="true" />
                    )}
                    {busy === 'draft' ? 'Rechecking…' : 'Export parent draft'}
                  </button>
                </div>
              </div>
            </EditionReport>
          </section>
        )}
      </main>
    </div>
  )
}
