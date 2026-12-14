import React, { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { matchesSuiteExport, matchesSuiteSource } from '../core/check-template.js'
import { portName, signedRecord } from './check-identity'
import CheckCoverage from './check-coverage'
import { api } from './model'

const pageSize = 8
const selectionLimit = 16
const outputKey = ({ component, port }) => component + '#' + port

function validPage(page, offset, checklist) {
  const rows = new Map(checklist.outputs.map((row) => [outputKey(row), row]))
  function approvedIdentity(item) {
    const source = checklist.outputs.find((row) => row.suiteSource?.harness === item.ref)?.suiteSource
    return !source || matchesSuiteSource(source, item, source.port)
  }
  return (
    page?.offset === offset &&
    Array.isArray(page.candidates) &&
    page.candidates.length <= pageSize &&
    new Set(page.candidates.map((item) => item.ref)).size === page.candidates.length &&
    (page.nextOffset === null ||
      (Number.isSafeInteger(page.nextOffset) &&
        page.nextOffset > offset &&
        page.nextOffset >= offset + page.candidates.length &&
        page.nextOffset <= offset + pageSize &&
        page.nextOffset <= 1_000_000)) &&
    page.candidates.every(
      (item) =>
        signedRecord(item.ref, item) &&
        approvedIdentity(item) &&
        typeof item.pinned === 'boolean' &&
        Number.isSafeInteger(item.resources) &&
        Array.isArray(item.providers) &&
        item.providers.length <= item.resources &&
        item.providers.every((provider) => typeof provider === 'string') &&
        Array.isArray(item.tests) &&
        item.tests.length > 0 &&
        item.tests.length <= rows.size &&
        new Set(item.tests.map(outputKey)).size === item.tests.length &&
        new Set(item.tests.map((test) => test.export)).size === item.tests.length &&
        item.tests.every((test) => {
          const row = rows.get(outputKey(test))
          return (
            row?.status === 'pending' &&
            row.component === test.component &&
            row.port === test.port &&
            row.contract === test.contract &&
            row.caseCount === test.caseCount &&
            item.providers.includes(row.provider) &&
            portName(test.export) &&
            matchesSuiteExport(checklist.outputs, row, item, test.export) &&
            JSON.stringify(row.fixtures) === JSON.stringify(test.fixtures) &&
            JSON.stringify(row.readActions) === JSON.stringify(test.readActions)
          )
        }),
    )
  )
}

function Candidate({ item, added, disabled, add }) {
  return (
    <div className="harness-candidate">
      <details>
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
          Review this blueprint locally using your own files. If a provider is only used for tests,
          supply its mapping with --test-releases.
        </p>
        <code>
          orgkit find-harnesses draft.json {item.ref} --policy policy.json --releases bindings.json
        </code>
      </details>
      <button
        type="button"
        className="secondary"
        aria-label={'Add ' + item.ref}
        disabled={disabled || added}
        onClick={add}
      >
        {added ? 'Added' : 'Add'}
      </button>
    </div>
  )
}

// A release can keep its identity while resolving new dependencies. Compare
// the whole match and make sure each selected release remains on its page.
function changedSelection(selected, page) {
  return selected.some(({ item, offset }) => {
    const current = page.candidates.find((candidate) => candidate.ref === item.ref)
    if (!current) return offset === page.offset
    return offset !== page.offset || JSON.stringify(current) !== JSON.stringify(item)
  })
}

export default function Harnesses({ release, root }) {
  const [page, setPage] = useState()
  const [selected, setSelected] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)
  const result = useRef()
  const coverage = useRef()
  useEffect(
    () => () => {
      serial.current++
    },
    [],
  )
  useEffect(() => {
    if (page || error) result.current?.focus()
  }, [page, error])

  function clearSearch(message) {
    setPage(undefined)
    setSelected([])
    setError(message)
  }

  function add(item) {
    setSelected((current) => {
      if (current.length >= selectionLimit || current.some((entry) => entry.item.ref === item.ref))
        return current
      return [...current, { item, offset: page.offset }]
    })
  }

  function remove(ref) {
    setSelected((current) => current.filter((entry) => entry.item.ref !== ref))
  }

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
      if (JSON.stringify(review) !== JSON.stringify(release))
        return clearSearch('The design review changed. Go back and review the design again.')
      if (changedSelection(selected, harnesses))
        return clearSearch('The test blueprint changed. Find test blueprints again.')
      if (!validPage(harnesses, offset, release.checklist)) throw new Error('Invalid search results')
      // Large suites can shorten a page. Keep only the offsets of accepted pages.
      setPage({ ...harnesses, previous })
    } catch {
      if (request === serial.current) clearSearch('Could not find test blueprints. Try again.')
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
            <button
              type="button"
              className="secondary"
              onClick={() => {
                coverage.current.focus()
                coverage.current.scrollIntoView({ block: 'start' })
              }}
            >
              View coverage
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
            <Candidate
              key={item.ref}
              item={item}
              added={selected.some((entry) => entry.item.ref === item.ref)}
              disabled={busy || selected.length >= selectionLimit}
              add={() => add(item)}
            />
          ))}
          <CheckCoverage
            target={coverage}
            checklist={release.checklist}
            selected={selected.map((entry) => entry.item)}
            limit={selectionLimit}
            busy={busy}
            remove={remove}
          />
        </div>
      )}
    </div>
  )
}
