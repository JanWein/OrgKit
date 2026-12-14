# 0031 · Compare multiple implementations with signed test Blueprints

Accepted for OrgKit 1.27. [Worked example](../shared-tests.md) · [Previous decision](0030-signed-suites.md)

## Problem

The 1.26 operator policy chooses a supplemental suite per contract. A test Blueprint for one implementation cannot prove what a different release did. The second release might use a different export name, publisher, provider or implementation language. Comparing two green reports would also be misleading if the second test omitted a case or supplied different fixtures.

## Alternatives considered

- The [JSON Schema Test Suite](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/main/README.md) shares cases across implementations. [Bowtie](https://bowtie.report/) compares implementation results. We can reuse this approach with the existing behavior document and signed OrgKit wrappers. A schema validator alone cannot exercise a Git event or verify a ticket read.
- [Pact](https://docs.pact.io/getting_started/how_pact_works) describes consumer expectations verified against providers. Its interaction model is useful for API consumers. Requiring a broker or a new message model for this local workflow would add infrastructure without binding a result to the intended signed component output.
- A single mutable test wrapper could select a provider at execution time. That would lose the review of wiring and release pins. Instead, sign each wrapper independently, keep the same vectors and check the subjects of each [in-toto statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md).

## Decision

With explicit `--by-output`, trace each reviewed export through nested blueprints. Index the source by exact contract and component release plus port. Reuse the contract's suite digest across targets. Reject any conflicting digest or duplicate target. On submission require the same fixture digest within each group. Preserve the existing single assignment and evidence formats. A template, a matching export name or a shared provider cannot authorize an additional target.

## Consequences

The approval is local and can be narrow. Uncovered outputs remain visible. Reviewed documents with different object key order may need to be republished. Installations can retain only the selected subset. Older clients need an upgrade to read the optional grouped policy. Passing the same finite examples gives no guarantee of general substitutability, write semantics, data portability or isolation of native code.
