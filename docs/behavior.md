# Portable behavior checks and independent evidence

A provider may return a well-formed response that means the wrong thing. A community can publish expectations inside a signed capability. If an existing capability has no suite, a separate publisher can supply [a signed test blueprint](signed-suites.md) without changing the contract. The operator chooses which tests to accept.

To check a component and its adapter before installing either, use [Releases v1](#releases-v1) with OrgKit 1.17 or newer. [Anleitung auf Deutsch](verhaltensnachweis.md).

For writes, repeat deliveries and expected refusals in a generated Node.js or Python project, use [Adapter Checks](../examples/adapter-checks/README.md). This separate tool runs an explicitly approved suite in fresh local storage and can compare a signed result with registry bytes. The two test formats have different scopes. An adapter report cannot substitute for capability evidence or authorize deployment.

To find all required suites for an existing blueprint, use [the behavior checklist](plan-checks.md). The recipient can verify the reports one at a time before installing any code.

To prepare a signed test blueprint from your local catalog, use [`find-harnesses`](harnesses.md). It matches exported ports against the recipient’s checklist.

For [several reports](combine-checks.md), verify the set before installation. A reviewer may not sign a release included by another selected test, even when that release is absent from the deployment.

## Author a suite

For an embedded suite, add `orgkit.behavior` to a **new release** of a capability's `metadata`. See [revision](../examples/exchange/vocab/revision.json), [journal](../examples/exchange/vocab/history.json) and the [schema](../spec/behavior.schema.json). An embedded suite takes precedence and cannot be replaced by an external one.

For a separate suite, put the same `orgkit/behavior-v1` object under the tested export name in `metadata["orgkit.suites"].ports` on a dependency-pinned test blueprint. The enclosing object uses `apiVersion: "orgkit/suites-v1"`. The [project example](../examples/projects/blueprints/behavior.json) defines two cases each for a Git revision, ticket queue and team channel. Use [Releases v1](#releases-v1) for this form.

Keep expectations small and use synthetic, non-secret test fixtures. An example for the Git revision contract follows.

```json
{
  "apiVersion": "orgkit/behavior-v1",
  "cases": [
    {
      "id": "custom-project",
      "inputs": { "project": "analytics" },
      "expected": { "project": "analytics", "commit": { "$fixture": "commit" } },
      "events": []
    }
  ]
}
```

Each implementation supplies a v1 harness blueprint exposing the required contract through the port under test. Declare the input names used by the suite and pass them to your implementation. A literal `{"$fixture":"commit"}` reads a scalar from an operator-provided fixture file. For a Git reader, obtain that value independently from a known checkout. Do not copy the provider's answer into the expected value.

- Up to 16 unique cases run in separate directories. Each case must have inputs and an exact expected port value. The harness must be free of workflows, state moves and transfers.
- Optional `reads` specify an action, input and expected output. Both the contract and operator must explicitly classify it as read-only. Each such request is repeated to check stability. Writes cannot be authorized by a test vector.
- Optional `events` constrain the ordered first-apply events of the selected port to the indicated names and payloads. An empty array requires no events. Omit the field for no first-apply event assertion. Transport identifiers and timestamps are excluded.
- Structural validation, an identical second application, health, event replay checks and teardown use the existing lifecycle verifier. Wrong values, extra events and changes after reapplication fail the run. Unrelated approved contract examples may also execute as part of normal verification.

The [five-repository trial](exchange.md) creates two different reader harnesses against the same commit, runs both cases from the Python publisher, compares the suite digests and runs a separate read test against the journal. Run `npm run exchange` to reproduce it. The [automated negative tests](../tests/behavior.test.js) deliberately supply structurally valid but wrong expected outputs, reads and events.

## Evaluate a contribution

The commands in this section use an embedded suite. For a test blueprint carrying `orgkit.suites`, follow [Releases v1](#releases-v1) with an adapter release mapping.

Run each implementation with isolated test data, a dedicated policy and a fresh state directory. Review every provider, dependency, destination and action before testing. A test can invoke real software and destroy resources. The test directory protects local deployment selection. It cannot isolate arbitrary native code or undo an external side effect. Keep reviewer private keys away from the test host.

```sh
node bin/orgkit.js exercise harness.json revision --policy operator.json --state trial-1 --input fixture.json > result.json
```

A successful run emits a statement without fixture values, source paths or credentials. A failed run exits unsuccessfully and produces no valid statement. Review the report and the observed run, including retained logs and scope. On a separate verifier machine, use a dedicated Ed25519 key to sign the result you assessed.

```sh
node bin/orgkit.js keygen reviewer
node bin/orgkit.js endorse result.json --key reviewer.key > evidence.json
```

Distribute only the public key and the signed envelope. Communicate the trusted key fingerprint out of band. Consumers should obtain the exact harness, package set, approved execution files and synthetic inputs. Verify with a locally trusted public key.

```sh
node bin/orgkit.js evidence evidence.json harness.json revision --public-key reviewer.pub --policy operator.json --input fixture.json
```

This last check resolves the current catalog and verifies the execution files and permissions. It never launches a provider or grants trust. Changed fixture data, a modified blueprint, updated releases or new execution pins require fresh evidence. Differences in the available publisher set and adapter permissions may also prevent verification. A remote execution pin may be specific to the provider host.

## v1

The [statement schema](../spec/statement.schema.json) follows the [in-toto Statement v1](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) envelope. The OrgKit predicate lists the contract, root export, digests of the suite, fixtures and harness, UTC completion time and ordered cases. Each case commits to its complete resolved v1 lock. Subjects are exact selected manifest references and SHA-256 digests ordered lexically by reference. The predicate uses the v1 lock's compact ECMAScript JSON digest convention. Preserve property order. Use this profile for small interoperable JSON values.

The transport is a flattened [JSON Web Signature](https://www.rfc-editor.org/rfc/rfc7515.html) with the fully specified [Ed25519 algorithm](https://www.rfc-editor.org/rfc/rfc9864.html), a protected `typ` of `application/vnd.in-toto+json`, and no embedded keys or unprotected headers. The payload is UTF-8 compact JSON. The reference verifier accepts completion times up to 30 days old with one minute of forward clock skew. Follow the [security guidance](../SECURITY.md) for key handling and retirement.

Signing is a separate, deliberate endorsement. A signature identifies the key responsible for a claim. It cannot establish independent authorship, guarantee that a reviewer actually ran the tests or prove that a suite covers every important behavior. Do not treat this report as a certification of production safety or complete semantic equivalence. Trusted timestamping and a transparency log are outside this profile.

## Releases v1

Use this profile when an operator wants to check a review against exact signed packages before deciding whether to install an adapter. The commands below use the [Git trial](exchange.md#follow-a-signed-review). Run `node qualification/exchange.mjs` to exercise all roles on one machine. The [German walkthrough](verhaltensnachweis.md) reuses the trial's local files after the servers stop.

| Who checks what | Command | Requires installed code | Runs the workload |
| --- | --- | --- | --- |
| Test operator observes the behavior and produces an unsigned report | `exercise --releases` | Yes | Yes |
| Reviewer compares public claims with a trusted catalog | `review-statement` | No | No |
| Reviewer approves the exact report using a separate private key | `endorse --review` | No | No |
| Recipient checks the endorsement and the catalog | `evidence --catalog-only` | No | No |
| Recipient checks the endorsement, catalog and local case locks | `evidence --releases` | Yes | No |
| Offline recipient checks the endorsement against an approved statement and digest | [Python reader](../examples/interop/README.md#verify-a-reviewers-endorsement) | No | No |

### Prepare the test

For a separately signed suite, select its exact test blueprint with [`intake --suites`](intake.md#select-signed-tests). Keep the same `behaviorSuites` assignment in the test and review catalogs. Use the generated `harness.json` from [`find-harnesses`](harnesses.md) and its approved export throughout. This wrapper pins the signed test blueprint as a dependency so the report covers the test author's release and signer. A different blueprint exporting the same contract cannot substitute for it.

Use a dedicated harness with one or more components and an exact exported capability. For the [Git reader](../examples/exchange/gitops/source.json) export `revision` as `vocab/revision@1.0.0`. Use the same harness and synthetic fixture file at every step. Record the expected `commit` with `git rev-parse HEAD` in the test checkout. Keep private repository details out of the report. Low-entropy inputs may be guessed from hashes.

Obtain each provider name from the selected component. Review the adapter pairing and save the exact mapping in `bindings.json`. Every provider must appear once. No unrelated entries or ranges are allowed.

```json
{ "gitops/source": "gitops/source-code@1.0.0" }
```

The test host needs an operator policy with the signed releases and reviewed installations from `orgkit install`. Check the package and release grants, native code, credentials, entry point and action permissions. This profile supports Node, Python and Wasm adapters with signed inventories. A remote worker or a development grant without the approved installation metadata cannot produce this profile.

```sh
node bin/orgkit.js exercise harness.json revision --policy operator.json --releases bindings.json --state trial-2 --input fixture.json > statement.json
```

When a provider serves multiple components, [install the test blueprint](install-blueprint.md) in one review. An operator can explicitly set up a first isolated test host without previous evidence. The recipient can later require one endorsed observation for every selected component output.

### Review and endorse

Use your own trusted `sources` in `catalog.json` with `"providers": {}`. The catalog must include the adapter and all selected packages. Registry access can require credentials. The review reads signed package contents including bundled code as data. It requires no provider files, workload credentials or execution grants.

```sh
node bin/orgkit.js review-statement statement.json harness.json revision --policy catalog.json --releases bindings.json --input fixture.json
```

Examine the statement, contract, adapter pairing, test observations and host locks. The review checks catalog claims and the concrete vector inputs down to the selected components. It cannot establish that the operator actually observed the reported result. Only after accepting the run, use the returned `review` value as `REVIEW_SHA256` on a separate signing host. The digest covers all claims including the opaque case locks. A digest alone does not demonstrate that a review took place.

```sh
node bin/orgkit.js keygen reviewer
node bin/orgkit.js fingerprint reviewer.pub
node bin/orgkit.js endorse statement.json --key reviewer.key --review REVIEW_SHA256 > proof.json
```

Use a dedicated key distinct from every subject's publisher key. Share the public key and proof. Agree on the trusted fingerprint through a separate authenticated channel. Retire a reviewer by removing their fingerprint from accepted values, including for previously issued reports.

### Verify before and after installation

Replace `REVIEWER_SHA256` with the independently approved fingerprint. Use your own trusted catalog, harness, mapping and fixture values. Inspect `scope`, `verified`, `executionPinsChecked` and the returned statement.

```sh
node bin/orgkit.js evidence proof.json harness.json revision --public-key reviewer.pub --reviewer REVIEWER_SHA256 --releases bindings.json --policy catalog.json --input fixture.json --catalog-only
```

For `scope: catalog`, the case lock hashes are authenticated reviewer claims. The recipient cannot recompute them yet. After a separate installation decision, omit `--catalog-only` and use the operator policy.

```sh
node bin/orgkit.js evidence proof.json harness.json revision --public-key reviewer.pub --reviewer REVIEWER_SHA256 --releases bindings.json --policy operator.json --input fixture.json
```

For `scope: installation`, OrgKit also matches the installed origin, entry point, file inventory, runner, approved component releases and required read permissions. It compares each locally composed v1 lock. These locks do not identify every host setting or the account behind a credential alias. Check live destinations and access separately. Neither command changes policy, runs a provider or approves deployment.

### Wire rules

The [release statement schema](../spec/release-statement.schema.json) uses the predicate type `https://github.com/JanWein/OrgKit/blob/main/docs/behavior.md#releases-v1`. Request this profile explicitly. The original v1 predicate cannot satisfy it.

- Use the v1 suite, fixture, harness and case digests. The harness is a local input identified by its digest. For each distinct selected Capability, Component, nested Blueprint and Adapter include one subject with its exact version and SHA-256 of the publisher's original package bytes. Sort references in ascending ASCII order.
- `predicate.publishers` repeats the same names in the same order. Each `signer` is the lowercase SHA-256 of the verifying Ed25519 public key's SPKI DER. A different signer for the same bytes requires fresh evidence. Apply current catalog pins, expiry and withdrawals on every catalog check.
- `predicate.adapters` lists unique provider names in ascending ASCII order with exact Adapter references and the signed runner. A shared Adapter appears once in the subjects and uses the same runner everywhere. Case IDs are unique in suite order. Use UTC with three fractional digits and a trailing `Z`. The 30-day window and one minute of forward skew apply at review, signing and verification.
- Compute `review` over the compact UTF-8 bytes of the entire statement using ECMAScript `JSON.stringify` in the supplied property order. Preserve this order. The limit is 384 KiB before encoding. Do not include a BOM, duplicate keys, whitespace between tokens or a final newline in the signed bytes.
- Serialize the flattened JWS with exactly `protected`, `payload` and `signature` using canonical unpadded base64url. The protected bytes must be exactly `{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}`. Use a single Ed25519 public key in SPKI PEM as emitted by `keygen`, including the final newline. Both LF and CRLF work.
