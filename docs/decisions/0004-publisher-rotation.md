# 0004 · Separate publisher key changes from release withdrawals

**Status** · Accepted for the development branch after 1.3.0

## Context

A v1 registry authenticates individual releases. The consumer may already have approved a signed snapshot, staged executable code, locked deployments and cached proofs. A registry can retain old verification keys for existing entries while requiring the current key for new uploads. Historically, adding a key to the consumer's `previousKeys` list allowed that key to verify any matching release until removed.

## Decision

Use an operator-confirmed fingerprint for a planned change of publisher. Restrict any overlap to one named key, the previous exact release set and an absolute UTC deadline. Check these limits where signatures and adapter grants are used. Keep file-based review and activation separate. Preserve signed manifest bytes and any existing portable selections. Keep the ordinary single-key and legacy previous-key policy formats readable.

A withdrawal can only add denied hashes. An optional [TUF client](../../examples/revocations/README.md) can fetch a notice from a separately trusted repository. Its root, metadata versions, expiration and cache belong to that distribution channel. It cannot grant an OrgKit package, promote a publisher key or edit an active policy.

## Alternatives and consequences

- Unrestricted former keys make the operational transition easy but leave no way to constrain the old signer to verified history.
- Requiring all publishers to adopt a new trust system would make existing static registries and offline folders harder to use. We keep the original v1 transport and verify replacement keys through an independent operator channel.
- [TUF's root update procedure](https://theupdateframework.github.io/specification/latest/#update-root) checks authorization by both old and new root roles and successive versions. The optional distribution example uses [python-tuf](https://theupdateframework.readthedocs.io/en/latest/api/tuf.ngclient.updater.html). The publisher transition relies on manual key confirmation and offers no such chain of root versions. Operators must guard against restoring obsolete local policy or stale caches.

The [operator procedure](../rotation.md) covers the consequences for running services. In particular, re-signing identical bytes cannot silently rewrite another author's pinned signer, replace reviewed code permissions or refresh an offline cache.
