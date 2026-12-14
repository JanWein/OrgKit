import React, { useState } from 'react'
import { ArrowRightLeft, BadgeCheck, Database } from 'lucide-react'
import { sourceCheckpoint, validMigrationRoute } from './migration'
import './transfer.css'

const release = (m) => m.name + '@' + m.version
const verified = (r) => /^[a-f0-9]{64}$/.test(r.sha256) && /^[a-f0-9]{64}$/.test(r.signer)

function samePorts(left = {}, right = {}) {
  return (
    Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([port, ref]) => Object.hasOwn(right, port) && right[port] === ref)
  )
}

export function TransferControl({ node, item, change, records, open, clear }) {
  if (item.kind !== 'Component' || !records.some((r) => r.manifest === item && verified(r))) return null
  const active = change?.package === item.name && change.operation === 'check'
  if (node.transfer)
    return (
      <section className="transfer-marker">
        <h4>
          <Database />
          {active ? 'Transfer complete' : 'Transfer staged'}
        </h4>
        <code>
          {node.transfer} · {item.provides?.[node.transfer]}
        </code>
        {active ? (
          <>
            <p>Remove the one-time marker from this draft before preparing a release.</p>
            <button className="link" onClick={clear}>
              Remove transfer marker
            </button>
          </>
        ) : (
          <p>Review the plan before deployment. Undo to restore the previous draft.</p>
        )}
      </section>
    )
  if (!Object.keys(item.provides || {}).length || !['check', 'update'].includes(change?.operation))
    return null
  return (
    <button className="secondary" onClick={open}>
      <ArrowRightLeft /> Replace component
    </button>
  )
}

export function TransferEditor({ id, source, records, stage, close }) {
  const [target, setTarget] = useState('')
  const [port, setPort] = useState('')
  const local = records.filter(verified).map((r) => r.manifest)
  const candidates = local
    .filter(
      (m) =>
        m.kind === 'Component' &&
        m.name !== source.name &&
        samePorts(source.provides, m.provides) &&
        samePorts(source.requires, m.requires),
    )
    .sort((a, b) => release(a).localeCompare(release(b)))
  const selected = candidates.find((m) => release(m) === target)
  const contract = local.find((m) => m.kind === 'Capability' && release(m) === source.provides[port])
  const snapshot = contract?.metadata?.['orgkit.snapshot']
  return (
    <form
      className="transfer-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (selected && contract) stage(release(selected), port)
      }}
    >
      <div className="body">
        <div className="transfer-source">
          <BadgeCheck aria-hidden="true" />
          <div>
            <strong>{id}</strong>
            <code>{release(source)}</code>
          </div>
        </div>
        {candidates.length ? (
          <>
            <label>
              Replacement component
              <select required value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Choose a verified release</option>
                {candidates.map((m) => (
                  <option key={release(m)} value={release(m)}>
                    {release(m)} · {m.title}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Matching ports keep your bindings and workflows in place. The plan checks your existing
              inputs.
            </p>
            <label>
              Transfer port
              <select required value={port} onChange={(e) => setPort(e.target.value)}>
                <option value="">Choose the data to transfer</option>
                {Object.entries(source.provides).map(([name, ref]) => (
                  <option key={name} value={name}>
                    {name} · {ref}
                  </option>
                ))}
              </select>
            </label>
            {contract ? (
              <details className="transfer-schema">
                <summary>
                  {snapshot ? 'Separate snapshot schema' : 'Port value schema'} · {release(contract)}
                </summary>
                <pre>{JSON.stringify(snapshot?.schema || contract.schema, null, 2)}</pre>
              </details>
            ) : (
              port && (
                <p className="invalid" role="alert">
                  This contract is unavailable in the verified catalog.
                </p>
              )
            )}
            <section className="transfer-note">
              <h4>
                <Database />
                One-time data transfer
              </h4>
              <p>
                Both providers need migration grants for the selected contract. If either limits
                transfers to specific routes, both must allow this exact route. Resolve outstanding
                deliveries on routes that change.
              </p>
            </section>
            <p>Staging updates the draft only. Deployment copies the data.</p>
          </>
        ) : (
          <p>
            No other verified component matches all provided and required ports and their exact
            contracts.
          </p>
        )}
      </div>
      <footer>
        <button type="button" className="secondary" onClick={close}>
          Cancel
        </button>
        <button className="primary" type="submit" disabled={!selected || !contract}>
          <ArrowRightLeft /> Stage replacement
        </button>
      </footer>
    </form>
  )
}

export function ResourceChanges({ changes, compact = false }) {
  const unknown = changes.find((change) => sourceCheckpoint(change) === false)
  return (
    <>
      {unknown ? (
        <p className="error" role="alert">
          Unknown source checkpoint for {unknown.id}. Request a new plan.
        </p>
      ) : (
        changes.some((change) => change.checkpoint !== undefined) && (
          <p className="checkpoint-note">
            <strong>Source checkpoints</strong> · Each reconciliation can advance a source one step once
            its deliveries have completed or been rejected.
          </p>
        )
      )}
      {changes.map((c, i) => {
        if (c.operation === 'transfer') return <TransferReview key={i} change={c} />
        const checkpoint = sourceCheckpoint(c)
        return (
          <div className="row" key={i}>
            <span>
              {compact ? <strong>{c.id}</strong> : <b>{c.id}</b>}
              {!compact && (
                <small>
                  {c.package} · v{c.version}
                  {c.from && ' · from ' + c.from}
                  {c.retained && ' · previous data retained'}
                </small>
              )}
              {c.destination && <small>Destination · {c.destination}</small>}
              {checkpoint && (
                <small className="source-checkpoint" data-checkpoint={c.checkpoint}>
                  {checkpoint}
                </small>
              )}
            </span>
            <em className={c.operation}>{c.operation}</em>
          </div>
        )
      })}
    </>
  )
}

export function TransferReview({ change }) {
  const { id, operation, from, port, contract, retained, separateSnapshot } = change
  const valid = validMigrationRoute(change)
  const route = valid && change.migrationRoute
  const scope = !valid
    ? 'Invalid migration route'
    : route
      ? 'Scoped migration route'
      : 'Legacy contract-wide grant'
  return (
    <div className="row transfer-review">
      <strong>{id}</strong>
      <em className={operation}>{operation}</em>
      <section className="migration-route" aria-label={scope}>
        <b>{scope}</b>
        {!valid ? (
          <p role="alert" className="error">
            The route is incomplete or does not match this transfer. Request a new plan.
          </p>
        ) : route ? (
          <code>
            {route.resource}.{route.port}
          </code>
        ) : (
          <small>This plan reports no route pins for the resource and release pair.</small>
        )}
        <dl>
          <dt>From</dt>
          <dd>{route ? route.from : from}</dd>
          <dt>To</dt>
          <dd>
            {change.package}@{change.version}
          </dd>
          {change.destination && (
            <>
              <dt>Destination</dt>
              <dd>{change.destination}</dd>
            </>
          )}
          <dt>Port {port}</dt>
          <dd>{contract}</dd>
        </dl>
        {route && (
          <details>
            <summary>Manifest SHA-256 pins</summary>
            <dl>
              <dt>From</dt>
              <dd>{route.fromSha256}</dd>
              <dt>To</dt>
              <dd>{route.toSha256}</dd>
              <dt>Contract</dt>
              <dd>{route.contractSha256}</dd>
            </dl>
          </details>
        )}
      </section>
      <small>
        {separateSnapshot ? 'Separate snapshot schema' : 'Port value schema'} ·{' '}
        {retained ? 'Source data retained' : 'Source data not retained'}
      </small>
    </div>
  )
}
