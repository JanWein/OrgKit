# Build an adapter for a verified contract

Start from an existing interface and implement the behavior in your own repository. The [German ticket walkthrough](../examples/adapter-author/README.md) includes an offline catalog and working Python code. You need a trusted [OrgKit installation](../START.md) and a policy that approves the reference publishers. Generating a draft needs no signing key or provider grant.

## Choose a starting point

| Reference | Result | What you supply |
| --- | --- | --- |
| Exact Component, for example `forge/tickets@1.0.0` | Same configuration schema, requirements and provided ports. A new component and provider share your chosen name. | The implementation behind the existing ports. Use this to preserve the names that workflows depend on. |
| Exact Capability, for example `forge/queue@1.0.0` | One provided port called `value`. Includes declared action and event routes. | A new implementation. You can add a valid component `inputs` schema for configuration. |
| Existing HTTP read API | [OpenAPI mapping](openapi.md) | An approved endpoint, selected operation and mapping to an output. |

**In Studio** open the verified sources list in the library. Inspect the chosen manifest, select **Create adapter**, check the signing details and operation names, enter a fresh publisher/name, choose a language and click **Download ZIP**. Extract into a fresh private directory. Use the resulting `orgkit-adapter` directory for review. In Hub this needs both `plan` and `catalog`. The ZIP is created in the browser. The service never receives a destination path.

