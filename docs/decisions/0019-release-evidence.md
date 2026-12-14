# 0019 · Review signed releases before installing an adapter

Accepted for runtime 1.17.0.

## Context

A maintainer handed the same manifest bytes to two different Ed25519 keys. A behavior v1 proof remained valid for a harness without dependency pins when a consumer changed the trusted publisher and selected the same digest. The v1 execution pin can also stay constant when identical files come from another release. A new consumer had to install provider code and configure permissions just to evaluate a report.

## Options considered

The [in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) identifies artifacts by digest. Adding signer identity to a digest would break comparison with the real package bytes. Changing the original predicate or deployment lock would invalidate existing reports or deployments. A central reviewer service would add a trust dependency for offline and private catalogs.

The [SLSA verification model](https://slsa.dev/spec/v1.1/verifying-artifacts) uses local expectations for trusted identities. Adopt that principle for behavior review. Build provenance and observed behavior remain different claims. This profile confers no SLSA level.

## Decision

Keep v1 and add a distinct [Releases v1 predicate](../behavior.md#releases-v1). Preserve each signed manifest's digest. Record the signer separately and include the exact Adapter release selected for each provider. Require a separately approved reviewer fingerprint. Reject reuse of any subject's signing key for the endorsement. Use one protected header and compact payload encoding for the [JWS](https://www.rfc-editor.org/rfc/rfc7515.html) with the fully specified [Ed25519 algorithm](https://www.rfc-editor.org/rfc/rfc9864.html).

Reuse catalog resolution for a check without provider grants. Recompute case locks only where the local installation is available. Sign the statement in a separate process after comparing its review digest. A separate [Python implementation](../../examples/interop/evidence.py) checks signature and byte agreement with an already reviewed statement.

## Consequences

Rotation to another signing key requires a new report even for unchanged bytes. A trusted catalog may still accept the original signature during an explicitly approved transition. Reviewers retain responsibility for observing the run and assessing test quality. Separate keys alone cannot establish that two people or organizations acted independently. Native code still needs local review and isolation.
