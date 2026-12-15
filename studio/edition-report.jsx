// SPDX-License-Identifier: MIT
import React, { useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, GitCompareArrows, Layers, Search } from 'lucide-react'
import './edition-report.css'

const warnings = {
  'approval-removed': 'An approval step was removed. Check whether the workflow still runs.',
  'automatic-action': 'An automatic action is affected. Check its trigger and destination.',
  'provider-changed': 'A component now uses a different provider. Review access and data handling.',
  'signer-changed': 'A signing key changed. Confirm the new fingerprint with the publisher.',
  'contract-changed': 'A capability contract changed. Check both ends of each connection.',
  'resource-removed': 'A component leaves the design. Check what happens to its data.',
  'route-changed': 'A connection, nested output, workflow route or field mapping changed.',
  'adapter-changed': 'The included adapters changed. Review their code and permissions separately.',
  'export-changed': 'An output changed. Check the downstream consumers.',
  'interface-changed': 'The public interface changed. Review what the parent must supply.',
  'indirect-change': 'A nested dependency changed. Inspect the affected paths.',
}
const operations = { add: 'Added', remove: 'Removed', change: 'Changed' }
const sections = { parentPorts: 'Parent port', provides: 'Contract' }
const approval = (flow) => (flow.approval ? 'Approval required' : 'Automatic')
const route = (flow) => flow.source + ' → ' + flow.target
const identity = (release) => [
  ['Release SHA-256', release.sha256],
  ['Signer fingerprint', release.signer],
]

