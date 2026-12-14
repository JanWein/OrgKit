# 0024 · Reuse signed blueprints for component tests

Accepted for runtime 1.22.0.

## Problem

The [checklist](../plan-checks.md) identifies outputs. Operators still need an executable test arrangement for each output. A complete deployment can contain workflows that create tickets and messages. A file supplied by the publisher could also choose the recipient's local paths or suggest a reviewer. Recipients need to control both decisions.

## Decision

Reuse signed v1 Blueprint releases. Require a workflow-free graph with no moves or transfers. Match each public export against the component version, physical port, capability contract and provider selected by the recipient. Resolve both graphs in the same verified catalog. A publishable contract already carries test vectors and fixture names. A suitable test blueprint can come from any approved namespace.

Generate a local parent with the chosen blueprint nested under `imported`. Resolving a publisher's manifest as the local root would omit the publisher's own release from dependency subjects. The parent pins the child and its dependencies. The release evidence verifier can now reject a reviewer who signed only the child. Existing signed packages and existing hand-authored harnesses keep their wire formats.

Keep discovery structural. A matching port may still lack suitable case inputs, fixtures, grants or available services. The recipient reviews local provider mappings before saving a template and chooses a test host, proof files and reviewer separately. The installer remains responsible for complete verification.

## Alternatives and limits

The [W3C EARL Schema](https://www.w3.org/TR/earl10-schema/) distinguishes the test subject, criterion, result and assertor. Here discovery identifies potential subjects and criteria. There is no result or reviewer at that stage. Converting every test description to RDF would add a second representation without resolving OrgKit's exported ports.

The [in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) binds a predicate to its subjects by digest. Keep the existing Releases v1 predicate and exact selected package subjects for actual runs. An artifact digest alone cannot identify which output was exercised. The verifier still follows the tested export.

A new package type, central directory or publisher-defined local script would duplicate existing infrastructure or expand execution authority. Reuse the approved catalog. Bound lookup by records inspected and compact response bytes. Treat search results as hints. Recompute the exact selection before saving.

See [wire rules](../spec.md#signed-test-blueprints) and [controlled trials](../acceptance.md#runtime-1220).
