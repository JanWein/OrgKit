# 0043 · Carry a reviewed channel into a signed team

Accepted for Adapter Checks 1.2.0 with OrgKit 1.36.0.

## Problem

The 1.1.0 checker reviews a Git commit. The publishing CLI reads a directory. Publishing the working directory after review could select newer bytes. A signed team can also travel without executable code. A recipient needs to know whether the team in the transfer uses the exact component tested with the separately published adapter.

## Options

Putting the executable and reviewer key inside the team would let the sender choose both the program and the authority used to assess it. Requiring a new core proof format would tie adoption to a runtime upgrade. An operator can already reconstruct a test plan, verify a signed publication, inspect a transfer and stage an adapter with the 1.36.0 runtime. The missing step is to check that those operations refer to the same inputs.

## Decision

Use an optional [handoff tool](../../examples/adapter-checks/HANDOFF.md). Keep the existing [in-toto Statement subjects](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) for the normalized component and adapter inventory. Check the reports against expectations selected at the recipient, following the [SLSA verification guidance](https://slsa.dev/spec/v1.2/verifying-artifacts). This is a behavioral report with a separate operator approval. It assigns no SLSA level.

1. Reconstruct the approved starter snapshot from the exact Git commit and the operator's suite. Check the JWS, age and expected reviewer fingerprint. Reject use of the same key as a participating publisher in the material under review.
2. On explicit approval, export a normalized component and the five reviewed adapter files from memory. Record the supplied repository URL and license along with the full commit. Authors publish from this new directory using their own keys.
3. Check both signed releases against the reconstructed report. Prepare a team with an exact channel and the reference ticket component. The component and adapter may have different publishers. The transfer contains definitions only.
4. Rebuild the design from the operator catalog. Independently validate the signed transfer against the transfer policy. Compare the prepared team digest and verify the identities of all five required definitions. The team may also be nested in a larger signed blueprint. The separate approval covers the transfer, selected releases, verifier, proof, policies, target and execution profile.
5. On explicit approval, use the first phase of the existing install command and recheck the staged files. This command creates no provider policy. Use the read-only audit with a separately retained receive digest to check continuity. A new parent requires a fresh decision. An operator may separately decide whether to create a provider policy and later grant actions.

## Consequences

The [integration test](../../examples/adapter-checks/handoff.test.mjs) uses a new component and separate signing identities. The [CI fixture](../../examples/adapter-checks/fixture.mjs) allows different hosts to reconstruct one synthetic commit from the same package. It commits only the tested inputs. Neither exercise establishes independent administration.

The tool assumes operator-managed directories, trusted tooling and local trust decisions. Do not allow concurrent changes during review or staging. The URL and license are publisher statements. A report cannot identify the original Git author, prove ownership of a repository, certify the safety of a native program or establish coverage of every enclosing workflow. The reviewer fingerprint must come from an independent channel and be checked against current local trust. There is no automatic reviewer revocation feed.

The receiving policy and adapter catalog serve different purposes. The former authenticates the signed definitions. The latter must include the adapter and the starter source, and omit the team release during reconstruction. A receipt is a local comparison digest. It carries no signature or execution permission. Keep it outside the transfer and staging tree. If review fails after files have been created, discard that incomplete output. No automatic deployment or fallback follows.
