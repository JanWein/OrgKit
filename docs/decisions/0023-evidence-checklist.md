# 0023 · Derive behavior checks from the recipient's selection

Accepted for runtime 1.21.0.

## Problem

The two readers in the [intake example](../intake.md) both expose `data` under one contract. Their root calls the exports `gitea` and `nextcloud`. In the [IT project](../../qualification/install-blueprint.mjs) one adapter serves two different components. Counting packages, contracts, adapters or root exports gives the wrong answer in at least one of these cases. An operator could previously discover a missing test only after assembling the proofs.

## Decision

Resolve the recipient's graph. Group component instances by exact release and physical output port, including outputs hidden inside a blueprint. Keep the instance paths and matching root aliases. Use one enumeration for installation and planning. Use one verifier for all supplied proofs. Only the planning command may return a successful partial result with gaps. An invalid submitted proof always fails.

The [in-toto Statement v1 specification](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) distinguishes the artifacts named by a statement from its predicate. A test can involve many packages while observing only one exported output. Follow the signed harness claim to the observed leaf. [SLSA's verification guidance](https://slsa.dev/spec/v1.2/verifying-artifacts) describes comparison against trusted expectations. Here the recipient chooses adapter releases, verification keys and statement digests separately from the publisher. This design makes no claim to a SLSA level.

## Alternatives and consequences

- A publisher-supplied list could omit a private output or steer consumers to its own reviewer. Generate an intentionally incomplete local template instead. The operator must check each harness port and fill in the approved files and pins.
- A separate server-side proof store would require handling operator files, test values and reviewer trust in Studio. Keep the design API static and optional. Agents receive a smaller structural view. CLI verification uses the local catalog without executing a provider.
- Repeating the check per instance would count duplicate evidence. Per-release evidence covers only the conditions in the harness. A recipient must still check deployment-specific settings, write behavior and recovery.

No new signature, manifest, installation, workflow or lock format is needed. A large design remains exportable if the optional checklist exceeds its limits. See the [specification](../spec.md#behavior-checklist) and [two controlled trials](../acceptance.md#runtime-1210).
