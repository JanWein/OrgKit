# 0039 · Publish after the first deployment

A project operator cannot always approve the next year of releases at setup time. The [prearranged installer](0038-organisation-editions.md) discarded its signing key once the three private selections were signed. That remains useful when there will be no further publications. A different, explicit choice at setup lets the recipient keep a private signing key outside the stack.

## Decision

Keep the existing release format and grant model. Accept only the next cumulative, independently confirmed offline publication with the original signers, identical prior pins, the same trust constraints, and four new blueprints in the reviewed family. Rebuild the previous and proposed private selections. Confirm the review before signing the new local manifest. The registry and running services do not receive the private key.

Keep publication, catalog admission, deployment and delivery approvals separate. The receipt records the original company, catalog, service configuration and worker policy. Local ports may be reassigned before service startup. Review binds the actual registry and worker endpoints. Before deployment, a separate operator checks the proposed plan against the Hub's active lock. A catalog change invalidates unconsumed deployment plans. It does not make a delivery decision.

## Interruption and alternatives

Replacing a whole stack would interrupt the worker and require moving state. Instead, append exact signed data under immutable names, then write each expanded index, the private candidate, and finally the Hub policy using atomic file replacement. A process using the old snapshot ignores the extra releases. Authenticated registry readers may see them sooner. Keep the installation's offline bootstrap policy intact. A retry verifies any completed writes and refuses a conflict, including an alternate serialization of a private candidate.

Use the existing [SQLite writer lease](https://www.sqlite.org/lockingv3.html) just for refresh writers on one host. Each catalog reader sees a complete old or new policy. The lease does not coordinate manual edits or protect against an administrator who can replace local files. Recovering a missing candidate from the latest committed selection does not roll back a deployment. Do not remove installed pins to attempt a rollback.

[The Update Framework](https://theupdateframework.github.io/specification/latest/) separates update metadata, trust rotation and freshness checks. Its rollback and mix-and-match checks informed the preceding-snapshot requirement. This example does not implement TUF. It requires separately approved digests and protected local storage. It cannot detect a rollback of all recipient files together or establish freshness without an external reference. New keys, revocations, replacements and data migrations require a different review.

See the [publisher and recipient exercise](../late-updates.md) and [acceptance checks](../acceptance.md).
