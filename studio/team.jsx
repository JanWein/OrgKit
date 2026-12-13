import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  ShieldCheck,
  RefreshCw,
  Check,
  ArrowLeft,
  Play,
  KeyRound,
  Layers,
  LoaderCircle,
  LogOut,
  History,
  RadioTower,
  ListChecks,
  Activity,
  Fingerprint,
  SquareFunction,
} from 'lucide-react'
import { api, connectAccount, selectProject } from './model'
import { Button } from './canvas'
import { Field, OutputMetrics } from './panels'
import { ActionResult } from './action-result'

export function SignIn({ load }) {
  const [account, setAccount] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function connect(token) {
    setBusy(true)
    setError('')
    try {
      const data = await connectAccount(token)
      const projects = data.projects.filter((p) => data.grants[p].permissions.includes('catalog'))
      if (!projects.length) throw Error('This token has no access to Studio projects.')
      setAccount({ ...data, projects })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function enter(id) {
    setBusy(true)
    setError('')
    try {
      selectProject(id)
      load(await api('workspace'))
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }
  return (
    <section className="signin">
      <article>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          OrgKit <em>Hub</em>
        </div>
        {account ? (
          <>
            <h1>Choose a workspace</h1>
            <p>Signed in as {account.actor}</p>
            {account.projects.map((id) => (
              <button className="choice" key={id} onClick={() => enter(id)} disabled={busy}>
                <Layers />
                {id}
                <ArrowRight />
              </button>
            ))}
            <button className="link" onClick={() => location.reload()}>
              <LogOut /> Sign out
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              connect(e.currentTarget.elements.token.value)
            }}
          >
            <h1>Open your workspace</h1>
            <p>Sign in with a project access token from your operator or identity provider.</p>
            <label>
              Access token
              <input
                type="password"
                name="token"
                autoComplete="off"
                required
                placeholder="Paste your token"
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? <LoaderCircle className="spin" /> : <KeyRound />}Continue
            </button>
            <small>
              <ShieldCheck /> The token stays in memory for this page.
            </small>
          </form>
        )}
        {error && <p className="error">{error}</p>}
      </article>
    </section>
  )
}

export function BlueprintSettings({ root, inputs, save }) {
  const [draft, setDraft] = useState(root),
    [values, setValues] = useState(inputs),
    [error, setError] = useState('')
  async function confirm() {
    try {
      await api('check', { root: draft })
      save(draft, values)
    } catch (e) {
      setError(e.message)
    }
  }
  return (
    <>
      <div className="body parameters">
        <label>
          Title
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label>
          Publisher and name
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <label>
          Blueprint version
          <input
            value={draft.version}
            onChange={(e) => setDraft({ ...draft, version: e.target.value })}
          />
        </label>
        {root.inputs && (
          <>
            <h3>Deployment inputs</h3>
            <p>These values apply to this deployment. The JSON file retains its published defaults.</p>
          </>
        )}
        {Object.entries(root.inputs?.properties || {}).map(([field, s]) => (
          <Field
            key={field}
            name={field}
            spec={s}
            value={Object.hasOwn(values, field) ? values[field] : s.default}
            change={(v) => setValues({ ...values, [field]: v })}
          />
        ))}
        {error && <p className="error">{error}</p>}
      </div>
      <footer>
        <button className="primary" onClick={confirm}>
          <Check />
          Save settings
        </button>
      </footer>
    </>
  )
}

const sections = [
  ['history', 'Revisions', History],
  ['proposals', 'Proposals', ListChecks],
  ['actions', 'Actions', SquareFunction],
  ['events', 'Events', RadioTower],
  ['deliveries', 'Deliveries', ListChecks],
  ['audit', 'Audit', Fingerprint],
  ['metrics', 'Metrics', Activity],
]
const when = (stamp) => new Date(stamp).toLocaleString()
function Json({ data }) {
  return <pre>{JSON.stringify(data, null, 2)}</pre>
}