function Facts({ rows }) {
  return (
    <dl className="edition-facts">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>
            <code>{value}</code>
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Summary({ report: { candidate, previous, changes, digest } }) {
  const approvals = (edition) => edition.workflows.filter((w) => w.approval).length
  const totals = [
    ['Components', (e) => e.resources.length],
    ['Workflows', (e) => e.workflows.length],
    ['Approval required', approvals],
    ['Automatic', (e) => e.workflows.length - approvals(e)],
    ['Signed releases', (e) => e.releases.length],
  ]
  const fingerprints = (label, edition) => [
    [label + ' transfer SHA-256', edition.sha256],
    [label + ' transfer bytes', edition.bytes],
    [label + ' policy SHA-256', edition.policyDigest],
    [label + ' root signer', edition.releases.find((r) => r.ref === edition.root).signer],
  ]
  const Icon = previous ? GitCompareArrows : Layers
  return (
    <div className="edition-overview">
      <div className="edition-title">
        <Icon aria-hidden="true" />
        <h2>{previous ? 'Edition impact' : 'Edition overview'}</h2>
        <span>{candidate.part ? 'Blueprint part' : 'Complete blueprint'}</span>
      </div>
      <div className="edition-refs">
        {previous && (
          <div>
            <small>Previous</small>
            <strong>{previous.root}</strong>
          </div>
        )}
        <div>
          <small>Candidate</small>
          <strong>{candidate.root}</strong>
        </div>
      </div>
      <dl className="edition-counts">
        {totals.map(([title, count]) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>
              {previous && <span>{count(previous)} → </span>}
              {count(candidate)}
            </dd>
          </div>
        ))}
      </dl>
      {changes && (
        <p>
          {changes.releases.filter((r) => r.operation === 'add').length} releases added ·{' '}
          {changes.releases.filter((r) => r.operation === 'remove').length} removed ·{' '}
          {changes.retained.length} unchanged
        </p>
      )}
      <p>
        Signatures match the recipient policy for each edition. This review runs no adapter code and
        grants no permissions.
      </p>
      <details className="edition-hashes">
        <summary>Review fingerprints</summary>
        <Facts
          rows={[
            ['Report digest', digest],
            ...fingerprints('Candidate', candidate),
            ...(previous ? fingerprints('Previous', previous) : []),
          ]}
        />
      </details>
    </div>
  )
}

function Attention({ candidate, changes }) {
  const codes = changes?.warnings || []
  const examples = {}
  function highlight(code, rows, describe) {
    if (rows.length)
      examples[code] = describe(rows[0]) + (rows.length > 1 ? ' and ' + (rows.length - 1) + ' more' : '')
  }
  if (changes) {
    highlight(
      'approval-removed',
      changes.workflows.filter(({ before, after }) => before?.approval && !after?.approval),
      ({ name, after }) => name + (after ? ' · Approval required → Automatic' : ' · Removed'),
    )
    highlight(
      'provider-changed',
      changes.resources.filter(({ fields }) => fields.includes('provider')),
      ({ id, before, after }) => id + ' · ' + before.provider + ' → ' + after.provider,
    )
    highlight(
      'route-changed',
      changes.aliases.filter(({ before }) => before),
      ({ port, before, after }) => port + ' · ' + before + ' → ' + (after || 'Removed'),
    )
  }
  return (
    <>
      {codes.length > 0 && (
        <section className="edition-attention">
          <h3>
            <AlertTriangle aria-hidden="true" /> Review before adoption
          </h3>
          <ul>
            {codes.map((code) => (
              <li className="edition-warning" data-warning={code} key={code}>
                {examples[code] && <strong>{examples[code]}</strong>}
                {warnings[code] || code}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(candidate.part || candidate.parameters.length > 0) && (
        <section className="edition-parent">
          <h3>Parent requirements</h3>
          {candidate.part && <p>Connect these ports to compatible outputs in a parent blueprint.</p>}
          <Facts
            rows={[
              ...Object.entries(candidate.parentPorts || {}).map(([port, info]) => [port, info.ref]),
              ...(candidate.parameters.length
                ? [['Required inputs', candidate.parameters.join(', ')]]
                : []),
            ]}
          />
        </section>
      )}
    </>
  )
}

// Keep the report searchable by exact path, contract and fingerprint. Only
// render the fields selected by the comparison, never raw manifests or inputs.
function componentFacts(r) {
  const rows = [
    ['Component', r.ref],
    ['Provider', r.provider],
  ]
  for (const [slot, link] of Object.entries(r.bindings)) {
    rows.push(['Binding · ' + slot, link.id + '.' + link.port], ['Contract · ' + slot, link.contract])
  }
  for (const [slot, ref] of Object.entries(r.requires || {})) rows.push(['Requires · ' + slot, ref])
  for (const [slot, ref] of Object.entries(r.provides || {})) rows.push(['Provides · ' + slot, ref])
  return rows
}

function records({ candidate, previous, changes }) {
  const items = []
  function add(section, kind, name, description, rows, operation) {
    const text = [section, kind, name, description, operations[operation], ...rows.flat()]
      .join(' ')
      .toLowerCase()
    items.push({ section, kind, name, description, rows, operation, text })
  }
  const flowFacts = (flow) => [
    ['Event', flow.on],
    ['Action', flow.invoke],
    ['Resolved route', route(flow)],
    ['Approval', approval(flow)],
    ['Effect', flow.effect],
    ['Attempts', flow.attempts],
  ]
  if (changes) {
    function delta(kind, key, before, after, operation, description, describe) {
      const rows = []
      for (const [label, value] of [
        ['Previous', before],
        ['Candidate', after],
      ]) {
        if (value === undefined) continue
        if (describe)
          for (const [field, item] of describe(value)) rows.push([label + ' · ' + field, item])
        else rows.push([label, value])
      }
      add(
        'Changes',
        kind,
        key,
        description,
        rows,
        operation || (before === undefined ? 'add' : after === undefined ? 'remove' : 'change'),
      )
    }
    for (const item of changes.workflows) {
      const { name, before, after, fields, operation } = item
      const mode = [before, after].filter(Boolean).map(approval)
      const summary = fields.includes('approval') ? mode.join(' → ') : mode.at(-1)
      delta(
        'Workflow',
        name,
        before,
        after,
        operation,
        [summary, ...fields.filter((k) => k !== 'approval')].join(' · '),
        flowFacts,
      )
    }
    const components = (edition) => new Map(edition.resources.map((r) => [r.id, r]))
    const prior = components(previous),
      current = components(candidate)
    for (const { id, before, after, fields, operation } of changes.resources) {
      const provider = fields.includes('provider')
        ? before.provider + ' → ' + after.provider
        : (after || before).provider
      delta(
        'Component',
        id,
        prior.get(id),
        current.get(id),
        operation,
        [provider, ...fields.filter((k) => k !== 'provider')].join(' · '),
        componentFacts,
      )
    }
    for (const { id, slot, before, after } of changes.bindings)
      delta('Binding', id + '.' + slot, before, after, undefined, after || before)
    for (const { port, before, after } of changes.exports)
      delta('Resolved output', port, before, after, undefined, after || before)
    for (const { port, before, after } of changes.aliases)
      delta('Nested output', port, before, after, undefined, after || before)
    for (const { section, key, operation } of changes.interface) {
      if (section === 'inputs') {
        add(
          'Changes',
          'Input',
          key,
          'Input definition',
          [
            [
              'Previous requirement',
              operation === 'add'
                ? 'Absent'
                : previous.parameters.includes(key)
                  ? 'Required'
                  : 'Not required',
            ],
            [
              'Candidate requirement',
              operation === 'remove'
                ? 'Absent'
                : candidate.parameters.includes(key)
                  ? 'Required'
                  : 'Not required',
            ],
          ],
          operation,
        )
        continue
      }
      const left = previous[section]?.[key],
        right = candidate[section]?.[key]
      if (section === 'exports') {
        // The published alias may change without changing the resolved output.
        if (left === right)
          add('Changes', 'Export', key, 'Output alias changed', [['Resolved output', right]], operation)
        continue
      }
      const parent = section === 'parentPorts'
      delta(
        sections[section],
        key,
        left,
        right,
        operation,
        parent ? (right || left).ref : right || left,
        parent
          ? (pin) => [['Requested', pin.request], ['Selected', pin.ref], ...identity(pin)]
          : undefined,
      )
    }
    for (const { id, before, after, operation } of changes.instances)
      delta('Instance', id, before, after, operation, after || before)
    for (const release of changes.releases)
      add(
        'Changes',
        release.kind,
        release.ref,
        release.kind === 'Adapter' ? 'Executable adapter' : 'Signed release',
        identity(release),
        release.operation,
      )
  }
  const releases = new Map(candidate.releases.map((r) => [r.ref, r]))
  for (const r of candidate.resources) {
    add('Components', 'Component', r.id, r.ref + ' · ' + r.provider, [
      ...componentFacts(r),
      ...identity(releases.get(r.ref)),
    ])
  }
  for (const flow of candidate.workflows)
    add('Workflows', 'Workflow', flow.name, approval(flow) + ' · ' + route(flow), flowFacts(flow))
  for (const { id, ref } of candidate.instances) {
    const release = releases.get(ref)
    if (release.kind === 'Blueprint')
      add('Blueprints', 'Blueprint', id, ref, [['Release', ref], ...identity(release)])
  }
  for (const [key, pin] of Object.entries(candidate.parentPorts || {}))
    add('Interface', 'Parent port', key, pin.ref, [
      ['Requested', pin.request],
      ['Selected', pin.ref],
      ...identity(pin),
    ])
  for (const input of candidate.parameters)
    add('Interface', 'Input', input, 'Required', [['Value', 'Supply this input before use.']])
  for (const [port, contract] of Object.entries(candidate.provides))
    add('Interface', 'Output', port, contract, [
      ['Contract', contract],
      ['Resolved output', candidate.exports[port]],
    ])
  for (const [port, target] of Object.entries(candidate.aliases))
    add('Interface', 'Nested output', port, target, [['Resolved output', target]])
  for (const release of candidate.releases)
    add(
      'Releases',
      release.kind,
      release.ref,
      candidate.adapters.includes(release.ref) ? 'Included adapter' : 'Signed release',
      identity(release),
    )
  return items
}

function Explorer({ report }) {
  const [query, setQuery] = useState('')
  const [section, setSection] = useState('')
  const [limit, setLimit] = useState(24)
  const all = useMemo(() => records(report), [report])
  const sections = [...new Set(all.map((r) => r.section))]
  const term = query.trim().toLowerCase()
  const selected = all.filter((r) => (!section || r.section === section) && r.text.includes(term))
  const page = selected.slice(0, limit)
  return (
    <section className="edition-explorer">
      <h3>Edition details</h3>
      <p>
        {report.previous
          ? sections.includes('Changes')
            ? 'Changes compare both editions. Other sections describe the candidate.'
            : 'No design changes. The sections below describe the candidate.'
          : 'Inspect component paths, connections and signed releases.'}
      </p>
      <div className="edition-filters">
        <label>
          Search edition details
          <span>
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Path, package, provider or fingerprint"
              onChange={(e) => {
                setQuery(e.target.value)
                setLimit(24)
              }}
            />
          </span>
        </label>
        <label>
          View section
          <select
            value={section}
            onChange={(e) => {
              setSection(e.target.value)
              setLimit(24)
            }}
          >
            <option value="">All sections</option>
            {sections.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      <p role="status">
        {selected.length
          ? 'Showing ' + page.length + ' of ' + selected.length + ' results'
          : 'No results. Try another path or section.'}
      </p>
      {page.map((r) => (
        <details
          key={r.section + ' ' + r.kind + ' ' + r.name + ' ' + r.operation}
          className="edition-record"
        >
          <summary>
            <span className="edition-kind">{r.kind}</span>
            <span className="edition-description">
              <strong>{r.name}</strong>
              <span>{r.description}</span>
            </span>
            {r.operation && (
              <span className="edition-operation" data-operation={r.operation}>
                {operations[r.operation]}
              </span>
            )}
            <ChevronDown aria-hidden="true" />
          </summary>
          <Facts rows={r.rows} />
        </details>
      ))}
      {selected.length > page.length && (
        <button type="button" className="secondary" onClick={() => setLimit((n) => n + 24)}>
          Show more results
        </button>
      )}
    </section>
  )
}

export function EditionReport({ report, children }) {
  return (
    <section className="edition-report" aria-label="Edition report">
      <Summary report={report} />
      <Attention candidate={report.candidate} changes={report.changes} />
      {children}
      <Explorer key={report.digest} report={report} />
    </section>
  )
}
