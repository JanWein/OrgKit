# 0018 · Check open deliveries before changing a workflow

Accepted for runtime 1.16.0.

## Context

A proposal to remove a notification workflow can leave every resource unchanged. An operator can approve a notice after the proposal was submitted. Neither the stored deployment revision nor the resource plan reflects this decision. An update could then make the newly approved notice obsolete.

## Alternatives

- [HTTP conditional requests](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) and [Kubernetes resource versions](https://kubernetes.io/docs/reference/using-api/api-concepts/#updates-to-existing-resources) check that reviewed state is still current. A single version for the whole queue would also invalidate a proposal whenever an unrelated team delivered a message.
- [Kubernetes finalizers](https://kubernetes.io/docs/concepts/overview/working-with-objects/finalizers/) let controllers complete work during deletion. Here a route can disappear during a normal update. An accepted deletion could also leave the operator unable to decide an open delivery on the old installation.
- An adapter can query its own receiver. It cannot see the Hub's unstarted requests, project scope or the changing dependencies of other adapters.

## Decision

Use the existing Hub review ticket. In a read transaction compare the stored route bindings with the candidate graph and stream matching unfinished jobs in stable order. Hash the complete rows with their confirmation state. Keep the digest private and hold counts by workflow and target. Repeat under the project writer lock before consuming the review, pausing the project or activating a route. A different set of requests with the same counts fails this check. No new wire digest or shared queue counter is required.

For ordinary plans, make refusal to retire open work an operator setting. Preserve the existing mandatory checks for transfers and recovery. Each reader sees only the groups authorized for that identity. Projects opting in can block a deployment even for a reviewer who cannot see the affected deliveries.

## Boundaries

This compares two snapshots. A request created and completed in between leaves no outstanding work to retire. The Hub cannot detect an event still held at an external source or an account silently changed behind a stable credential. Keep one writer, review destination records and preserve the original audit trail. The check is local to the reviewed deployment. It provides no general transaction with the receiver.
