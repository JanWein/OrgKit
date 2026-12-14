import React, { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { api } from './model'

const pageSize = 8
const digest = /^[a-f0-9]{64}$/
const reference = /^[a-z][a-z0-9-]{0,47}\/[a-z][a-z0-9-]{0,47}@\d+\.\d+\.\d+$/
const name = /^[a-z][a-z0-9-]{0,47}$/
const outputKey = ({ component, port }) => component + '#' + port

function validPage(page, offset, checklist) {
  const rows = new Map(checklist.outputs.map((row) => [outputKey(row), row]))
  return (
    page?.offset === offset &&
    Array.isArray(page.candidates) &&
    page.candidates.length <= pageSize &&
    (page.nextOffset === null ||
      (Number.isSafeInteger(page.nextOffset) &&
        page.nextOffset > offset &&
        page.nextOffset >= offset + page.candidates.length &&
        page.nextOffset <= offset + pageSize &&
        page.nextOffset <= 1_000_000)) &&
    page.candidates.every(
      (item) =>
        typeof item.ref === 'string' &&
        reference.test(item.ref) &&
        typeof item.sha256 === 'string' &&
        digest.test(item.sha256) &&
        typeof item.signer === 'string' &&
        digest.test(item.signer) &&
        typeof item.pinned === 'boolean' &&
        Number.isSafeInteger(item.resources) &&
        Array.isArray(item.providers) &&
        item.providers.length <= item.resources &&
        item.providers.every((provider) => typeof provider === 'string') &&
        Array.isArray(item.tests) &&
        item.tests.length > 0 &&
        item.tests.length <= rows.size &&
        item.tests.every((test) => {
          const row = rows.get(outputKey(test))
          return (
            row?.status === 'pending' &&
            row.component === test.component &&
            row.port === test.port &&
            row.contract === test.contract &&
            row.caseCount === test.caseCount &&
            item.providers.includes(row.provider) &&
            typeof test.export === 'string' &&
            name.test(test.export) &&
            JSON.stringify(row.fixtures) === JSON.stringify(test.fixtures) &&
            JSON.stringify(row.readActions) === JSON.stringify(test.readActions)
          )
        }),
    )
  )
}

function Candidate({ item }) {
  return (
    <details className="harness-candidate">
      <summary>
        <b>{item.ref}</b>
        <span>
          {item.pinned ? 'Signed dependency pins' : 'Local pins needed'} · {item.resources}{' '}
          {item.resources === 1 ? 'resource' : 'resources'} · {item.tests.length}{' '}
          {item.tests.length === 1 ? 'output' : 'outputs'}
        </span>
      </summary>
      <dl>
        <dt>Providers</dt>
        <dd>{item.providers.join(', ')}</dd>
      </dl>
      {item.tests.map((test) => (
        <div className="harness-test" key={test.component + '#' + test.port}>
          <b>{test.component}</b> · {test.port}
          <dl>
            <dt>Export name</dt>
            <dd>{test.export}</dd>
            <dt>Contract</dt>
            <dd>{test.contract}</dd>
            <dt>Cases</dt>
            <dd>{test.caseCount}</dd>
            <dt>Test values</dt>
            <dd>{test.fixtures.join(', ') || 'None'}</dd>
            <dt>Reads in suite</dt>
            <dd>{test.readActions.join(', ') || 'None'}</dd>
          </dl>
        </div>
      ))}
      <dl>
        <dt>SHA-256</dt>
        <dd>{item.sha256}</dd>
        <dt>Signer</dt>
        <dd>{item.signer}</dd>
      </dl>
      <p>
        Review this blueprint locally using your own files. If a provider is only used for tests, supply
        its mapping with --test-releases.
      </p>
      <code>
        orgkit find-harnesses draft.json {item.ref} --policy policy.json --releases bindings.json
      </code>
    </details>
  )
}

export default function Harnesses({ release, root }) {
  const [page, setPage] = useState()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)
  const result = useRef()
  useEffect(
    () => () => {
      serial.current++
    },
    [],
  )
  useEffect(() => {
    if (page || error) result.current?.focus()
  }, [page, error])

  async function find(offset, previous = []) {
    const request = ++serial.current
    setBusy(true)
    setError('')
    try {
      const { harnesses, ...review } = await api('design', {
        root,
        includeChecks: true,
        harnessOffset: offset,
      })
      if (request !== serial.current) return
      if (JSON.stringify(review) !== JSON.stringify(release)) {
        setPage(undefined)
        setError('The design review changed. Go back and review the design again.')
        return
      }
      if (!validPage(harnesses, offset, release.checklist)) throw new Error('Invalid search results')
      // Large suites can shorten a page. Keep only the offsets of accepted pages.
      setPage({ ...harnesses, previous })
    } catch {
      if (request === serial.current) {
        setPage(undefined)
        setError('Could not find test blueprints. Try again.')
      }
    } finally {
      if (request === serial.current) setBusy(false)
    }
  }

  const matches = page?.candidates.length
  return (
    <div className="harnesses">
      {!page && (
        <button type="button" className="secondary" disabled={busy} onClick={() => find(0)}>
          <Search aria-hidden="true" />
          Find test blueprints
        </button>
      )}
      {busy && <p role="status">Searching the approved catalog…</p>}
      {error && (
        <p role="alert" ref={result} tabIndex={-1}>
          {error}
        </p>
      )}
      {page && (
        <div role="region" aria-label="Test blueprints" aria-busy={busy}>
          <h5 ref={result} tabIndex={-1}>
            Page {page.previous.length + 1} ·{' '}
            {matches ? matches + (matches === 1 ? ' match' : ' matches') : 'No matches on this page'}
          </h5>
          <div className="harness-pages">
            <button
              type="button"
              className="secondary"
              disabled={busy || !page.previous.length}
              onClick={() => find(page.previous.at(-1), page.previous.slice(0, -1))}
            >
              Previous page
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || page.nextOffset === null}
              onClick={() => find(page.nextOffset, [...page.previous, page.offset])}
            >
              Next page
            </button>
          </div>
          <p>
            Each page checks up to eight signed blueprints for matching outputs. Studio runs no tests and
            verifies no evidence.
          </p>
          {matches > 0 && (
            <p>
              Publishers can pin dependencies in the signed blueprint. The local test wrapper always pins
              every selection.
            </p>
          )}
          {page.candidates.map((item) => (
            <Candidate key={item.ref} item={item} />
          ))}
        </div>
      )}
    </div>
  )
}
