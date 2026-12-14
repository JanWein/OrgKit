# 0032 · Limit a transfer to a reviewed resource and direction

Accepted for runtime 1.28.

## Problem

The [history contract](0010-snapshot-contracts.md) lets two compatible trackers exchange records. Granting both providers the contract also let them transfer another team's records under the same plan permissions. The deployment review had no independent operator limit on which resource, component release or direction could participate. A worker could discover a missing import permission after an earlier step or an export.

## Alternatives considered

- [Kubernetes NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/) requires both applicable egress and ingress rules to permit a connection. We adopted the principle that both sides consent independently. Network reachability cannot identify an OrgKit ticket store or manifest.
- [Open Policy Agent](https://www.openpolicyagent.org/docs/policy-language) can express more complex rules. Here the inputs are already deterministic and both operators need the same small, inspectable object during disconnected recovery. A separate policy engine would add a dependency for this case. An operator can still generate reviewed grants externally.
- [SPIFFE workload identities](https://spiffe.io/docs/latest/spiffe-about/spiffe-concepts/) address who is operating an endpoint. This decision covers which transfer is allowed inside an existing trust relationship. A route is insufficient evidence of workload identity.
- The [SQLite Online Backup API](https://www.sqlite.org/backup.html) copies a database. Keep consistent backups for recovery. The trackers use different layouts and the handoff needs business records, delivery IDs and event state in a shared order.

## Decision and consequences

Keep contract-wide grants compatible. When either side opts in, derive and compare the [same directed row](../spec.md#scoped-migration-routes) on both sides. Check all remote participants before the Hub pauses and repeat local worker checks on the actual requests. Bind the reviewed row to the transfer journal. A receiving worker returns a digest after validating the copy, which avoids a second export of its records.

Require durable execution and keep unresolved jobs on unchanged routes. A directional grant for one resource does not change a pinned activation or authorize an unrelated replacement. The [two-team test](../../qualification/portable/history-teams.mjs) exercises both cases of outstanding notification state. The [interruption test](../../qualification/portable/recovery.mjs) exercises a refusal and a lost response.

An authenticated client can access approved source data directly. Controller and native adapters remain trusted. A preflight is a point-in-time check and offers no lock across hosts. Operators must pause other writers, isolate credentials and verify backups. A grant does not prove that the declared data is complete, the destination is honest or the operation can be reversed.
