# OrgKit Adapter Checks 1.0.0

[Deutsch](ANLEITUNG.md) · [Format v1](#v1) · [Release](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0)

Run the same ticket workflow against Node.js and Python adapters using synthetic Git revisions and local SQLite stores. Review the exact code and expected results before execution, then have a reviewer sign the report on another machine. The stand-alone kit works offline without a Hub, service credentials or provider grants.

## Prepare the kit

Download [orgkit-adapter-checks-1.0.0.zip](https://github.com/JanWein/OrgKit/releases/download/adapter-checks-v1.0.0/orgkit-adapter-checks-1.0.0.zip). To check which workflow built the archive before extraction, use the GitHub CLI with network access.

```sh
gh attestation verify orgkit-adapter-checks-1.0.0.zip --repo JanWein/OrgKit --source-ref refs/tags/adapter-checks-v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/adapter-checks.yml
```

Extract into a fresh private directory and work in `orgkit-adapter-checks-1.0.0`. Use Node.js 24 and, for the Python adapter, Python 3.12 with SQLite available as `python`. Leave `ORGKIT_RUNTIME` unset to use the included `orgkit-runtime-1.13.0`. No npm build is needed.

Choose **unused paths** for setup, state and each output. Their parent directories must exist. Keep `--state` and `--out` outside the adapter project.

## Preview and review

```sh
node demo.mjs NEW
node orgkit-runtime-1.13.0/bin/orgkit.js review-adapter NEW/node --policy NEW/catalog/policy.json
node checks.mjs plan NEW/node queue.json --policy NEW/catalog/policy.json --out node-plan.json
```

The demo previews and imports the bundled signed catalog, generates `NEW/node` for `acme/tickets` and `NEW/python` for `partner/tickets`, and prints each project's native approval digest. These commands execute no adapter code.

1. Inspect `component.json`, `contracts.json` and all five files in `adapter/`. Check the versions, digests and signers of `forge/revision@1.0.0` and `forge/queue@1.0.0` against your trusted catalog.
2. Read [queue.json](queue.json) for the actual inputs and expected values. Two cases cover 32 steps, including five expected rejections. An unknown revision, wrong project, missing delivery ID or changed input on retry must fail. Retrying a delivery returns the same ticket. A new delivery can open another ticket for that commit. Results are newest first. The next apply emits pending events oldest first. Replaying a previous apply returns its original response.
3. Check `statement.subject` in `node-plan.json` for the component and adapter inventory. Check `statement.predicate` for the suite, execution environment, checker, runtime and every action and expected outcome.

**Choose the execution environment before approving.** Native code runs with your account's filesystem and network access. Use only reviewed code and synthetic data on an isolated test machine without secrets. The runner passes no service credentials or endpoints from the policy. State can retain ticket data after teardown.

For Docker, add the same `--container NAME@sha256:DIGEST` to `plan`, `run`, `endorse` and `verify`. Use a trusted local Docker host and preload a reviewed image containing `node` or `python3`. Supply its 64 lowercase hex digest. Each step runs without network or image pulls, with read-only code under `/bundle` and writable case data under `/state`. Review a new plan for this environment.

## Approve and run

Replace `APPROVAL` with the exact `approval` from the plan you reviewed.

```sh
node checks.mjs run NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --state NEW-STATE --out report.json
```

Only `run` starts the adapter. Each step has a fresh process, a 15-second timeout and a 1 MiB limit each for request and response. Steps within a case share a working directory. A failure stops the run and may leave state behind. Inspect the named case and step. After success the checker reviews the project again before writing the unsigned report.

For Python, repeat the review, plan and run with `NEW/python`, its own approval and fresh paths such as `python-plan.json`, `PYTHON-STATE` and `python-report.json`. Review a new plan whenever code, contracts, suite or environment changes.

## Sign on a separate machine

Use an independently trusted kit, the same project and suite, and your own trusted catalog policy. Regenerate the plan and compare `approval`. Establish who performed the run and how the report reached you. Anyone can construct a matching report from a plan. **Keep the private key inaccessible to adapters.** Never use `run` on the signing machine.

Generate a reviewer key once if needed, then endorse the successful report.

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --report report.json --key reviewer.key --out proof.json
```

Share `proof.json`. Authenticate the reviewer's `reviewer.pub` over a separate trusted channel.

## Verify as a consumer

```sh
node checks.mjs verify NEW/node queue.json --policy NEW/catalog/policy.json --evidence proof.json --public-key reviewer.pub
```

Node rebuilds the plan from your local project, suite and trusted catalog. Expect `verified: true` and compare `approval` and `verifier` with the reviewed plan and trusted key fingerprint.

**For a published adapter**, append `--adapter PUBLISHER/NAME@VERSION` to `verify` and use your catalog policy containing both signed releases. This also checks the component digest, adapter runner, entry point, file inventory and every file's bytes, plus the source and capability digests and signers. Inspect both signers and release digests in `publication`. The reviewer signs the inventory. You select the exact adapter release to compare at verification time. Skip this option for unpublished demo drafts.

To check a proof independently with Python 3.12, use a plan you generated and reviewed yourself. Install the dependency from a trusted source in a separate Python environment.

```sh
python -m pip install -r requirements.txt
python -B verify.py node-plan.json proof.json reviewer.pub
```

Python checks the supplied plan only. Use Node to reconstruct it or compare published packages. The signature records a reviewer's assertion. It grants no deployment rights and cannot establish code safety, actual execution or behavior against a live service.

## Check a third-party project

Generate a starter from the demo catalog or use an equivalent project from a contributor.

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js starter adapter team/tickets NEW/local --policy NEW/catalog/policy.json --from forge/tickets@1.0.0 --language node
```

Replace `NEW/local/adapter/handlers.mjs` with the reviewed [tickets.mjs](tickets.mjs). Change the package check in `component(request)` from `acme/tickets` to `team/tickets`. For `--language python`, adapt `NEW/python/adapter/handlers.py` instead. Preserve the generated entry point, SDK, license and routes. Keep tests outside `adapter/`. Repeat the review and run for `NEW/local` with fresh paths. To test failure detection in a disposable copy, reverse the SQL ordering for `queue.recent`. After a new plan and approval, `tickets-newest-first` should fail.

## Run a Git project with the reviewed release

[desk.json](desk.json) defines a reusable review desk. It accepts a revision on `head` and exposes `queue` and `channel`. The [project blueprint](project.json) binds a Git repository to the desk. A change requests a ticket. Creating the ticket requests a team message. The two actions have separate approvals. The channel in this example is a local log.

To try the full path, install Git, Node.js 24 and Python 3.12. Allow loopback connections for the temporary Hub. Use a disposable account without secrets. The following **integration test executes the supplied native examples** and automates both reviewer roles with disposable keys.

```sh
node --test checks.test.mjs
```

The [test](checks.test.mjs) generates both adapters, signs their test reports, publishes the Node component, driver and desk to a temporary registry and checks the signed bytes. It rejects a version with another entry point and a withdrawn release. The [consumer](workflow.mjs) installs the checked release, commits a local change and verifies the two decisions and delivery results. The temporary workspace is removed afterwards. The test uses its own generated examples and leaves your projects untouched.

To adapt the design, change the tracker in `desk.json` to your compatible component, use your own namespace, and update the desk reference in `project.json`. Check the interfaces and review the published component, driver and blueprint under your own policy. Configure the Git checkout and grants locally. Never ship service keys or private repository paths in a shared blueprint.

## v1

### Suite

Use [queue.json](queue.json) as a template. A suite must be UTF-8 JSON up to 1 MiB with unique keys, well-formed Unicode, finite numbers, safe integers and nesting depth at most 40. Keys `__proto__`, `prototype` and `constructor` are forbidden. All field lists are exact.

- Set `apiVersion` to `orgkit/adapter-checks-v1`. Copy every port in `requires` and `provides` from `review-adapter`, retaining only `{ref, sha256, signer}` per port.
- Supply `cases` as 1–16 ordered `{id, steps}` objects with at most 64 total steps. Each step is `{id, request, expect}` or `{id, request, reject: true}`. IDs match `^[a-z][a-z0-9-]{0,47}$` and are unique among cases or within the current case's steps.
- Begin each case with a successful `apply`. End with exactly two successful `destroy` steps and no earlier destroy. All values must satisfy the reviewed schemas.

| Request `op` | Other request fields                              | Successful `expect` |
| ------------ | ------------------------------------------------- | ------------------- |
| `apply`      | `operationId`, `inputs`, `dependencies`           | `{outputs, events}` |
| `invoke`     | `port`, `action`, `input`, conditional `delivery` | `{output}`          |
| `status`     | None                                              | `{healthy: true}`   |
| `destroy`    | None                                              | `{}`                |

Use a lowercase hex UUID in `8-4-4-4-12` form per apply. Reuse an ID only for the same request anywhere in the suite. Supply `{}` for undeclared inputs, all required ports in `dependencies` and all provided ports in `outputs`. Include 0–100 declared events as `{port, event, data}`.

Invoke only declared reads and writes. Omit `delivery` for reads. Writes require 64 lowercase hex digits unless testing rejection of a missing delivery. Only invoke may use `reject: true`, with valid input. It requires exactly `{ok: false, error}` with a nonblank string. A timeout, crash or malformed response fails the case.

The checker adds `apiVersion` of `orgkit/provider-v1`, `id` of `subject` and the component's `package` and `version`. Apply gets `previousVersion` of `null` initially, then the current version for new operation IDs. Replays retain the original value within a case. Successful responses require `ok: true`. Remove `ok` and any string `summary` on apply or status, treat absent apply events as `[]` and compare all remaining values exactly, preserving array order. Pending responses are unsupported.

### Plan, report and proof

Digests use lowercase SHA-256 hex. For JSON digests use UTF-8 bytes of compact ECMAScript `JSON.stringify` in the field order produced by [proof.mjs](proof.mjs). The plan is `{approval, statement}` with `approval` equal to the statement digest.

The [in-toto Statement v1](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) uses `_type` of `https://in-toto.io/Statement/v1` and `predicateType` of `https://github.com/JanWein/OrgKit/blob/main/examples/adapter-checks/README.md#v1`.

- `subject` contains two ordered `{name, digest: {sha256}}` entries for the exact component reference and its reviewed component digest, then `adapter` and its inventory digest.
- `predicate` contains `source` from review, raw file digests `contracts` and `suite`, `checker`, `runtime` (`1.13.0`), `language`, `entry`, `environment` (`native` or the pinned image) and `cases`. Inventory and checker digests cover sorted arrays of `[filename, raw file digest]` pairs. The checker covers `checks.mjs`, `invoke.mjs`, `json.mjs`, `proof.mjs` and `suite.mjs`.
- Cases retain `{id, steps}` in order. Steps retain `{id, op, outcome}` with `accept` or `reject`. Invoke adds `port`, `action` and `effect`.

The report adds only `predicate.completed` in UTC ISO 8601 with milliseconds and a trailing `Z`. Endorsement and verification accept up to 30 days past or 60 seconds future. This time is self-reported.

The proof uses [flattened JWS JSON serialization](https://www.rfc-editor.org/rfc/rfc7515.html#section-7.2.2) with exactly `protected`, `payload` and `signature` in canonical unpadded base64url. The protected header is `{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}` using [Ed25519](https://www.rfc-editor.org/rfc/rfc9864.html#section-2.2). Sign the ASCII bytes of `protected.payload` with the compact UTF-8 report as payload. Verification requires one trusted Ed25519 public key in SPKI PEM form. The `verifier` fingerprint hashes its DER encoding.
