# OrgKit Adapter Checks 1.3.0

[Deutsch](ANLEITUNG.md) · [Statements and suites](#v1) · [Receipt checks](#v2) · [Release](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0)

**Change the channel behind a signed team.** [Move the complete supported history from Node.js to Python](HISTORY.md), keep delivery references, export both sets of signed blueprints and compare them without installing providers. To preview, run `node history-demo.mjs --export editions`. The [operator's reviewer list](HANDOFF.md#current-authority-of-a-reviewer) can now block old receipts when a key is withdrawn. The original [1.2.0 handoff](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.2.0) remains available.

Check a ticket adapter or a team channel in Node.js or Python. Test retries with synthetic inputs, review each result and have a separate reviewer sign the report. The suites work offline without a Hub or service credentials. The optional [organisation exercise](#try-a-team-channel-in-an-organisation) uses a temporary local Hub and real Git commits.

**Share your own channel.** [From a reviewed Git commit to a signed team](HANDOFF.md) walks through export, separate publication of the component and executable, team composition, receipt and audit. The original [1.1.0 release](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.1.0) remains available. The checker, suite files and bundled runtime are unchanged. The new handoff requires an explicit Git commit and fresh, signed evidence. Choose a short extraction path on Windows.

## Prepare the kit

Download [orgkit-adapter-checks-1.3.0.zip](https://github.com/JanWein/OrgKit/releases/download/adapter-checks-v1.3.0/orgkit-adapter-checks-1.3.0.zip). To check which workflow built the archive before extraction, use the GitHub CLI with network access.

```sh
gh attestation verify orgkit-adapter-checks-1.3.0.zip --repo JanWein/OrgKit --source-ref refs/tags/adapter-checks-v1.3.0 --signer-workflow JanWein/OrgKit/.github/workflows/adapter-checks.yml
```

Extract into a fresh private directory and work in `orgkit-adapter-checks-1.3.0`. Leave `ORGKIT_RUNTIME` unset to use the bundled `orgkit-runtime-1.36.0`. For older proofs keep [Adapter Checks 1.0.0 with runtime 1.13.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0). Each pairing has its own checker and approval digests.

On Windows and other systems, put Node.js 24, Python 3.12 with SQLite as `python` and Git on your PATH for the full walkthrough. Check that `git --no-lazy-fetch version` succeeds before using commit checks. No npm build is needed.

Choose **unused paths** for setup, state and each output. Their parent directories must exist. Keep `--state` and `--out` outside the adapter project.

## Preview and review

```sh
node demo.mjs NEW
node orgkit-runtime-1.36.0/bin/orgkit.js review-adapter NEW/node --policy NEW/catalog/policy.json
node checks.mjs plan NEW/node queue.json --policy NEW/catalog/policy.json --out node-plan.json
```

The demo imports the bundled signed catalog into `NEW/catalog` and generates four projects. It prints each native plan's `approval`. If you parse the JSON as `result`, the Python channel's value is `result["python-channel"].approval`. These commands execute no adapter code.

| Project              | Component         | Suite                        |
| -------------------- | ----------------- | ---------------------------- |
| `NEW/node`           | `acme/tickets`    | [queue.json](queue.json)     |
| `NEW/python`         | `partner/tickets` | [queue.json](queue.json)     |
| `NEW/node-channel`   | `acme/channel`    | [channel.json](channel.json) |
| `NEW/python-channel` | `partner/channel` | [channel.json](channel.json) |

Review `NEW/node` first.

1. Inspect `component.json`, `contracts.json` and all five files in `adapter/`. Check the versions, digests and signers of `forge/revision@1.0.0` and `forge/queue@1.0.0` against your trusted catalog.
2. Read [queue.json](queue.json) for the actual inputs and expected values. Two cases cover 32 steps, including five expected rejections. An unknown revision, wrong project, missing delivery ID or changed input on retry must fail. Retrying a delivery returns the same ticket. A new delivery can open another ticket for that commit. Results are newest first. The next apply emits pending events oldest first. Replaying a previous apply returns its original response.
3. Check `statement.subject` in `node-plan.json` for the component and adapter inventory. Check `statement.predicate` for the suite, execution environment, checker, runtime and the planned steps and outcomes. Compare the actual values with the suite file.

**Choose the execution environment before approving.** Native code runs with your account's filesystem and network access. Use only reviewed code and synthetic data on an isolated test machine without secrets. The runner passes no service credentials or endpoints from the policy. State can retain ticket data after teardown.

For Docker, add the same `--container NAME@sha256:DIGEST` to `plan`, `run`, `endorse` and `verify`. Use a trusted local Docker host and preload a reviewed image containing `node` or `python3`. Supply its 64 lowercase hex digest. Each step runs without network or image pulls, with read-only code under `/bundle` and writable case data under `/state`. Review a new plan for this environment.

## Approve and run

Replace `APPROVAL` with the exact `approval` from the plan you reviewed.

```sh
node checks.mjs run NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --state NEW-STATE --out report.json
```

Of the four `checks.mjs` commands, only `run` starts the adapter. Each step has a fresh process, a 15-second timeout and a 1 MiB limit each for request and response. Steps within a case share a working directory. A failure stops the run and may leave state behind. Inspect the named case and step. After success the checker reviews the project again before writing the unsigned report.

For Python, repeat the review, plan and run with `NEW/python`, its own approval and fresh paths such as `python-plan.json`, `PYTHON-STATE` and `python-report.json`. Review a new plan whenever code, contracts, suite or environment changes.

## Sign on a separate machine

Use an independently trusted kit, the same project and suite, and your own trusted catalog policy. Regenerate the plan and compare `approval`. Establish who performed the run and how the report reached you. Anyone can construct a matching report from a plan. **Keep the private key inaccessible to adapters.** Never use `run` on the signing machine.

Generate a reviewer key once if needed, then endorse the successful report.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --report report.json --key reviewer.key --out proof.json
```

Share `proof.json` and `reviewer.pub`. Tell the consumer the key's `fingerprint` over a separate trusted channel.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint reviewer.pub
```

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

## Check a channel at a specific Git commit

Use [channel.json](channel.json) for a channel that requires `forge/queue@1.0.0` and provides `forge/channel@1.0.0`. Compare both signers and digests before approving. The two cases have 32 steps, including five expected rejections. [Node.js](channel.mjs) generates a UUID for each new message. [Python](channel.py) derives its reference from the delivery ID. Both must return the original reference on retry, reject changed input and show the newest message first in `channel.recent`. See [receipt checks](#v2) for the matching rules.

Replace `PROJECT` below with the root of your own locally administered checkout, for example `NEW/python-channel` or `NEW/node-channel`. Use a repository with its own `.git` directory. Do not use a contributor's untrusted Git configuration. To make a first commit in the freshly generated example only, review the files and use your configured Git identity.

```sh
git -C NEW/python-channel init
git -C NEW/python-channel add -- .
git -C NEW/python-channel commit -m "Review local channel"
git -C NEW/python-channel rev-parse HEAD
```

Replace `FULL_OID` with the full commit ID, 40 or 64 lowercase hex characters. The checker reads `component.json`, `contracts.json` and the five files in `adapter/` directly from Git objects. It ignores uncommitted changes. Inspect the chosen commit and keep the checkout identical for the separate `review-adapter` command. Ensure your Git settings preserve line endings across machines. To check a draft without Git, omit `--commit FULL_OID` throughout.

**Test operator.** Inspect the project and create a fresh plan. Before running the last command, replace `CHANNEL_APPROVAL` with `approval` from the reviewed `channel-plan.json`. A different commit, switching between native and container execution or changing the pinned image changes the digest. A native plan does not bind OS or interpreter versions.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js review-adapter PROJECT --policy NEW/catalog/policy.json
node checks.mjs plan PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --out channel-plan.json
node checks.mjs run PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --approve CHANNEL_APPROVAL --state CHANNEL-STATE --out channel-report.json
```

These commands use native execution. For Docker, add `--container NAME@sha256:DIGEST` to **all four** `checks.mjs` commands, starting with a new plan. Review the image and isolation limits [before running](#preview-and-review).

**Reviewer.** Regenerate the plan on the [signing machine](#sign-on-a-separate-machine). Compare the commit, approval and report with the actual run. Use the reviewer's private key only here.

```sh
node checks.mjs endorse PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --approve CHANNEL_APPROVAL --report channel-report.json --key reviewer.key --out channel-proof.json
```

**Consumer.** Verify against your trusted checkout, catalog and reviewer key. Expect `verified: true`.

```sh
node checks.mjs verify PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --evidence channel-proof.json --public-key reviewer.pub
```

The same optional `--commit` works with the ticket suite. The signature binds the commit and the digests of the seven files. When you also verify a published release with `--adapter`, its signed `metadata.bundle.revision` must match the full commit ID. Confirm authorship and repository ownership separately.

## Check a third-party project

Generate a starter from the demo catalog or use an equivalent project from a contributor.

**Team channel.** Create a Python project and implement `NEW/team-channel/adapter/handlers.py`. For a local trial, copy [channel.py](channel.py) into that file and change the package check in `_component` from `partner/channel` to `team/channel`. Follow the [channel checks](#check-a-channel-at-a-specific-git-commit) with `PROJECT` set to `NEW/team-channel`.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter team/channel NEW/team-channel --policy NEW/catalog/policy.json --from forge/channel-log@1.0.0 --language python
```

**Ticket adapter.** Start with the ticket contract and a fresh directory.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter team/tickets NEW/local --policy NEW/catalog/policy.json --from forge/tickets@1.0.0 --language node
```

Replace `NEW/local/adapter/handlers.mjs` with the reviewed [tickets.mjs](tickets.mjs). Change the package check in `component(request)` from `acme/tickets` to `team/tickets`. For `--language python`, adapt `NEW/python/adapter/handlers.py` instead. Preserve the generated entry point, SDK, license and routes. Keep tests outside `adapter/`. Repeat the review and run for `NEW/local` with fresh paths. To test failure detection in a disposable copy, reverse the SQL ordering for `queue.recent`. After a new plan and approval, `tickets-newest-first` should fail.

## Run a Git project with the reviewed release

[desk.json](desk.json) defines a reusable review desk. It accepts a revision on `head` and exposes `queue` and `channel`. The [project blueprint](project.json) binds a Git repository to the desk. A change requests a ticket. Creating the ticket requests a team message. The two actions have separate approvals. The channel in this example is a local log.

To try the full path, install Git, Node.js 24 and Python 3.12. Allow loopback connections for the temporary Hub. Use a disposable account without secrets. The following **integration test executes the supplied native examples** and automates both reviewer roles with disposable keys.

```sh
node --test checks.test.mjs
```

The [test](checks.test.mjs) checks both ticket adapters, signs their test reports, publishes the Node component, driver and desk to a temporary registry and checks the signed bytes. It rejects a version with another entry point and a withdrawn release. The [consumer](workflow.mjs) installs the checked release, commits a local change and verifies the two decisions and delivery results. The temporary workspace is removed afterwards. The test uses its own generated examples and leaves your projects untouched.

To adapt the design, change the tracker in `desk.json` to your compatible component, use your own namespace, and update the desk reference in `project.json`. Check the interfaces and review the published component, driver and blueprint under your own policy. Configure the Git checkout and grants locally. Never ship service keys or private repository paths in a shared blueprint.

## Try a team channel in an organisation

The [channel exercise](channel-demo.mjs) accepts only the bundled Python example. Preview its plan first. Expect `executed: false`. No adapter code runs in the preview.

```sh
node channel-demo.mjs
```

Review the code and plan. Use an isolated test account without secrets, with Git, Python, Node.js and loopback access. The next command **executes native code** with disposable signing keys and automated approvals. It has no container mode. Substitute the preview's own `approval` for `DEMO_APPROVAL`.

```sh
node channel-demo.mjs --approve DEMO_APPROVAL
```

Without a separate endorsement expect `endorsed: false`. The team, project, department and organisation receive 6, 8, 9 and 10 signed definitions in turn. At organisation level two local Git commits trigger two tickets and two messages, with four automated test approvals and two restarts. Look for `changedHandlerDenied: true` and `remaining: 0` to confirm that the Hub blocked a modified script and removed the project. This CLI accepts no third-party channel.

**Optional reviewer proof.** Repeat the [channel checks](#check-a-channel-at-a-specific-git-commit) for the unchanged `NEW/python-channel` example, natively, omitting `--commit FULL_OID` throughout. Use fresh paths including `python-channel-proof.json` for the proof. Confirm the reviewer's key fingerprint independently. Substitute it for `EXPECTED_SHA256`. Supply all three options on both calls.

The Hub exercise checks the proof before execution and compares the published adapter afterwards. Expect `endorsed: true`. For `DEMO_APPROVAL`, use the new preview's top-level `approval`. The nested `adapterPlan.approval` belongs to `checks.mjs`.

```sh
node channel-demo.mjs --evidence python-channel-proof.json --public-key reviewer.pub --fingerprint EXPECTED_SHA256
node channel-demo.mjs --evidence python-channel-proof.json --public-key reviewer.pub --fingerprint EXPECTED_SHA256 --approve DEMO_APPROVAL
```

## v1

### Suite

Use [queue.json](queue.json) as a template. In v1 all expected values are literal, including objects with a `$receipt` key. A suite must be UTF-8 JSON up to 1 MiB with unique keys, well-formed Unicode, finite numbers, safe integers and nesting depth at most 40. Keys `__proto__`, `prototype` and `constructor` are forbidden. All field lists are exact.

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
- `predicate` contains `source` from review, raw file digests `contracts` and `suite`, `checker`, `runtime` (`1.36.0` in this kit), `language`, `entry`, `environment` (`native` or the pinned image) and `cases`. Inventory and checker digests cover sorted arrays of `[filename, raw file digest]` pairs. In 1.1.0 the checker covers `checks.mjs`, `git.mjs`, `invoke.mjs`, `json.mjs`, `proof.mjs` and `suite.mjs`. Version 1.0.0 used runtime 1.13.0 and omitted `git.mjs`.
- With `--commit`, insert `revision` immediately after `source` in `predicate`. It contains `{commit, componentFile}` with the full commit ID and SHA-256 of the raw `component.json` bytes. The `contracts` and `adapter` digests cover the remaining six files. Without `--commit`, omit `revision`.
- Cases retain `{id, steps}` in order. Steps retain `{id, op, outcome}` with `accept` or `reject`. Invoke adds `port`, `action` and `effect`.

The report adds only `predicate.completed` in UTC ISO 8601 with milliseconds and a trailing `Z`. Endorsement and verification accept up to 30 days past or 60 seconds future. This time is self-reported.

The proof uses [flattened JWS JSON serialization](https://www.rfc-editor.org/rfc/rfc7515.html#section-7.2.2) with exactly `protected`, `payload` and `signature` in canonical unpadded base64url. The protected header is `{"alg":"Ed25519","typ":"application/vnd.in-toto+json"}` using [Ed25519](https://www.rfc-editor.org/rfc/rfc9864.html#section-2.2). Sign the ASCII bytes of `protected.payload` with the compact UTF-8 report as payload. Verification requires one trusted Ed25519 public key in SPKI PEM form. The `verifier` fingerprint hashes its DER encoding.

## v2

[The channel suite](channel.json) sets `apiVersion` to `orgkit/adapter-checks-v2`. It keeps the [v1 structure](#v1) and statement type. Only a successful `invoke` may use a receipt marker in `expect.output`.

- For a write with a delivery ID and step ID `first`, set the **whole** expected output to `{"$receipt":"first"}`. Bind the first successful result as an opaque, nonblank string of at most 400 Unicode code points. The action schema must accept the step ID as a sample string and the actual response.
- A successful retry uses the unchanged request and original marker, even though its step has a different ID. Distinct deliveries need distinct receipt values.
- A read on the same port can reuse an earlier binding inside a result, for example `"reference":{"$receipt":"first"}`. Other fields and array order must match exactly. A read cannot create a binding.
- Step IDs and bindings are local to each case. Never reuse a receipt from a different case. The marker limit does not apply to literal v1 values.
