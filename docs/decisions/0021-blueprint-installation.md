# 0021 · Review a blueprint installation as a unit

Accepted for runtime 1.19.0.

## Observation

The intake graph resolves several instances and releases to the same provider. A proof can already describe those releases. The original `install` command stages one component and refuses a second binding. In a local ticket and channel trial both programs staged successfully in turn. The second approval returned `Provider already bound` and replacement would have dropped the first component's grant. An operator could make the signed proof pass by hand editing the policy. That required recreating a list of release digests and input flows outside the review.

## Considered

- Appending one component to an existing grant would silently share its destinations, credentials and actions with the new component. Requiring a clean starting policy permits a single, visible decision over the full set.
- Requiring only inclusion in a signed test statement would treat every input dependency as a successful test target. [In-toto subjects](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) identify artifacts by digest. OrgKit also needs the specific behavior predicate and the exact component port observed through the test's exported port.
- The [SLSA verification guidance](https://slsa.dev/spec/v1.2/verifying-artifacts) compares a signed claim with independently configured expectations. Apply that principle to the behavior report. The recipient chooses the reviewer fingerprint, statement digest and trusted sources. This process makes no SLSA build level claim.
- [Sigstore policy-controller](https://docs.sigstore.dev/policy-controller/overview/) can enforce signature and attestation policies for container images at Kubernetes admission. A portable installation also has to work with offline signed files, on Windows and without a cluster. Retain the existing Ed25519 evidence, verified catalog and execution policy. Operators can still apply separate admission controls for their deployment platforms.

## Decision

Use an optional [installation check file](../../spec/install-checks.schema.json) and a two-step [operator command](../install-blueprint.md). Resolve the blueprint and all test harnesses against one verified catalog per invocation. Compare each test output with the selected release, port, contract and adapter. Refuse missing evidence before writing code. A distinct explicit mode supports an operator setting up the first controlled test host.

Group by provider, stage the exact inventory in a private directory and issue a new policy only after the operator reviews the complete set. Keep the existing provider-level authorization model. The same adapter may have separate grants under different provider names. Multiple components in one grant share its permission boundary. Select separate provider names when they need independent privileges.

## Consequences

The output policy enables the selected providers for the pinned component releases. Connecting a repository, granting action rights, admitting a workflow route and approving a deployment remain separate steps. Active publisher keys, every staged file and the effective policy are checked again. A new review is required for another destination, provider set, evidence choice or deployment draft. Operators own the staging directory and must protect it from concurrent writes.

Tests cover distinct versions at one provider, repeated instances, a shared provider for Git project work, separate test and deployment blueprints, and a new adapter identity over the same executable bytes. Reviewer signatures are claims about a controlled suite. They cannot establish untested behavior, independence of key holders or safe native execution.
