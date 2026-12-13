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
- For a transfer, implement export and readback with `snapshot` and import via `migration` on apply. Confirm that the contract describes all state needed by the recipient. The ticket counter alone cannot reconstruct ticket history. The [Python ticket adapter](../examples/adapter-author/tickets.py) deliberately retains its database and offers no such transfer.
- Keep the SDK and license with your bundle. The only other files in `adapter/` are the entry point, routing table and handler. Git settings protect their exact bytes. Put your own tests, build details and documentation outside that directory.

## Review and publish

Run `review-adapter` against a trusted policy on a stable working copy. It reopens the catalog and compares the source, requirements, contract definitions, selections and interface. It checks the generated SDK, license, entry point and routing table byte for byte against this installation. The directory must contain exactly five regular files. The check never imports the handler or adds grants. `handlerChanged` is just a byte comparison. Record the expected source, component digest and file inventory independently of the submitted draft.

When a requirement selects a newer release or the SDK changes, generate a fresh project under a temporary unused name, compare both versions and port the changes in review. Retain the intended package name consistently in `component.json` and `adapter/routes.json`. Repeat review with the matching CLI. Existing releases are immutable. Publish a new version for changes. For layouts with dependencies or a different entry point use the general [bundle procedure](preview.md#review-a-bundle) and review every file directly.

Use separate immutable names for the Component and Adapter. From the project root, use the commands in the generated README with a protected signing key and real build provenance. The generator limits the file map to 4 MiB. The signed bundle has a separate 1 MiB limit including Base64 encoding and provenance. The local review rejects an oversized payload. Publication checks the final size.

The consumer checks the [installation preview](preview.md#review-a-bundle) against `componentDigest`, `entry` and `files` and verifies the installed inventory. Review source, provenance and executable dependencies before granting access. **Node and Python execute as the host account.** Signatures and routing checks do not isolate native code. Run trusted tests with synthetic data and separate privileges. Grant each action and secret explicitly. Exercise the [behavior suite](behavior.md) where applicable and verify lifecycle, retries and recovery against the actual integration.

## Run the complete example

With Git, Node.js 24 and Python 3.12 available as `python`, run `node qualification/portable/adapter.mjs .` inside the runtime or prepared checkout. The [exercise](../qualification/portable/adapter.mjs) creates a disposable publisher, inserts the supplied SQLite handlers, commits the reviewed project, signs a reusable desk blueprint and installs it under a separate consumer policy. Each Git commit requires a ticket decision and a separate team notice decision. It also checks denied access and a modified installed handler. All keys and test roles are local fixtures. It uses its own files and never reads your edited project.
