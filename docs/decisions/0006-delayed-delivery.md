# Delayed workflow actions

**Status** · Accepted for 1.5.0

## Problem

The native adapter has 15 seconds per invocation. Remote jobs can continue long after this. The task example previously treated every successful HTTP status as completion. [RFC 9110 section 15.3.3](https://www.rfc-editor.org/rfc/rfc9110.html#name-202-accepted) allows accepted work to fail later. A stored approval could also outlive a change of account or a different resource behind the same exported port.

## Alternatives considered

- Keeping a process open until the service finishes would occupy the project writer and extend the lifetime of credentials.
- A workflow service such as Temporal offers [asynchronous activity completion](https://docs.temporal.io/activity-execution) and [retryable activities](https://docs.temporal.io/activity-definition). Existing installations can keep that orchestration behind a provider. Requiring a separate cluster and callback authentication for the local queue would increase the deployment burden.
- The [asynchronous request-reply pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/asynchronous-request-reply) allows a service to accept work, supply a status location and request a delay. A provider can implement this using its own storage and permissions.

## Decision and consequences

Keep one bounded request per adapter invocation. Reserve a [small wait response](../providers.md#delayed-workflow-actions) only for deliveries. Keep protocol-specific status handling inside the adapter. The Hub stores the delay and repeats the same authorized action and delivery ID. The reference [task receiver](../task-receiver.md) derives the only permitted status URL from the destination and delivery ID, preserves the wait across lost replies and requires a final confirmation.

Revalidate permissions, route bindings and the decision maker before execution. Retire obsolete authorizations and require explicit recovery for old unfinished workflow journals. New metadata uses separate tables beside the existing jobs. [Upgrade instructions](../deliveries.md#upgrade-to-15) cover existing installations.

A single project writer, bounded retries and polling are suitable for modest queues. Scheduling and network latency affect completion time. External compensation, multi-writer consensus, uninterrupted availability and business-level deduplication remain responsibilities of the surrounding services and operators.
