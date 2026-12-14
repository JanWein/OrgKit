import React from 'react'
import { checkCoverage } from '../core/check-coverage.js'

const reasons = {
  'missing-suite': 'Missing suite',
  'invalid-suite': 'Invalid suite',
  'no-match': 'No selected blueprint matches',
}

function Rows({ title, items, kind, children }) {
  if (!items.length) return null
  return (
    <>
      <h6>{title}</h6>
      <ul>
        {items.map((item) => (
          <li
            className={'coverage-' + kind}
            key={typeof item === 'string' ? item : item.component + '#' + item.port}
          >
            {children ? children(item) : item}
          </li>
        ))}
      </ul>
    </>
  )
}

export default function CheckCoverage({ target, checklist, selected, limit, busy, remove }) {
  const plan = checkCoverage(checklist, selected)
  const refs = selected.map((item) => item.ref)
  return (
    <div role="region" aria-label="Test coverage" className="harness-coverage">
      <h5 tabIndex={-1} ref={target}>
        Test coverage
      </h5>
      <p role="status">
        {plan.covered} of {plan.expected} {plan.expected === 1 ? 'output' : 'outputs'} covered ·{' '}
        {refs.length} of {limit} selected
      </p>
      {plan.expected > 0 && <progress aria-hidden="true" max={plan.expected} value={plan.covered} />}
      <p>
        {refs.length
          ? 'Each output goes to the first matching blueprint in this list.'
          : 'Add signed blueprints from any page to compare their outputs.'}
      </p>
      {refs.length > 0 && (
        <ol aria-label="Selected blueprints">
          {refs.map((ref) => (
            <li key={ref}>
              <div>
                <b>{ref}</b>
                <button
                  type="button"
                  className="secondary"
                  aria-label={'Remove ' + ref}
                  disabled={busy}
                  onClick={() => remove(ref)}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {refs.length >= limit && <p>Remove a blueprint to add another.</p>}
      <p className="coverage-limit">
        <b>{plan.complete ? 'Structural coverage complete.' : 'Structural coverage incomplete.'}</b>{' '}
        Studio ran no tests, verified no evidence and granted no approval.
      </p>
      <Rows title="Assigned exports" kind="assignment" items={plan.assignments}>
        {(item) => (
          <>
            <b>
              {item.component} · {item.port}
            </b>
            <span>
              {item.ref} → {item.export}
            </span>
          </>
        )}
      </Rows>
      <Rows title="Gaps" kind="gap" items={plan.gaps}>
        {(item) => (
          <>
            <b>
              {item.component} · {item.port}
            </b>
            <span>{reasons[item.reason]}</span>
          </>
        )}
      </Rows>
      <Rows title="Components without outputs" kind="untestable" items={plan.untestable} />
      <Rows title="Overlaps" kind="overlap" items={plan.overlaps}>
        {(item) => (
          <>
            <b>
              {item.component} · {item.port}
            </b>
            <span>Assigned to {item.chosen}</span>
            <span>Also available from {item.alternatives.join(', ')}</span>
          </>
        )}
      </Rows>
      <Rows title="Unused blueprints" kind="unused" items={plan.unused} />
      {plan.unused.length > 0 && <p>These blueprints add no new outputs in the current order.</p>}
      {refs.length > 0 && (
        <>
          <h6>Review locally</h6>
          <code>
            orgkit prepare-checks draft.json {refs.join(' ')} --policy policy.json --releases
            bindings.json
          </code>
          <p>
            Replace the example filenames. If any assigned blueprint needs a test-only provider, use
            --test-releases with mappings for all providers across the assigned blueprints.
          </p>
        </>
      )}
    </div>
  )
}
