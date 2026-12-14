# 0030 · Let a separate publisher test an existing capability

Accepted for OrgKit 1.26.0.

## Problem

The Git, issue and team channel contracts in the authoring exercise already have signed releases. None carries behavior examples. A consumer could reproduce the architecture but could not submit behavioral evidence for those exact releases. Adding examples to the original files would change the bytes approved by every existing consumer.

## Alternatives considered

[Pact's terminology](https://docs.pact.io/getting_started/terminology) distinguishes expressing an expectation from verifying a provider against it. We need that separation even for components whose interface is local. A separate service for exchanging expectations would duplicate the existing signed catalog and require a new deployment.

The [in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) makes subject digests explicit. The [SLSA verification guidance](https://slsa.dev/spec/v1.2/verifying-artifacts) also separates verifying a signature from checking expectations about the producer and artifact. A local file of vectors, or a hash of the vectors alone, would lose the link to the publisher and the graph tested. These ideas inform the design. OrgKit does not assert a SLSA level for behavior results.

## Decision

Publish the vectors on a workflow-free test Blueprint. Put that signed release in the existing releases-v1 statement together with its pinned dependencies and adapter releases. The operator chooses one export for a contract through an explicit [suite approval](../spec.md#supplemental-behavior-suites). Require the generated wrapper to match the reviewed release. A re-signed test, rewired wrapper or changed fixture therefore needs fresh review. Keep embedded suites authoritative.

For intake, require every component in the test graph to be present in the original selection. A test publisher cannot add an implementation under an already approved provider name. Keep test-only metadata outside the deployed provider policy. Use the existing independent reviewer rule and an explicit set of approved public keys.

## Consequences

The approach preserves original contract and component releases. One selected test Blueprint may only exercise some implementations of a contract. The checklist retains a separate row for each component output. A second implementation needs its own matching test and review, potentially in a separate catalog. A signature attests a claim and has no power to enforce adapter isolation, to prove the reviewer witnessed execution or to establish independent administration.

Run the [project exercise](../signed-suites.md) to check six cases against three native adapters. The test process is disposable and trusted. Its read actions do not qualify writes. The separate Hub exercise verifies the ticket and channel effects with synthetic approvals. Live service identity, durability after a lost write response and independent maintenance require additional evidence.
