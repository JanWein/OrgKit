# Portable behavior checks and independent evidence

A provider may return a well-formed response that means the wrong thing. A community can publish reusable, executable expectations as data inside a signed capability. The contract, harness, deployment policy and reviewer remain independent.

For writes, repeat deliveries and expected refusals in a generated Node.js or Python project, use [Adapter Checks](../examples/adapter-checks/README.md). This separate tool runs an explicitly approved suite in fresh local storage and can compare a signed result with registry bytes. The two test formats have different scopes. An adapter report cannot substitute for capability evidence or authorize deployment.

## Author a suite

See [revision](../examples/exchange/vocab/revision.json), [journal](../examples/exchange/vocab/history.json) and the [schema](../spec/behavior.schema.json). Add `orgkit.behavior` to a **new release** of a capability's `metadata`. Keep expectations small and use synthetic, non-secret test fixtures. An example for the Git revision contract follows.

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

The [five-role trial](exchange.md) creates two different reader harnesses against the same commit, runs both cases from the independent Python publisher, compares the suite digests and runs a separate read test against the journal. Run `npm run exchange` to reproduce it. The [automated negative tests](../tests/behavior.test.js) deliberately supply structurally valid but wrong expected outputs, reads and events.

## Evaluate a contribution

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
