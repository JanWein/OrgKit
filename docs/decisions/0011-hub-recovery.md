# Replan interrupted Hub deployments under current policy

**Status** · Accepted for 1.10.0

## Problem

A ticket transfer can finish and queue a team notice before the Hub records the new revision. A restart loses in-memory proposals. The last committed revision may describe a different provider or route. On a first deployment there may be no revision at all.

## Alternatives

- [Kubernetes controllers](https://kubernetes.io/docs/concepts/architecture/controller/) continually bring observed state closer to a desired state. The Hub uses this approach for routine reconciliation. After an interrupted deployment, an operator needs to decide which design should govern the next reconciliation.
- [Argo Workflows retry](https://argo-workflows.readthedocs.io/en/latest/cli/argo_retry/) reruns failed steps of an existing workflow. In OrgKit a failed revision write can leave every resource ready. Replanning the whole graph lets reviewers see how far the handoff actually progressed.
- [Temporal's activity guidance](https://docs.temporal.io/activity-definition) recommends idempotent operations because an effect may complete before its acknowledgement arrives. OrgKit keeps replay handling in [providers](../providers.md#durable-apply). Reusing an operation ID alone cannot establish that its current executable or destination still has approval.

## Decision

Use two short [SQLite transactions](https://www.sqlite.org/lang_transaction.html) in the [control ledger](../../core/ledger.js). Each starts with `BEGIN IMMEDIATE` to acquire the write transaction before making changes.

1. After authorization and before route activation, commit the project pause and a new attempt ID together. For apply, save the exact design and original transfers. For destroy, save the interruption summary. Release the database writer before executing providers.
2. On success, commit the new revision, its success audit entry and removal of the pause and interruption record together. If this transaction fails, the recorded attempt remains available for review.

The [Hub](../../core/hub.js) validates the record against its project, base revision and digest. It checks cached releases, execution pins, grants and routes again. A failure can occur on either side of route activation. Check unfinished deliveries against the stored route bindings and the rules of both the committed and interrupted designs before allowing a replacement plan to retire routes.

## Consequences

The [recovery identifier](../spec.md#hub-deployment-recovery) survives restart. Review tokens expire and remain in memory. Treat the ledger and its backups as sensitive because drafts contain inputs. The local digest detects accidental changes but cannot authenticate a store controlled by an attacker.

SQLite cannot commit provider writes, resource journals and delivery queues together. Recovery can call adapters again. Inspect ambiguous external effects and keep coordinated backups. Pre-1.10 pauses have no saved design. Without stored route epochs, any unfinished delivery can block recovery of such a project. Follow the [operator guide](../recovery.md) and test [restart](../../tests/recovery.test.js) and [route preservation](../../tests/recovery-routes.test.js) before upgrading.
