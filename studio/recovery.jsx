import React from 'react'
import { AlertTriangle, Activity, History, LogOut } from 'lucide-react'
import { TransferReview } from './transfer'
import { sameTransfer } from './migration'
import './recovery.css'

export function OfflineRecovery({ data, hasRoot, open }) {
  const history = data.permissions.includes('history')
  return (
    <section className="signin offline-recovery">
      <article>
        <div className="brand">
          <img src="/logo.svg" alt="" />
          OrgKit <em>Hub</em>
        </div>
        <h1>{hasRoot ? 'Offline recovery' : 'Deployment recovery'}</h1>
        {hasRoot ? (
          <p>
            The full catalog is unavailable for <b>{data.project}</b>. The workspace still refers to the
            previous revision or starting blueprint. The interrupted attempt is stored separately.
          </p>
        ) : (
          <p>
            The first deployment of <b>{data.project}</b> was interrupted before a revision was saved.
            The starting template is missing. The Hub kept the interrupted attempt for review.
          </p>
        )}
        <p>
          {history
            ? 'Open Operations → Revisions to inspect the interrupted deployment.'
            : data.permissions.includes('deploy')
              ? 'Open Operations → Proposals to review a recovery submitted by a planner.'
              : 'Ask a planner with revision history access to review the interrupted deployment.'}
        </p>
        <button className="primary" aria-label="Workspace operations" onClick={open}>
          <Activity /> Open operations
        </button>
        <button className="link" onClick={() => location.reload()}>
          <LogOut /> Sign out
        </button>
      </article>
    </section>
  )
}

function Attempt({ recovery }) {
  const { at, revision, transfers } = recovery
  if (!at) return null
  return (
    <small>
      {new Date(at).toLocaleString()} ·{' '}
      {revision ? 'Based on revision #' + revision : 'First deployment'} · {transfers}{' '}
      {transfers === 1 ? 'transfer' : 'transfers'}
    </small>
  )
}

export function Interrupted({ recovery, review, busy }) {
  const teardown = recovery.operation === 'destroy'
  return (
    <section className="recovery-note warning">
      <h4>
        <AlertTriangle />
        {teardown ? 'Interrupted teardown' : 'Interrupted deployment'}
      </h4>
      <Attempt recovery={recovery} />
      {teardown ? (
        <p>
          Reconciliation is paused. An operator must inspect remaining resources and review teardown
          through the Hub API.
        </p>
      ) : review ? (
        <>
          <p>
            Reconciliation is paused. Review the saved blueprint and inputs against the resources that
            remain.
          </p>
          <button className="secondary" disabled={busy} onClick={review}>
            <History /> Review interrupted deployment
          </button>
        </>
      ) : (
        <p>
          Reconciliation is paused. A planner with revision history access can submit the saved attempt
          for approval.
        </p>
      )}
    </section>
  )
}

export function recoveryLabel(plan) {
  if (plan.restoreRevision) return 'Restore revision #' + plan.restoreRevision
  if (!plan.recovery) return ''
  if (plan.resuming === false)
    return plan.recovery.operation === 'destroy'
      ? 'Replace interrupted teardown'
      : 'Replace interrupted deployment'
  return 'Resume interrupted deployment'
}

export function RecoveryReview({ plan }) {
  const restoring = !!plan.restoreRevision
  if (!plan.recovery && !restoring) return null
  const changed = plan.resuming === false
  const previous = (plan.originalTransfers || []).filter(
    (prior) => !plan.changes.some((current) => sameTransfer(prior, current)),
  )
  return (
    <>
      <section className={'recovery-note' + (changed ? ' warning' : '')}>
        <h4>
          {changed ? <AlertTriangle /> : <History />}
          {recoveryLabel(plan)}
        </h4>
        {plan.recovery ? (
          <Attempt recovery={plan.recovery} />
        ) : (
          <small>Latest revision #{plan.revision}</small>
        )}
        {restoring && (
          <p>
            The Hub deploys the saved blueprint, inputs and release pins as a new revision. It cannot
            undo external changes or restore earlier data, output values or the delivery queue.
          </p>
        )}
        {plan.recovery && (
          <p>
            {changed
              ? `Approval replaces the interrupted ${plan.recovery.operation === 'destroy' ? 'teardown' : 'deployment'}. Check any changes already made before continuing.`
              : restoring
                ? 'This revision matches the interrupted deployment. Some steps may have run already.'
                : 'This plan uses the saved blueprint and inputs. Some steps may have run already. Verify the remaining changes before approval.'}
          </p>
        )}
        {plan.actor && plan.historyBound !== undefined && (
          <small>
            {plan.historyBound
              ? 'The Hub checked this proposal against the planner’s preview digest.'
              : 'The planner supplied no preview digest. Verify the full proposal before approval.'}
          </small>
        )}
      </section>
      {!!previous.length && (
        <section className="previous-transfers">
          <h4>Original transfer plan</h4>
          <p>
            These transfers no longer appear in the same form. Check their actual status with the
            providers.
          </p>
          {previous.map((change) => (
            <TransferReview key={change.id} change={change} />
          ))}
          <h4>Current changes</h4>
        </section>
      )}
    </>
  )
}
