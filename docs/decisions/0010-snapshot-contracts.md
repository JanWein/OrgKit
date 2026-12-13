# Separate the transfer representation from the live port value

**Status** · Accepted for 1.9.0

## Problem

A queue can report a count to downstream applications. A replacement needs the original ticket numbers, observed revisions, delivery receipts and announcement state to resume work safely. Counting tickets after import cannot detect a lost receipt or a duplicate announcement.

## Alternatives

- Expose the entire history through the ordinary output. Every consumer bound to the port would receive records it may never need.
- Copy each provider's storage files. This couples replacements to a particular engine, schema and recovery log.
- Add a separate export action. This would require its own rules for authorization, review, import, retries and verification alongside the existing transfer operation.

## Decision

Let a signed capability declare an optional [snapshot schema](../spec.md#resource-snapshot-profile). Reuse the existing `snapshot` and `apply` operations and exact `migrate` grants. A capability without this declaration keeps its ordinary value as its transfer format. The [ticket example](../ticket-history.md) adds a companion port so existing consumers can keep the original queue contract.

Verify a fresh export from the target before releasing its events. Remember a digest of the source identity and transfer data while the import is pending. This catches a changed source on retry without keeping a second copy of the payload in deployment state. Check outstanding work before replacing workflow routes so that a provider change cannot silently invalidate an active approval.

## Consequences

Both implementations must agree on domain semantics and deterministic ordering. A matching digest covers only the exported representation. The providers must preserve any other state through their own procedures. Transfer data passes through trusted processes and may contain information absent from the live port. The [protocol](../providers.md#resource-transfer) describes exposure, version support and recovery.

The runtime retains the source record after a successful copy and leaves the original resource intact. A provider transaction, the Hub event log and the deployment journal cannot commit atomically across hosts. Operators still need checkpoints and a tested recovery path. The [adapter tests](../../tests/ticket-history.test.js), [worker checks](../../tests/worker-snapshot.test.js) and [delivery tests](../../tests/transfer-deliveries.test.js) cover these boundaries separately.
