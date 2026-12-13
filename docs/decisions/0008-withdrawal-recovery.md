# Keep withdrawal decisions outside restored deployment state

**Status** · Accepted for 1.7.0

## Problem

The Git project can be handed to another organization with signed releases, a reviewed policy and an offline cache. Its receiver may restore all three from a valid checkpoint which predates a withdrawal. The checkpoint digest proves which bytes were copied. It cannot say which permissions should be in force today. An offline status or destroy call could previously reach the adapter even after a local component withdrawal.

## Alternatives

- Rebuild every policy by hand before recovery. This works for small sites but depends on finding every copy of a policy, including offline clients and workers.
- Require an online revocation service at execution time. All participants would need a reachable service during recovery, including sites intentionally operating offline.
- Use [The Update Framework](https://theupdateframework.github.io/specification/latest/) to deliver notices and keep the operator's approved decisions separately. TUF provides version, signature and expiration checks using previously trusted metadata. Its [client](https://theupdateframework.readthedocs.io/en/stable/api/tuf.ngclient.updater.html) needs trusted initial metadata and a persistent cache. Neither a feed signature nor the cache captures an operator's local decision to accept a particular withdrawal.

## Decision

Offer the third approach with [optional TUF delivery](../../examples/revocations/README.md). Offline operators can obtain notices by other trusted means. Reuse the same three-field request and publisher fingerprint as the existing command. Make the separate, cumulative [operator file](../revocation.md) an optional deployment setting. Keep write access with an administrator. Carry existing denials forward during a separately confirmed key change. Apply the restrictions on both sides of the execution boundary.

Check the deployed component, adapter and grant independently. A worker records the target of an authorized apply outside the adapter directory. It can compare later requests to that record offline. A client with the setting enabled performs a [remote removal check](../providers.md#remote-teardown-checks) before teardown to catch known worker denials before any destructive call. Legacy clients keep their existing protocol.

## Consequences

The operator now has a second piece of recovery material. Protect its current digest independently. Loss of a configured list should interrupt use until the list is restored. Services do not infer which list the administrator intended, detect a rollback of the entire trust environment or cancel running calls. The check and the effect are separate requests. An operator must handle a partially completed operation if authorization changes or a connection fails between them.

The [recovery exercise](../../qualification/withdrawal.mjs) also exposed missing empty application directories on restore. Checkpoints now include the empty leaves for each store in the authenticated manifest. This leaves the inventories used to sign adapter packages unchanged.
