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
  AlertTriangle,
} from 'lucide-react'
import { api, connectAccount, selectProject } from './model'
import { Button } from './canvas'
import { Field, OutputMetrics } from './panels'
import { ActionResult } from './action-result'
import { ResourceChanges } from './transfer'
import { ProposalDiff } from './proposal-diff.jsx'
import { reviewBlocked } from './migration'
import { Interrupted, RecoveryReview, recoveryLabel } from './recovery'
import './activation.css'

export function BlueprintDigest({ sha256 }) {
  if (!sha256) return null
  return (
    <section className="blueprint-digest">
      <h4>Blueprint SHA-256</h4>
      <code>{sha256}</code>
      <small>Compare this with the pinned blueprint from the designer before approval.</small>
    </section>
  )
}

function ActivationActions({ actions }) {
  return (
    <ul>
      {actions.map(({ key, effect, direct }) => (
        <li key={key}>
          <code>{key}</code>
          <span>
            <strong className={effect}>{effect === 'write' ? 'Write' : 'Read'}</strong>
            {effect === 'write'
              ? direct
                ? 'Confirmation required'
                : 'No direct write permission'
              : direct
                ? 'Direct'
                : 'No direct access'}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function ActivationReview({ review }) {
  if (!Array.isArray(review?.actions)) return null
  const { actions, truncated } = review
  const visible = 6
  return (
    <section className="activation-review" aria-label="Activation review">
      <h4>
        <KeyRound aria-hidden="true" />
        Activation at planning
      </h4>
      <p>
        The plan matched the project’s activation settings. The Hub checks them again before deployment.
      </p>
      {actions.length ? (
        <>
          <ActivationActions actions={actions.slice(0, visible)} />
          {actions.length > visible && (
            <details>
              <summary>Show more actions ({actions.length - visible})</summary>
              <ActivationActions actions={actions.slice(visible)} />
            </details>
          )}
          <small>
            Actions visible to your role may include aliases. Delivery approvals are separate.
          </small>
        </>
      ) : (
        !truncated && <p>No actions were visible to your role.</p>
      )}
      {truncated && <strong>Some actions are omitted from this preview.</strong>}
    </section>
  )
}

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
      load({ ...(await api('workspace')), deliveryPages: account.deliveryPages === true })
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

const deliveryStates = {
  waiting: 'Awaiting approval',
  pending: 'Queued',
  checking: 'Awaiting confirmation',
  running: 'Running',
  failed: 'Failed',
  done: 'Completed',
  rejected: 'Rejected',
}

// A protected project can have deliveries outside this operator's scope.
// Only the Hub can determine that a deployment is allowed.
export function deliveryBlocked(plan) {
  return plan?.protectDeliveries === true && plan.deliveryImpact?.length > 0
}

export function DeliveryImpact({ plan, proposal, refresh, busy }) {
  const { deliveryImpact: routes = [], protectDeliveries } = plan
  if (!routes.length && !protectDeliveries) return null
  const blocked = deliveryBlocked(plan)
  return (
    <section
      className={'delivery-impact' + (routes.length ? ' warning' : '')}
      aria-label="Delivery impact"
    >
      <h4>
        {routes.length ? <AlertTriangle /> : <ShieldCheck />}
        Delivery impact
      </h4>
      {protectDeliveries && (
        <p>
          <strong>Delivery protection is on.</strong> The Hub checks all affected deliveries before
          deployment, including those outside your access.
        </p>
      )}
      {blocked && (
        <p>
          <strong>Deployment blocked</strong> ·{' '}
          {proposal
            ? 'This proposal shows the queue at submission. Resolve any remaining deliveries and submit a new proposal.'
            : 'Resolve the affected deliveries, then review a fresh plan.'}
        </p>
      )}
      {routes.length > 0 && (
        <>
          <p>
            Only outstanding deliveries you can access are shown. Completed and rejected deliveries are
            excluded. Older installations may include requests with an unknown original route.
          </p>
          {routes.map(({ name, target, destination, change, counts, attempted }) => (
            <div key={name + ':' + target} className="impact-route">
              <div>
                <strong>{name}</strong> ·{' '}
                <span>{change === 'removed' ? 'Route removed' : 'Route changed'}</span>
              </div>
              <div>Target · {target}</div>
              {destination && <div>Destination · {destination}</div>}
              <ul>
                {['waiting', 'pending', 'running', 'checking', 'failed'].map(
                  (state) =>
                    counts[state] > 0 && (
                      <li key={state}>
                        {deliveryStates[state]} · {counts[state]}
                      </li>
                    ),
                )}
                <li>Attempted · {attempted}</li>
              </ul>
            </div>
          ))}
          <p>
            {!blocked && 'Applying this plan makes these deliveries obsolete. '}
            Attempted deliveries may already have taken effect. OrgKit cannot cancel remote work.
          </p>
        </>
      )}
      {proposal && !blocked && (
        <p>
          This proposal shows the queue at submission. If affected deliveries change, submit a new
          proposal.
        </p>
      )}
      {refresh && (
        <button className="secondary" disabled={busy} onClick={() => refresh()}>
          <RefreshCw />
          Refresh plan
        </button>
      )}
    </section>
  )
}

function Delivery({ job, busy, decide, canStop }) {
  const [confirming, setConfirming] = useState(false)
  const review = ['waiting', 'failed'].includes(job.status)
  const active = ['pending', 'checking', 'running'].includes(job.status)
  const decision = job.status === 'waiting' ? 'approve' : 'retry'
  return (
    <section className="upgrade-panel delivery">
      <strong>
        {job.name} · {job.status}
      </strong>
      <small>
        {job.target} · {job.attempts} {job.attempts === 1 ? 'attempt' : 'attempts'}
        {job.checks > 0 && ` · ${job.checks} ${job.checks === 1 ? 'deferral' : 'deferrals'}`}
      </small>
      {job.destination && <small>Destination · {job.destination}</small>}
      {job.approver && <small>Decision by {job.approver}</small>}
      {job.status === 'checking' && (
        <p>The provider accepted this request. Completion is still unconfirmed.</p>
      )}
      {active && job.due > 0 && <small>Next attempt due {when(job.due)}</small>}
      {job.obsolete && review && <p>This workflow changed. Only rejection is available.</p>}
      {job.obsolete && active && <p>This delivery belongs to an earlier workflow.</p>}
      <Json data={job.input} />
      <details>
        <summary>Delivery ID</summary>
        <code>{job.id}</code>
      </details>
      {job.error && <p className="error">{job.error}</p>}
      {review && !job.obsolete && (
        <button className="secondary" disabled={busy} onClick={() => decide(decision)}>
          {decision}
        </button>
      )}
      {review && (
        <button className="secondary" disabled={busy} onClick={() => decide('reject')}>
          reject
        </button>
      )}
      {canStop &&
        active &&
        (confirming ? (
          <div className="stop-delivery">
            <p>
              OrgKit will stop further attempts. Work already accepted by the provider may still finish.
            </p>
            <button className="remove" disabled={busy} onClick={() => decide('reject')}>
              Confirm stop
            </button>
            <button autoFocus className="link" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="remove" disabled={busy} onClick={() => setConfirming(true)}>
            Stop further attempts
          </button>
        ))}
    </section>
  )
}

async function reviewHistory(source) {
  const plan = await api('plan', source)
  // The same design can be selected from a revision or an interrupted attempt.
  // Match the source explicitly, even when both plans report resuming=true.
  const matches =
    source.revision !== undefined
      ? plan.restoreRevision === source.revision
      : plan.restoreRevision === undefined &&
        plan.recovery?.id === source.recovery &&
        plan.recovery.operation === 'apply' &&
        plan.resuming === true
  if (!matches || typeof plan.historyReview !== 'string' || !/^[a-f0-9]{64}$/.test(plan.historyReview))
    throw Error(
      'The Hub did not confirm the selected history review. Ask an operator to update the Hub, then review the plan again.',
    )
  return plan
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
  const [filter, setFilter] = useState('')
  const [pages, setPages] = useState([])
  const paged = tab === 'deliveries' && data.deliveryPages
  const before = pages.at(-1)
  useEffect(() => {
    let cancelled = false
    setResult(null)
    setError('')
    setDetail(null)
    setReceipt(null)
    if (!tab) return
    const request = paged
      ? api('deliverypage', { before, status: filter || undefined })
      : api(tab, cursor ? { after: cursor } : undefined)
    request
      .then((r) => {
        if (!cancelled) setResult(r)
      })
      .catch((e) => {
        if (!cancelled) setError(e.message)
      })
    return () => {
      cancelled = true
    }
  }, [tab, cursor, tick, paged, filter, before])
  async function run(fn, inspect = false) {
    setError('')
    setBusy(true)
    try {
      const r = await fn()
      if (inspect) setDetail(r)
      else setReceipt(r)
    } catch (e) {
      if (tab === 'history') setDetail(null)
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const needsProposal = data.dualControl || !can('deploy')
  const recovering = tab === 'history' && !!detail && detail.restoreRevision === undefined
  const removes = detail?.changes?.some((c) => c.operation === 'remove')
  const deliveries = paged ? result?.items : result
  const awaitingConfirmation =
    paged && Array.isArray(receipt) && receipt.some((job) => job.status === 'checking')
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
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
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
            {awaitingConfirmation ? (
              <>
                <h3>Waiting for provider confirmation</h3>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setFilter('checking')
                    setPages([])
                    reload((t) => t + 1)
                  }}
                >
                  View unconfirmed deliveries
                </button>
              </>
            ) : (
              <h3 className="valid">Request completed</h3>
            )}
            {tab === 'history' && receipt.submitted && (
              <p>
                {recovering ? 'Recovery' : 'Restoration of revision #' + detail.restoreRevision}{' '}
                submitted. An operator can review it in Proposals until {receipt.expires}.
              </p>
            )}
            {tab === 'deliveries' && (
              <button className="link" disabled={busy} onClick={() => reload((t) => t + 1)}>
                <ArrowLeft />
                Back to deliveries
              </button>
            )}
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
                <h3>
                  {recovering
                    ? 'Review recovery'
                    : tab === 'history'
                      ? 'Review restoration'
                      : 'Review proposal'}
                </h3>
                {detail.actor && (
                  <p>
                    Submitted by {detail.actor}. Expires {when(detail.expires)}.
                  </p>
                )}
                <RecoveryReview plan={detail} />
                <BlueprintDigest sha256={detail.blueprintSha256} />
                {(tab === 'proposals' || detail.restoreRevision) && (
                  <ProposalDiff workspace={data} proposal={detail} />
                )}
                <DeliveryImpact plan={detail} proposal={tab === 'proposals'} />
                <ActivationReview review={detail.activationReview} />
                {tab === 'history' && needsProposal && (
                  <p>
                    Submit the {recovering ? 'recovery' : 'restoration'} for operator approval.
                    {detail.recovery && ' The deployment will stay paused until approval.'}
                  </p>
                )}
                {data.dualControl && detail.actor === data.actor && (
                  <p>A different operator must approve this proposal.</p>
                )}
                <ResourceChanges changes={detail.changes} compact />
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
                    disabled={busy || reviewBlocked(detail)}
                    onClick={() =>
                      run(async () => {
                        const request = recovering
                          ? { recovery: detail.recovery.id }
                          : { revision: detail.restoreRevision }
                        const proposed = await api('plan', {
                          ...request,
                          propose: true,
                          expectedHistoryReview: detail.historyReview,
                        })
                        return { submitted: true, expires: when(proposed.expires) }
                      })
                    }
                  >
                    {recovering ? 'Submit recovery' : 'Submit restoration'}
                  </button>
                ) : (
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      reviewBlocked(detail) ||
                      deliveryBlocked(detail) ||
                      (removes && !can('prune')) ||
                      (data.dualControl && detail.actor === data.actor)
                    }
                    onClick={() =>
                      run(async () => {
                        const r = await api('apply', { review: detail.review, prune: removes })
                        try {
                          await refresh()
                        } catch {
                          setError(
                            'Deployment succeeded. The workspace could not reload. Reopen it when the catalog is available.',
                          )
                        }
                        return r
                      })
                    }
                  >
                    {removes
                      ? 'Approve and remove'
                      : recovering
                        ? 'Resume deployment'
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
                  {result.recovery ? (
                    <Interrupted
                      recovery={result.recovery}
                      busy={busy}
                      review={
                        can('history') &&
                        can('plan') &&
                        result.recovery.id &&
                        (() => run(() => reviewHistory({ recovery: result.recovery.id }), true))
                      }
                    />
                  ) : (
                    result.paused && <p className="error">{result.paused}</p>
                  )}
                  {!result.revisions.length ? (
                    <p>No deployment revisions yet.</p>
                  ) : (
                    <>
                      {can('reconcile') && (
                        <button
                          disabled={busy || !!result.paused || !!result.recovery}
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
                              onClick={() => run(() => reviewHistory({ revision: r.n }), true)}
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
                      {(p.recovery || p.restoreRevision) && recoveryLabel(p) + ' · '}
                      {p.actor} · {p.changes.length} {p.changes.length === 1 ? 'resource' : 'resources'}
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
                  <div className="delivery-controls">
                    {paged && (
                      <label>
                        Delivery status
                        <select
                          disabled={busy}
                          value={filter}
                          onChange={(e) => {
                            setFilter(e.target.value)
                            setPages([])
                          }}
                        >
                          <option value="">All statuses</option>
                          {Object.entries(deliveryStates).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => run(() => api('dispatch', {}))}
                    >
                      Process due deliveries
                    </button>
                  </div>
                  <p>
                    Review inputs before approval. Retries reuse the delivery ID.
                    {paged && ' Processing includes due deliveries outside this view.'}
                  </p>
                  {paged && (before || result.next) && (
                    <nav className="delivery-nav" aria-label="Delivery pages">
                      <button
                        className="link"
                        disabled={busy || !before}
                        onClick={() => setPages(pages.slice(0, -1))}
                      >
                        <ArrowLeft /> Newer
                      </button>
                      <span aria-live="polite">Page {pages.length + 1}</span>
                      <button
                        className="link"
                        disabled={busy || !result.next}
                        onClick={() => setPages([...pages, result.next])}
                      >
                        Older <ArrowRight />
                      </button>
                    </nav>
                  )}
                  {!deliveries.length && (
                    <p>{filter || before ? 'No deliveries in this view.' : 'No deliveries yet.'}</p>
                  )}
                  {deliveries.map((job) => (
                    <Delivery
                      key={job.id}
                      job={job}
                      busy={busy}
                      canStop={paged}
                      decide={(decision) => run(() => api('decide', { id: job.id, decision }))}
                    />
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
                        {data.deliveryPages && (
                          <>
                            <div>
                              <dt>Awaiting confirmation</dt>
                              <dd>{result.deliveries.checking || 0}</dd>
                            </div>
                            <div>
                              <dt>Rejected</dt>
                              <dd>{result.deliveries.rejected || 0}</dd>
                            </div>
                          </>
                        )}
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
              {tab !== 'deliveries' && result.items && (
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