function Action({ op, submit, busy }) {
  const [text, setText] = useState('{}')
  const [confirmed, confirm] = useState(false)
  return (
    <>
      <h3>
        {op.id} · {op.action}
      </h3>
      <p>{op.description}</p>
      <details>
        <summary>Input and output contracts</summary>
        <Json data={{ input: op.input, output: op.output }} />
      </details>
      <label>
        Action input
        <textarea
          rows={5}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            confirm(false)
          }}
        />
      </label>
      {op.effect === 'write' ? (
        <label className="write-confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I
          approve this write with the inputs above.
        </label>
      ) : (
        <p>The operator has marked this action as read-only.</p>
      )}
      <button
        className="primary"
        disabled={busy || (op.effect === 'write' && !confirmed)}
        onClick={() =>
          submit(
            async () =>
              await api('invoke', {
                id: op.id,
                action: op.action,
                ...(op.effect === 'write' ? { confirm: [op.id, op.port, op.action].join('.') } : {}),
                port: op.port,
                input: JSON.parse(text),
              }),
          )
        }
      >
        <Play />
        Invoke action
      </button>
    </>
  )
}

export function Operations({ data, busy, setBusy, refresh }) {
  const can = (role) => data.permissions.includes(role)
  const tabs = sections.filter(([id]) =>
    id === 'actions' ? data.canInvoke : can(id === 'proposals' ? 'deploy' : id),
  )
  const [tab, setTab] = useState(tabs[0]?.[0])
  const [result, setResult] = useState(null),
    [error, setError] = useState(''),
    [detail, setDetail] = useState(null),
    [receipt, setReceipt] = useState(null)
  const [cursor, setCursor] = useState(0),
    [tick, reload] = useState(0)
  useEffect(() => {
    let cancelled = false
    setResult(null)
    setError('')
    setDetail(null)
    setReceipt(null)
    if (!tab) return
    api(tab, cursor ? { after: cursor } : undefined)
      .then((r) => {
        if (!cancelled) setResult(r)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [tab, cursor, tick])
  async function run(fn, inspect = false) {
    setError('')
    setBusy(true)
    try {
      const r = await fn()
      if (inspect) setDetail(r)
      else setReceipt(r)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const needsProposal = data.dualControl || !can('deploy')
  const removes = detail?.changes?.some((c) => c.operation === 'remove')
  return (
    <>
      <div className="ops-nav">
        {tabs.map(([id, label, Icon]) => (
          <button
            key={id}
            disabled={busy}
            aria-pressed={tab === id}
            onClick={() => {
              setResult(null)
              setDetail(null)
              setReceipt(null)
              setTab(id)
              setCursor(0)
              reload((t) => t + 1)
            }}
          >
            <Icon />
            {label}
          </button>
        ))}
      </div>
      <div className="body ops">
        <div className="ops-heading">
          <span>
            <strong>{data.project}</strong> · {data.actor}
          </span>
          <Button
            title="Refresh activity"
            disabled={busy}
            onClick={() => {
              setCursor(0)
              reload((t) => t + 1)
            }}
          >
            <RefreshCw />
          </Button>
        </div>
        {(busy || (!result && !error && tab)) && <LoaderCircle className="spin" />}
        {error && <p className="error">{error}</p>}
        {!tabs.length && <p>No operation permissions for this workspace.</p>}
        {detail && !receipt && (
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              setDetail(null)
              setError('')
            }}
          >
            <ArrowLeft />
            Back
          </button>
        )}
        {receipt && tab === 'actions' && detail ? (
          <ActionResult
            op={detail}
            receipt={receipt}
            back={() => {
              setReceipt(null)
              setDetail(null)
            }}
          />
        ) : receipt ? (
          <>
            <h3 className="valid">Request completed</h3>
            <OutputMetrics value={receipt.output} />
            {Object.entries(receipt.outputs || {}).map(([port, value]) => (
              <OutputMetrics key={port} value={value} />
            ))}
            <Json data={receipt} />
          </>
        ) : detail ? (
          <>
            {tab === 'actions' ? (
              <Action op={detail} submit={run} busy={busy} />
            ) : (
              <>
                <h3>{tab === 'history' ? 'Review restoration' : 'Review proposal'}</h3>
                {detail.actor && (
                  <p>
                    Submitted by {detail.actor}. Expires {when(detail.expires)}.
                  </p>
                )}
                {detail.changes.map((c, i) => (
                  <div className="row" key={i}>
                    <strong>{c.id}</strong>
                    <em className={c.operation}>{c.operation}</em>
                  </div>
                ))}
                <details>
                  <summary>Configuration and release pins</summary>
                  <Json data={detail} />
                </details>
                {removes && (
                  <p className="error">This change decommissions resources and may delete their data.</p>
                )}
                {detail.destroy ? (
                  <p>
                    Use the Hub API with the project confirmation to decommission an entire deployment.
                  </p>
                ) : tab === 'history' && needsProposal ? (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const proposed = await api('plan', { revision: detail.restore, propose: true })
                        return { submitted: true, expires: when(proposed.expires) }
                      })
                    }
                  >
                    Submit restoration
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      (removes && !can('prune')) ||
                      (data.dualControl && detail.actor === data.actor)
                    }
                    onClick={() =>
                      run(async () => {
                        const r = await api('apply', { review: detail.review, prune: removes })
                        await refresh()
                        return r
                      })
                    }
                  >
                    {removes
                      ? 'Approve and remove'
                      : tab === 'history'
                        ? 'Restore revision'
                        : 'Approve deployment'}
                  </button>
                )}
                {tab === 'proposals' && (
                  <button
                    className="remove"
                    disabled={busy}
                    onClick={() => run(() => api('reject', { review: detail.review }))}
                  >
                    Reject proposal
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          result && (
            <>
              {tab === 'history' && (
                <>
                  {result.paused && <p className="error">{result.paused}</p>}
                  {!result.revisions.length ? (
                    <p>No deployment revisions yet.</p>
                  ) : (
                    <>
                      {can('reconcile') && (
                        <button
                          disabled={busy}
                          className="secondary"
                          onClick={() => run(() => api('reconcile', {}))}
                        >
                          <RefreshCw />
                          Reconcile now
                        </button>
                      )}
                      {result.revisions.map((r) => (
                        <div key={r.n} className="row">
                          <em>#{r.n}</em>
                          <span>
                            <b>{r.title}</b>
                            <small>
                              {r.actor} · {when(r.at)}
                            </small>
                          </span>
                          {r.version && can('plan') && (
                            <button
                              className="link"
                              disabled={busy}
                              onClick={() =>
                                run(
                                  async () => ({
                                    ...(await api('plan', { revision: r.n })),
                                    restore: r.n,
                                  }),
                                  true,
                                )
                              }
                            >
                              Review #{r.n}
                            </button>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </>
              )}
              {tab === 'proposals' &&
                (!result.length ? (
                  <p>No pending proposals.</p>
                ) : (
                  result.map((p) => (
                    <button key={p.review} className="choice" onClick={() => setDetail(p)}>
                      <ListChecks />
                      {p.actor} · {p.changes.length} resources
                      <ArrowRight />
                    </button>
                  ))
                ))}
              {tab === 'actions' &&
                (!result.length ? (
                  <p>No authorized actions on deployed resources.</p>
                ) : (
                  result.map((op) => (
                    <button
                      className="choice"
                      key={op.id + op.port + op.action}
                      onClick={() => setDetail(op)}
                    >
                      <Play />
                      {op.id} · {op.port}.{op.action}
                      <ArrowRight />
                    </button>
                  ))
                ))}
              {tab === 'deliveries' && (
                <>
                  <p>
                    Review the exact input before allowing an action. Retried requests keep the original
                    delivery ID.
                  </p>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => run(() => api('dispatch', {}))}
                  >
                    Process due deliveries
                  </button>
                  {!result.length && <p>No deliveries yet.</p>}
                  {result.map((job) => (
                    <section className="upgrade-panel" key={job.id}>
                      <strong>
                        {job.name} · {job.status}
                      </strong>
                      <small>
                        {job.target} · {job.attempts} attempts
                      </small>
                      {job.destination && (
                        <small className="destination">Destination · {job.destination}</small>
                      )}
                      {job.obsolete && <p>This workflow changed. Only rejection is available.</p>}
                      <Json data={job.input} />
                      {job.error && <p className="error">{job.error}</p>}
                      {(['waiting', 'failed'].includes(job.status)
                        ? job.obsolete
                          ? ['reject']
                          : [job.status === 'failed' ? 'retry' : 'approve', 'reject']
                        : []
                      ).map((decision) => (
                        <button
                          key={decision}
                          className="secondary"
                          disabled={busy}
                          onClick={() => run(() => api('decide', { id: job.id, decision }))}
                        >
                          {decision}
                        </button>
                      ))}
                    </section>
                  ))}
                </>
              )}
              {tab === 'metrics' && (
                <>
                  <p>
                    Revision {result.revision} · {result.paused ? 'Reconciliation paused' : 'Active'}
                  </p>
                  {result.queue && (
                    <section className="queue-summary">
                      <h3>Project activity</h3>
                      <dl>
                        <div>
                          <dt>In progress or queued</dt>
                          <dd>{result.queue.depth}</dd>
                        </div>
                        <div>
                          <dt>Peak queue</dt>
                          <dd>{result.queue.peak}</dd>
                        </div>
                        <div>
                          <dt>Completed requests</dt>
                          <dd>{result.queue.completed}</dd>
                        </div>
                        <div>
                          <dt>Average wait</dt>
                          <dd>
                            {Math.round(result.queue.waitMs / Math.max(1, result.queue.completed))} ms
                          </dd>
                        </div>
                      </dl>
                      <small>Since the last Hub restart</small>
                      <h3>Delivery status</h3>
                      <dl>
                        <div>
                          <dt>Awaiting approval</dt>
                          <dd>{result.deliveries.waiting || 0}</dd>
                        </div>
                        <div>
                          <dt>Queued or running</dt>
                          <dd>{(result.deliveries.pending || 0) + (result.deliveries.running || 0)}</dd>
                        </div>
                        <div>
                          <dt>Completed</dt>
                          <dd>{result.deliveries.done || 0}</dd>
                        </div>
                        <div>
                          <dt>Failed</dt>
                          <dd>{result.deliveries.failed || 0}</dd>
                        </div>
                      </dl>
                      <h3>Operation totals</h3>
                    </section>
                  )}
                  {result.operations.map((op, i) => (
                    <div className="row" key={i}>
                      <span>
                        <b>
                          {op.operation} · {op.outcome}
                        </b>
                        <small>{op.durationMs} ms total</small>
                      </span>
                      <em>{op.count}</em>
                    </div>
                  ))}
                </>
              )}
              {result.items && (
                <>
                  {!result.items.length && <p>No more records.</p>}
                  {result.items.map((row, i) => (
                    <details key={i}>
                      <summary>
                        {row.type || row.operation} · {row.subject || row.actor} {row.outcome} ·{' '}
                        {when(row.time || row.at)}
                      </summary>
                      <Json data={row} />
                    </details>
                  ))}
                  {result.items.length > 0 && (
                    <button className="link" onClick={() => setCursor(result.cursor)}>
                      Read after {result.cursor}
                      <ArrowRight />
                    </button>
                  )}
                </>
              )}
            </>
          )
        )}
      </div>
    </>
  )
}
