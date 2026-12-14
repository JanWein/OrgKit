import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, GitCompareArrows, LoaderCircle } from 'lucide-react'
import semver from 'semver'
import { api, formattedJson } from './model'

const warningText = {
  'approval-removed': 'A workflow no longer requires approval.',
  'automatic-action': 'A workflow can trigger an action automatically.',
  'route-changed': 'A resource binding, workflow route or field mapping changed.',
  'resource-removed': 'A resource leaves the design. Check its data before deployment.',
  'provider-changed': 'A resource uses a different provider.',
  'contract-changed': 'A capability contract changed. Check connected ports.',
  'signer-changed': 'A signing key changed. Verify the publisher.',
  'export-changed': 'A blueprint output changed. Check its consumers.',
  'indirect-change': 'The update also affects nodes outside your selection.',
}
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const ref = (m) => m.name + '@' + m.version
const pinKey = 'orgkit.dependencies'

function choices(root, records) {
  const signed = new Map()
  for (const record of records) {
    const key = ref(record.manifest)
    // An ambiguous reference must never be selectable, even if one copy verifies.
    const unique = !signed.has(key) && hash(record.sha256) && hash(record.signer)
    signed.set(key, unique ? record : null)
  }
  const available = [...signed.values()].filter(Boolean).map((r) => r.manifest)
  const options = Object.entries(root.nodes).flatMap(([node, { use }]) => {
    const current = signed.get(use)?.manifest
    if (!['Blueprint', 'Component'].includes(current?.kind)) return []
    const newer = available
      .filter(
        (m) =>
          m.kind === current.kind && m.name === current.name && semver.gt(m.version, current.version),
      )
      .sort((a, b) => semver.rcompare(a.version, b.version))
    return newer.length ? [{ node, current, newer }] : []
  })
  return { signed, options }
}

function verify(report, targets, options, signed) {
  const exact = [...targets].every(([node, to]) => {
    const option = options.find((item) => item.node === node)
    return (
      option?.newer.some((m) => ref(m) === to) &&
      report.changes.some(
        (change) =>
          change.node === node &&
          change.from === ref(option.current) &&
          change.kind === option.current.kind &&
          change.to === to,
      )
    )
  })
  if (
    report.scope !== 'update' ||
    report.executed !== false ||
    report.published !== false ||
    !hash(report.review) ||
    report.changes.length !== targets.size ||
    !exact
  )
    throw new Error('The review does not match your selection. Nothing was staged.')
  const seen = new Set()
  for (const release of [...report.releases, ...report.retained]) {
    const record = signed.get(release.ref)
    if (
      !record ||
      seen.has(release.ref) ||
      record.manifest.kind !== release.kind ||
      record.sha256 !== release.sha256 ||
      record.signer !== release.signer
    )
      throw new Error('The verified catalog changed. Reload the workspace to continue.')
    seen.add(release.ref)
  }
  if (report.changes.some((c) => !seen.has(c.from) || !seen.has(c.to)))
    throw new Error('The review is missing a selected release. Nothing was staged.')
}

async function reviewedDraft(root, targets, report, pin, signed) {
  const draft = structuredClone(root)
  for (const [node, use] of targets) draft.nodes[node].use = use
  const mismatch = new Error('The pinned blueprint does not match the review. Nothing was staged.')
  if (Object.hasOwn(report, 'pinned') !== pin) throw mismatch
  if (!pin) return draft

  const { sha256, dependencies } = report.pinned || {}
  const selections = dependencies?.selections
  if (
    !hash(sha256) ||
    dependencies?.apiVersion !== 'orgkit/dependencies-v1' ||
    Object.keys(dependencies).length !== 2 ||
    !selections ||
    typeof selections !== 'object' ||
    Array.isArray(selections) ||
    Object.values(draft.nodes).some(({ use }) => !Object.hasOwn(selections, use)) ||
    Object.values(draft.provides || {}).some((request) => !Object.hasOwn(selections, request))
  )
    throw mismatch

  // Several requests can resolve to the same signed release.
  const expected = new Set(
    [...report.retained, ...report.releases.filter((r) => r.operation === 'add')].map((r) => r.ref),
  )
  const resolved = new Set()
  for (const [request, selection] of Object.entries(selections)) {
    const [name, range] = request.split('@')
    const exact = name + '@' + selection?.version
    const record = signed.get(exact)
    if (
      !record ||
      Object.keys(selection).length !== 3 ||
      request !== name + '@' + range ||
      !expected.has(exact) ||
      !semver.satisfies(selection.version, range) ||
      record.sha256 !== selection.sha256 ||
      record.signer !== selection.signer
    )
      throw mismatch
    resolved.add(exact)
  }
  if (resolved.size !== expected.size) throw mismatch
  draft.metadata = { ...draft.metadata, [pinKey]: dependencies }
  if (!crypto.subtle)
    throw new Error('Open Studio on HTTPS or localhost to verify the blueprint digest.')
  const bytes = new TextEncoder().encode(formattedJson(draft))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== sha256) throw mismatch
  return draft
}

