import React from 'react'
import { GitCompareArrows } from 'lucide-react'
import { compareProposal } from './proposal-diff.js'
import './proposal-diff.css'

const unavailable = {
  initial: 'No active deployment yet. There is no earlier release selection to compare.',
  stale:
    'The workspace and proposal refer to different revisions. Reopen the workspace to compare them.',
  missing: 'Comparison unavailable. Both revisions need a blueprint and a complete release lock.',
}

function ChangeList({ title, items, releases }) {
  if (!items.length) return null
  const labels = releases
    ? { added: 'New selection', removed: 'No longer selected', changed: 'SHA-256 changed' }
    : { added: 'New output', removed: 'No longer exported', changed: 'Output changed' }
  return (
    <>
      <strong>{title}</strong>
      <ul className={releases ? 'release-changes' : 'output-changes'}>
        {items.map(({ name, change, from, to }) => (
          <li key={name} data-change={change}>
            <span>{labels[change]}</span>
            <code>{name}</code>
            {from && (
              <div>
                Active <code>{from}</code>
              </div>
            )}
            {to && (
              <div>
                Proposed <code>{to}</code>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

function Comparison({ revision, releases, outputs }) {
  const count = (change) => releases.filter((item) => item.change === change).length
  const changed = count('changed')
  return (
    <>
      <p>
        Revision #{revision} · {count('added')} newly selected · {count('removed')} no longer selected
        {changed > 0 && <strong> · {changed} with a different SHA-256</strong>}
        {' · '}
        {outputs.length} root output {outputs.length === 1 ? 'change' : 'changes'}
      </p>
      {(releases.length > 0 || outputs.length > 0) && (
        <details>
          <summary>Show changes</summary>
          <ChangeList title="Exact releases and SHA-256" items={releases} releases />
          <ChangeList title="Root outputs and contracts" items={outputs} />
        </details>
      )}
      <small>
        Each release counts once across all requests. Review resource changes separately for deployment
        effects.
      </small>
    </>
  )
}

export function ProposalDiff({ workspace, proposal }) {
  const result = compareProposal(workspace, proposal)
  return (
    <section className="proposal-diff" aria-label="Release comparison">
      <h4>
        <GitCompareArrows aria-hidden="true" />
        Release comparison
      </h4>
      {result.unavailable ? (
        <p className="comparison-unavailable">{unavailable[result.unavailable]}</p>
      ) : (
        <Comparison {...result} />
      )}
    </section>
  )
}
