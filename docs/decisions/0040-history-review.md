# 0040 · Review a revision or resume an interrupted attempt

The revision list identifies committed designs. A failed operation can also leave a resource journal and an attempt that is newer than the last revision. A ticket in a different project can still be awaiting approval. Deciding which configuration to deploy requires all three observations.

## Alternatives considered

[Helm rollback](https://helm.sh/docs/helm/helm_rollback/) supports choosing a previous release by revision. Omitting the number lets Helm choose the previous release. For this workflow the planner always names the intended source. Repeated changes can give two revisions identical configurations.

[Kubernetes Deployment history](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#rolling-back-a-deployment) scopes a rollback to the Pod template. OrgKit also needs a precise boundary. A revision restores a desired configuration with its recorded inputs and release selection. It cannot rewind a remote ticket, a chat message, an approved delivery or another person's later edit. Neither orchestration tool is a prerequisite.

## Decision

Keep the existing Hub plan, proposal and application paths. The planner selects either a committed revision or the current interruption identifier. Add an [optional preview digest](../spec.md#hub-deployment-recovery) covering the selected source and everything checked when sharing that plan. A second request can ask the Hub to reject drift **before** exposing a proposal to operators. Checking the response only after submission would leave a period in which another person could approve a different plan.

Operators with history access see the source and whether the check was used. The digest provides optimistic concurrency control. It does not expire, grant permission or prove that someone read a preview. Tickets expire separately. Older clients remain supported. The read-only agent diagnostic stays read-only.

In the [staged organisation profile](../organisation-recovery.md), compare the approved blueprint digest, original workflow commitment, provider and destination bindings, four components and four contracts. Keep the existing journal rule. If a changed resource has a durable operation pending, finish that same operation before attempting an incompatible change. Never clear a pending operation to force the older plan through.

## Evidence and limits

The [interruption exercise](../../qualification/edition-failure.mjs) temporarily withholds a disposable credential at two distinct points. It checks the pause after restart, refusal to dispatch, review by two identities, queue preservation and audit outcomes. The [browser exercise](../../tests/browser-recovery.js) also checks an active revision and a stale submission. The exercises assume intact storage, controlled identities and legitimate service endpoints. Loss of the journal, compromise of a signer or uncertain effects after a remote restore need separate operational evidence.