function Route({ flow }) {
  return (
    <>
      <strong>{flow.approval ? 'Approval required' : 'Automatic'}</strong>
      <div>
        {flow.effect} · {flow.attempts} {flow.attempts === 1 ? 'attempt' : 'attempts'}
      </div>
      {(flow.on !== flow.source || flow.invoke !== flow.target) && (
        <div>
          Declared · {flow.on} → {flow.invoke}
        </div>
      )}
      <div>
        Resolved · {flow.source} → {flow.target}
      </div>
    </>
  )
}

function Changes({ title, items, render }) {
  return (
    <section>
      <h4>{title}</h4>
      {!items.length && <small>No changes</small>}
      {items.map((item) => {
        const key = item.slot ? item.id + '.' + item.slot : item.id || item.name || item.port
        const operation = { add: 'Added', change: 'Changed', remove: 'Removed' }[item.operation]
        return (
          <div className="update-delta" key={key}>
            <b>{key}</b> {operation && <span>· {operation}</span>}
            {!!item.fields?.length && <small>{item.fields.join(' · ')}</small>}
            <dl>
              <dt>Before</dt>
              <dd>{item.before ? render(item.before) : 'None'}</dd>
              <dt>After</dt>
              <dd>{item.after ? render(item.after) : 'None'}</dd>
            </dl>
          </div>
        )
      })}
    </section>
  )
}

function Preview({ report }) {
  const { before, after, pinned } = report
  return (
    <>
      <h3>Design preview</h3>
      <p>
        Staging changes{' '}
        {pinned ? 'the selected versions and dependency pins' : 'only the selected versions'} in your
        draft. Deployment requires a separate plan and review.
      </p>
      <div className="update-totals">
        <span>
          Resources · {before.resources} → {after.resources}
        </span>
        <span>
          Workflows · {before.workflows} → {after.workflows}
        </span>
      </div>
      {report.warnings.length > 0 && (
        <section className="update-warnings">
          <h4>
            <AlertTriangle />
            Warnings
          </h4>
          <ul>
            {report.warnings.map((code) => (
              <li key={code}>{warningText[code] || code}</li>
            ))}
          </ul>
        </section>
      )}
      {pinned && (
        <section className="update-pinned">
          <h4>Pinned blueprint</h4>
          <p>
            After staging, use Download blueprint. Ask the operator to match this SHA-256 with the
            deployment plan before approval.
          </p>
          <code>{pinned.sha256}</code>
          <details>
            <summary>Frozen requests</summary>
            {Object.entries(pinned.dependencies.selections).map(([request, selection]) => (
              <div key={request} className="update-delta">
                <b>{request}</b> → {selection.version}
              </div>
            ))}
          </details>
        </section>
      )}
      <section>
        <h4>Selected updates</h4>
        {report.changes.map((c) => (
          <div key={c.node} className="update-delta">
            <b>{c.node}</b> · {c.kind}
            <div>
              {c.from} → {c.to}
            </div>
          </div>
        ))}
      </section>
      <Changes title="Workflows" items={report.workflows} render={(flow) => <Route flow={flow} />} />
      <Changes
        title="Resources"
        items={report.resources}
        render={(resource) => (
          <>
            {resource.ref}
            <div>Provider · {resource.provider}</div>
          </>
        )}
      />
      <Changes title="Bindings" items={report.bindings} render={(value) => value} />
      <Changes title="Exports" items={report.exports} render={(value) => value} />
      <details>
        <summary>Signed releases</summary>
        <div>Review digest</div>
        <code>{report.review}</code>
        {!report.releases.length && <p>The set of signed releases is unchanged.</p>}
        {[...report.releases, ...report.retained].map((release) => (
          <div className="update-delta" key={release.ref}>
            <b>{release.ref}</b> · {release.kind} ·{' '}
            {release.operation === 'add'
              ? 'Added'
              : release.operation === 'remove'
                ? 'Removed'
                : 'Retained'}
            <dl>
              <dt>SHA-256</dt>
              <dd>
                <code>{release.sha256}</code>
              </dd>
              <dt>Signer</dt>
              <dd>
                <code>{release.signer}</code>
              </dd>
            </dl>
          </div>
        ))}
      </details>
    </>
  )
}