**From the CLI** use a fresh directory with an existing parent. For this example [import the offline sample](../examples/adapter-author/README.md#1-das-signierte-beispiel-offline-einlesen) first. Use `--language node` for Node.js, the default.

```sh
node bin/orgkit.js starter adapter partner/tickets ../ticket-python --policy ../ticket-katalog/policy.json --from forge/tickets@1.0.0 --language python
node bin/orgkit.js review-adapter ../ticket-python --policy ../ticket-katalog/policy.json
```

With the same installation, catalog and selections the two entry points produce the same ten files. Generation checks an exact source and rejects names already in the current catalog. Check your own registry for other reservations. Port requirements may contain ranges. The draft records the highest compatible visible release for each requirement independently of a deployment lock. This does not pin a future deployment. Check the actual consumer plan before approving it.

## Work in your own repository

- Review `component.json`. Set the title, documentation and version before publishing. The generator copies no provider grant or source implementation. Configuration defaults can contain sensitive values. Inspect them before sharing.
- Read `contracts.json` for the selected schemas, action examples, effect classifications, events, publisher fingerprints and manifest digests. Review licensing and redistribution rights for these definitions. Keep credentials and operator files outside this directory.
- Edit `adapter/handlers.py` or `adapter/handlers.mjs`. The supplied entry point restricts dispatch to the declared package, actions and events. Unimplemented operations fail and health starts false. The [provider protocol](providers.md) specifies how to handle failures, delivery IDs, delayed completion, snapshots and replay. Each operation runs in a fresh process. Only apply receives configuration and dependency values. Keep the minimum needed state in the resource directory.
- For a transfer, implement `snapshot(request)` for export and readback and handle `request.migration` in `apply`. The ticket counter alone cannot reconstruct ticket history. The [ticket adapters](#optional-ticket-history-in-python-and-javascript) use a separate snapshot schema.
- Keep the SDK and license with your bundle. The only other files in `adapter/` are the entry point, routing table and handler. Git settings protect their exact bytes. Put your own tests, build details and documentation outside that directory.

## Optional ticket history in Python and JavaScript

The `1.0.0` walkthrough above keeps tickets in the original SQLite store. To try switching implementations, run the [local round trip](#run-the-complete-example). It creates its own signed catalog and needs no existing policy.

For your own drafts, replace `CONTRACT_POLICY` below with the path to an author policy that trusts [`records/reference@1.0.0`](../examples/ticket-history/reference.json) and its three signed contracts, `forge/revision@1.0.0`, `forge/queue@1.0.0` and [`records/ticket-history@1.0.0`](../examples/ticket-history/history.json). The offline sample above lacks the `records` releases and already contains `forge/tickets`. The starter requires unused component names in the selected catalog and fresh directories.

```sh
node bin/orgkit.js starter adapter partner/tickets ../history-python --policy CONTRACT_POLICY --from records/reference@1.0.0 --language python
node bin/orgkit.js starter adapter forge/tickets ../history-node --policy CONTRACT_POLICY --from records/reference@1.0.0 --language node
```

Set `version` in both generated `component.json` files to `1.1.0`. Keep the contract versions at `1.0.0`. Replace only the handler in each fresh draft.

| Component | Copy the reviewed implementation | Destination |
| --- | --- | --- |
| `partner/tickets@1.1.0` | [Python](../examples/adapter-author/tickets.py) | `../history-python/adapter/handlers.py` |
| `forge/tickets@1.1.0` | [JavaScript](../examples/ticket-history/handlers.mjs) | `../history-node/adapter/handlers.mjs` |

```sh
node bin/orgkit.js review-adapter ../history-python --policy CONTRACT_POLICY
node bin/orgkit.js review-adapter ../history-node --policy CONTRACT_POLICY
```

Check that each review lists `head` under `requires`, both `queue` and `history` under `provides`, and the intended component version. Use `1.1.0` for the adapter bundle in place of the generated README's example version.

Both handlers return `queue.opened` and `history.pending` on apply. The latter counts tickets still awaiting a `queue.created` event. Only `snapshot` returns the observations and receipts described by `metadata["orgkit.snapshot"].schema`.

For a round trip, both providers need `migrate` for `records/ticket-history@1.0.0` and `durableApply` for their respective component names. Each import requires a fresh target and a Git head already observed by the source. It emits no events. The next ordinary apply resumes pending announcements. Check the [ticket transfer requirements](ticket-history.md) before switching.

## Review and publish

Run `review-adapter` against a trusted policy on a stable working copy. It reopens the catalog and compares the source, requirements, contract definitions, selections and interface. It checks the generated SDK, license, entry point and routing table byte for byte against this installation. The directory must contain exactly five regular files. The check never imports the handler or adds grants. `handlerChanged` is just a byte comparison. Record the expected source, component digest and file inventory independently of the submitted draft.

When a requirement selects a newer release or the SDK changes, generate a fresh project under a temporary unused name, compare both versions and port the changes in review. Retain the intended package name consistently in `component.json` and `adapter/routes.json`. Repeat review with the matching CLI. Existing releases are immutable. Publish a new version for changes. For layouts with dependencies or a different entry point use the general [bundle procedure](preview.md#review-a-bundle) and review every file directly.

Use separate immutable names for the Component and Adapter. From the project root, use the commands in the generated README with a protected signing key and real build provenance. The generator limits the file map to 4 MiB. The signed bundle has a separate 1 MiB limit including Base64 encoding and provenance. The local review rejects an oversized payload. Publication checks the final size.

The consumer checks the [installation preview](preview.md#review-a-bundle) against `componentDigest`, `entry` and `files` and verifies the installed inventory. Review source, provenance and executable dependencies before granting access. **Node and Python execute as the host account.** Signatures and routing checks do not isolate native code. Run trusted tests with synthetic data and separate privileges. Grant each action and secret explicitly. Exercise the [behavior suite](behavior.md) where applicable and verify lifecycle, retries and recovery against the actual integration.

## Check the behavior of your own project

Use the [stand-alone Adapter Checks 1.3.0 ZIP](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0) with its included 1.36.0 runtime. Start in the root of the extracted kit. If you run these checks from a newer source checkout, set `ORGKIT_RUNTIME` to the absolute path of an extracted [1.36.0 runtime](https://github.com/JanWein/OrgKit/releases/tag/v1.36.0). The signed test format records this version. Use the [1.0.0 kit](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0) to reproduce an older 1.13.0 plan.

To build channels with a portable history, start from [the history interface](../examples/adapter-checks/history-reference.json). It adds an explicit project input and a separate [snapshot schema](../examples/adapter-checks/history.json). The [author walkthrough](../examples/adapter-checks/HISTORY.md) publishes the interface separately, generates a suite for its signer, and exercises a change of implementation. Legacy message logs require a separate migration procedure.

For a new team channel, follow [the publisher and recipient walkthrough](../examples/adapter-checks/HANDOFF.md). It starts with a Git commit, verified test report and a public repository URL supplied by the author. Export the committed files before publishing. The team author chooses the exact signed component and adapter. The recipient checks a signed team on its own or within a larger transfer. The code is staged only after a separate approval. Keep the approved receive digest to recheck the same inputs later.

For a channel, create a starter from `forge/channel-log@1.0.0` with the policy in `NEW/catalog/policy.json` generated by `node demo.mjs NEW`. Check the [channel profile](../examples/adapter-checks/channel.json) before adopting it. The profile uses a fixed message format and per-project store. It checks that an approved retry returns the original receipt and that recent messages appear in order. Other channel contracts may make different promises. [Compare your implementation](../examples/adapter-checks/README.md#v2) with the actual requirements and select a fresh review when the contract or test changes.

[Adapter Checks](../examples/adapter-checks/README.md) works outside the core repository. From its extracted directory run `node checks.mjs plan PROJECT queue.json --policy POLICY` with your own paths for a ticket queue starter and approved catalog. The [example suite](../examples/adapter-checks/queue.json) pins the example publishers. For another contract, provide your own reviewed pins, synthetic inputs and expected responses. Read all steps and code before approving execution.

After publication, a recipient can add `--adapter publisher/driver@1.0.0` to the tool's `verify` command and compare the reported component, release, signers and inventory with a fresh installation preview. This also checks which file the registry names as the entry point. Reject any mismatch. Each operator still makes a separate installation and permissions decision.

## Run the complete example

With Git, Node.js 24 and Python 3.12 available as `python`, run `node qualification/portable/adapter.mjs .` inside the runtime or prepared checkout. The [exercise](../qualification/portable/adapter.mjs) creates a disposable publisher, inserts the supplied SQLite handlers, commits the reviewed project, signs a reusable desk blueprint and installs it under a separate consumer policy. Each Git commit requires a ticket decision and a separate team notice decision. It also checks denied access and a modified installed handler. All keys and test roles are local fixtures. It uses its own files and never reads your edited project.

With the same tools and local loopback access, run `node qualification/portable/history.mjs .` for the [1.1.0 round trip](../qualification/portable/history.mjs). It uses the supplied handlers to switch from Node.js to Python and back while preserving an unannounced ticket. Both exercises use temporary directories.

From a prepared source checkout, run the [Python handler tests](../examples/adapter-author/test_history.py) and the cross-language provider tests independently of the Hub. These cover upgrades from existing stores, replay after a lost response and rejection of oversized transfers.

```sh
python -B -m unittest discover -s examples/adapter-author
node --test tests/ticket-history.test.js
```
