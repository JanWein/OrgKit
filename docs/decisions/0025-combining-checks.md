# 0025 · Keep test assignment separate from evidence verification

Accepted for runtime 1.23.0.

## Problem

The Git reader, tracker and team log can come with test blueprints from three different publishers. The test for a channel uses the tracker but observes only the channel. The three experiments may refer to different files using the same relative names. A human edit that merges these lists could silently point at another reviewer, report or fixture. Two valid individual checks may also introduce a conflict of roles when combined.

## Decision

Let operators explicitly order signed test blueprints. Resolve each one against the same approved catalog. Use the first match for an exact release and port, show alternatives and name every uncovered output. This rule produces the same assignment in Studio and the CLI, including repeated instances and aliases. The person making the decision can change the order. Recompute the review from local sources before writing.

The resulting files are separate, ordinary v1 test blueprints, provider maps and unfinished checklists. Package the inputs for each test environment separately. Our first local split trial used a previously installed project to run a new test. It failed because that project correctly omitted the new test-only publisher. Each test now has its own installation, settings and review.

Once a report has an endorsement, it carries an explicit trust choice. During verification reject conflicting claims for the same output even when preparation could have chosen one of them. Verify the entire set with the installation verifier and require every reviewer to be independent of all selected publishers, including another report's test-only dependencies. Order must not affect those checks.

## Alternatives

- A minimum set cover could favor a single test requiring a broad installation over smaller tests with fewer permissions. We have no operator-approved cost or permission ranking. Explicit priorities expose the decision and avoid an unbounded search.
- [Coverage.py](https://coverage.readthedocs.io/en/latest/commands/cmd_combine.html) supports mapping different locations to common source files. Here two matching filenames can identify different keys. Resolve each path against its own source document. Keep the resulting absolute paths local. No basename matching, ambient directory scans or moving source files.
- The [in-toto Statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) identifies subjects by digest. Keep each signed statement and reviewer decision intact. The [W3C EARL Schema](https://www.w3.org/TR/earl10-schema/) distinguishes an assertion and its author. A new blanket endorsement by the person merging files would obscure those identities.

## Limits

Preparation checks structure. It cannot supply operator data, verify all concrete case inputs or demonstrate delivery. The combined document references living files. The recipient must protect them and repeat verification at installation. The same key appearing under different names is detected. Organizational control over multiple distinct keys needs external evidence.

See [wire rules](../spec.md#combining-behavior-checks), [operator guide](../combine-checks.md) and [controlled trials](../acceptance.md#runtime-1230).