export default function UpdateReview({ root, records, canPinUpdate, busy, setBusy, close, stage }) {
  const { options, signed } = useMemo(() => choices(root, records), [root, records])
  const pinnedRoot = Object.hasOwn(root.metadata || {}, pinKey)
  const [pin, setPin] = useState(pinnedRoot)
  const [targets, setTargets] = useState(new Map())
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const result = useRef()
  useEffect(() => {
    if (report || error) result.current?.focus()
  }, [report, error])
  const blocked = signed.has(ref(root))
    ? 'This version is already published. Use an unpublished draft to review updates.'
    : pinnedRoot && !canPinUpdate
      ? 'This Studio cannot update pinned drafts. Use the original editable blueprint to review updates.'
      : Object.keys(root.moves || {}).length || Object.values(root.nodes).some((n) => n.transfer)
        ? 'Finish one-time moves and transfers and remove their markers before reviewing updates.'
        : !options.length
          ? 'No newer verified releases are available for exact top-level package references.'
          : ''
  const canReview = !busy && !blocked && targets.size > 0 && targets.size <= 100
  function choose(node, to) {
    const next = new Map(targets)
    if (to) next.set(node, to)
    else next.delete(node)
    setTargets(next)
    setReport(null)
    setError(next.size > 100 ? 'Choose up to 100 updates per review.' : '')
  }
  async function review() {
    if (!canReview) return
    setBusy(true)
    setError('')
    try {
      const current = await api('reviewupdate', {
        root,
        updates: Object.fromEntries(targets),
        ...(pin ? { pin: true } : {}),
      })
      // Compare both the visible changes and the review digest covering unchanged dependencies.
      if (report && JSON.stringify(current) !== JSON.stringify(report))
        throw new Error('The update review changed. Preview the changes again.')
      verify(current, targets, options, signed)
      const draft = await reviewedDraft(root, targets, current, pin, signed)
      if (report) stage(draft)
      else setReport(current)
    } catch (e) {
      setReport(null)
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="body update-review">
        {blocked ? (
          <p>{blocked}</p>
        ) : (
          <>
            <p>
              Choose newer signed versions for exact top-level references. This design check does not run
              providers or deploy changes.
            </p>
            {options.map(({ node, current, newer }) => (
              <label className="update-choice" key={node}>
                <span>
                  <b>Update {node}</b> · {current.kind}
                  <small>{ref(current)}</small>
                </span>
                <select
                  aria-label={'Update ' + node}
                  value={targets.get(node) || ''}
                  disabled={busy}
                  onChange={(e) => choose(node, e.target.value)}
                >
                  <option value="">Keep {current.version}</option>
                  {newer.map((m) => (
                    <option key={ref(m)} value={ref(m)}>
                      Use {m.version}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {canPinUpdate && (
              <div className="upgrade-panel update-pin">
                <label>
                  <input
                    type="checkbox"
                    checked={pin}
                    disabled={busy || pinnedRoot}
                    aria-describedby="pin-explanation"
                    onChange={(e) => {
                      setPin(e.target.checked)
                      setReport(null)
                      if (targets.size <= 100) setError('')
                    }}
                  />
                  Pin dependencies
                </label>
                <small id="pin-explanation">
                  {pinnedRoot && 'This draft already requires pins. '}
                  Freeze versions, digests and signers for every dependency, including nested packages.
                  This does not grant permission to deploy.
                </small>
              </div>
            )}
            {error && (
              <div role="alert" className="error" ref={result} tabIndex={-1}>
                {error}
              </div>
            )}
            {report && (
              <div className="update-result" ref={result} tabIndex={-1}>
                <Preview report={report} />
              </div>
            )}
          </>
        )}
      </div>
      <footer>
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        {!blocked && (
          <button className="primary" disabled={!canReview} onClick={review}>
            {busy ? <LoaderCircle className="spin" /> : report ? <Check /> : <GitCompareArrows />}
            {report ? 'Stage updates' : 'Preview changes'}
          </button>
        )}
      </footer>
    </>
  )
}
