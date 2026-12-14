# 0028 · Recheck both checkpoint signers when a key is withdrawn

Accepted for the standalone Portfolio Audit 1.2.0 tool.

## Context

In the [two-stage procedure](0026-portfolio-checkpoints.md) a second reviewer
binds the fingerprint and checkpoint of the first witness. Substituting a
different key breaks that link. Replaying a valid signature with the old
fingerprint still works after a witness loses authorization. A reader needs
to apply the operator's current trust decision to the entire chain.

## Decision

Keep the signed bytes and external checkpoint pins. Give every staged command
one optional local policy with a separately approved digest. Check all signer
fingerprints against the same snapshot before opening evidence, service account
files or output files. Verification still checks the actual public keys and
signatures. An empty approved list prevents acceptance of any signature.

The [TUF root metadata model](https://theupdateframework.github.io/specification/latest/#file-formats-root-json)
assigns role keys through trusted metadata and permits key replacement.
Portfolio Audit has no update client or trusted metadata history. A protected
launcher and an operator-managed list keep this offline tool usable without a
registry. This design does not implement TUF. Operators distributing policies
across hosts still need a mechanism to authenticate new versions and prevent
rollback.

## Consequences

The [policy](../../examples/portfolio-audit/KEYS.md) is optional for compatibility.
An operator relying on it must protect the executable, launcher, settings and
approval record. Restoring an old digest and file together can reauthorize a
withdrawn signer. Evidence cannot establish whether a signature predates a
compromise. A withdrawn first witness therefore blocks the entire chain.
An independently reviewed second signature can replace a withdrawn second
witness if the first checkpoint and key remain trusted.
