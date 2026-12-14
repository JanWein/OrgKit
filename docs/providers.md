# Provider protocol v1

A provider adapts a real resource to one or more components. It may provision a database, connect to an existing application, call an API or transform a typed value. The core contains no business package IDs. The operator binds a symbolic provider to an installed entry file, an exact hash, allowed package names and optional actions.

Use the [adapter starter](adapter-starter.md) for a standalone implementation with a verified contract. The [ticket example](../examples/adapter-author/README.md) implements the handler in Python with SQLite. The wire protocol below also works without the SDK.

## Transport

The launcher executes a new process per operation. The native runners are `node` using the current Node executable and `python` using the operator's PATH. No shell is involved. The process receives one UTF-8 JSON request on stdin followed by EOF. Write exactly one JSON response to stdout and exit 0. The runtime discards stderr. Do not print progress or secrets to stdout. Return `{"ok":false,"error":"short safe explanation"}` for a handled failure. Nonzero exits, malformed JSON, timeouts and responses without `ok: true` fail the step.

Requests and responses are each limited to 1 MiB. The direct process has 15 seconds per operation. The environment includes PATH, PYTHONUTF8 and available system-root and temporary-directory variables. Only operator-configured aliases add secrets to the child environment. The working directory is stable per deployment and resource. It is not a sandbox. Providers needing longer operations should submit an idempotent job to their own service and expose progress through health checks.

## Operations

Every request has `apiVersion` equal to `orgkit/provider-v1`, `op`, expanded node path `id`, `package` and exact `version`.

| Operation | Additional request fields | Successful response fields beyond `ok: true` |
| --- | --- | --- |
| `apply` | `previousVersion` (string or null), validated `inputs` and resolved `dependencies` keyed by requirement. Optional `operationId` for [durable apply](#durable-apply) and `migration` for [resource transfer](#resource-transfer). | `outputs` object with every declared port and no additional ports, optional `summary` string |
| `status` | None | `healthy` boolean and optional `summary` string |
| `invoke` | `port`, `action` and validated `input`. Workflow requests also have a stable `delivery` ID for deduplication. | `output` conforming to the action output schema or a [delivery wait](#delayed-workflow-actions) |
| `snapshot` | `port` and exact `contract` for a permitted transfer | `snapshot` conforming to the [resource snapshot profile](spec.md#resource-snapshot-profile) or the ordinary port schema when the profile is absent. |
| `destroy` | None | No fields required |

An example request for the inline contact implementation follows.

```json
{
  "apiVersion": "orgkit/provider-v1",
  "op": "apply",
  "id": "sales",
  "package": "atlas/contact-list",
  "version": "1.0.0",
  "previousVersion": null,
  "inputs": {"records": []},
  "dependencies": {}
}
```

A valid empty directory can respond with `{"ok":true,"outputs":{"contacts":[]},"summary":"0 contacts"}`. A downstream adapter receives `{"source":[]}` in `dependencies` if its required slot is `source`. The engine validates each port against the exact published contract before passing its value on.

## Implementation expectations

* Reconcile every time. A `check` step still calls `apply` so that changed data and missing artifacts are refreshed. Avoid duplicate external writes on replay. Derive a stable remote identity from an operator-controlled installation ID and the resource identity, or persist the remote ID atomically.
* Keep enough provider-owned state to run `status`, `invoke` and `destroy` without receiving the original inputs again. External resources need an explicit ownership policy. Disconnect an adopted service on destroy. Only delete resources that the adapter owns.
* Keep migrations compatible with retry after partial failure. The runtime supplies the last known successful version for that identity. Inspect actual stored schema versions as well. The SQLite example upgrades a database index in a transaction without reseeding edited contacts.
* Use a safe response summary. Root exports, summaries and diagnostic messages can appear in the CLI and browser. Treat all configuration and dependencies as untrusted application input.
* Accept repeated destroy requests for missing resources. Stop cleanly on unsupported operations. Prefer a new provider ID for incompatible executable protocols. Package releases using one ID share a single installed executable.

## Resource transfer

Use a node's `transfer` field to name a **concrete component port** when changing the package or provider at the same expanded path. A transfer needs one ready source with that port and the same exact contract and digest. A fresh deployment has no source to import. Check for `operation: "transfer"` in the reviewed plan. Inspect `from`, `port`, `contract` and `separateSnapshot`. Planning reads no snapshot, so the review covers the proposed operation before any records are selected.

### Permissions and exposure

Both source and target provider grants must list the exact contract in `migrate`, for example `"migrate": ["records/ticket-history@1.0.0"]`. For remote execution set this on the Hub and the corresponding worker grants. The worker checks the signed component, port, contract digest and migration permission independently. Keep the source releases, keys, grants and provider files available through verification and recovery.

For new installations use [scoped migration routes](migration-routes.md) with runtime, Hub and workers 1.28 or later. Approve an identical directional row on both sides and require durable apply on each tracker. The worker repeats its own checks on every call. An empty list denies all transfers. Omitting both lists preserves broad consent. The list is separate from permissions for actions and ordinary reconciliation.

In legacy mode treat `migrate` as permission to export and import the full representation. Ordinary action permissions and data flow rules do not limit fields inside it. The executing runtime, participating workers and both adapters can see the data. A trusted worker client with a broad grant can request a snapshot directly. With scoped grants the client may still read source snapshots on allowed routes. The controller must enforce the destination. Protect credentials, transport, stores and backups accordingly. Keep records out of summaries, errors and logs. A separate schema controls shape and provides no encryption or automatic redaction.

For scoped transfers the worker must have a matching instance binding for the source. Reconcile and verify a legacy deployment first. Upgrade the runtime, Hub and participating workers to 1.9 or later before using the profile. Earlier runtimes and workers may ignore the metadata and validate transfers against the ordinary schema. Older workers can forward unchecked snapshot replies. The provider protocol stays at v1 and has no feature negotiation.

### Implement the handoff

1. Implement a read-only `snapshot` handler on each adapter. Check the requested port and exact release, read a consistent store and return an object with a `snapshot` field through the SDK. Define deterministic row and field order. Leave room for the complete request and response envelopes within the [transport limits](#transport). Reject oversized exports without truncation.
2. On the receiving `apply`, read `migration` with exactly `port`, `contract` and `snapshot`. Validate domain constraints such as project identity and unique receipt IDs. Commit the import and replay record together where possible. Return all ordinary outputs. Handle interrupted calls idempotently and replay the recorded response when using [durable apply](#durable-apply).
3. The runtime validates the source export and ordinary outputs, requests a fresh target snapshot and checks its schema and [digest](spec.md#resource-snapshot-profile). A remote worker validates incoming data before execution and returns only `ok` and the validated `snapshot` on successful export. For a [scoped](spec.md#scoped-migration-routes) destination readback it returns `ok` and `snapshotDigest` instead. The runtime publishes the target's events and queues deliveries only after readback matches. It then records the source in `retained.json` without calling its `destroy` handler.

### Recover a transfer

Pause external writers and take a coordinated checkpoint before starting. The Hub checks changing or retiring workflow routes during planning and again before apply. Finish or reject outstanding deliveries on those routes first, including failed or deferred work. Unchanged routes may retain their pending jobs.

Before calling the target, the runtime saves `transferDigest` on its pending resource. It computes [H](spec.md#execution-pins) over `[source.key, {port, contract, snapshot}]` in that field order for a legacy transfer. A scoped transfer uses `[source.key, {port, contract, snapshot}, migrationRoute]` with the wire order specified [here](spec.md#scoped-migration-routes). The journal stores the digest in place of the snapshot payload. A pending scoped import also stores `migrationPin` equal to `H(migrationRoute)`. Compare the pin, including absence, in preview before earlier steps and re-export. Finish a pending legacy transfer under its original terms before adding routes. Remove both digests after successful verification. On retry the runtime exports the source again and requires the same digest. Restore the original source data and ordering if they have changed. Preserve both stores, inspect external effects, then review and apply the same design again. An interrupted Hub deployment stays paused until a successful deployment.

Readback cannot roll back provider writes. If a safe retry is impossible, restore a coordinated checkpoint or perform a separately reviewed recovery. A retained instance may still incur costs. Verify its retirement independently. See the [ticket history walkthrough](ticket-history.md) and [operational recovery guide](operations.md#health-actions-and-recovery).

## Conformance loop

1. Generate a standalone baseline with `create`. Inspect the [SQLite adapter](../examples/providers/directory.mjs), [workflow adapter](../examples/providers/workflows.mjs) and [independent Python example](../tests/ecosystem.test.js).
2. Run `check` on every manifest. Give a new publisher its own registry and pin its public key. An operator must review and install the provider separately.
3. Build a consumer graph and run `plan`. Try a mismatched release and a missing input. Both should fail before provider execution.
4. Apply to a disposable state directory, apply again and probe `status`. Test an upgrade with existing data. Verify numbers, units and IDs across at least two implementations of any shared capability.
5. For each action, test valid inputs, invalid inputs, wrong result types and missing permission. Run `destroy --yes` twice in the disposable deployment. Add these cases to your own CI.

The adapter protocol is intentionally small. It has no server-side sessions, streaming outputs, live subscriptions, delegated user credentials or distributed transaction coordinator.

## Events

A successful `apply` or `invoke` response can include an array of up to 100 events. Each item must name a provided port and an event declared by that capability. The batch is validated before append. For example, the [CSV adapter](../examples/providers/workflows.mjs) can emit

```json
{"events":[{"port":"file","event":"exported","data":{"file":"contacts.csv","rows":3}}]}
```

OrgKit supplies the [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) envelope, including deployment source, type, unique ID, subject, schema identifier and timestamp. Use `node bin/orgkit.js events` and pass the returned cursor as the next positional argument. Store the cursor only after processing the page. A provider side effect and the SQLite append are separate transactions. Design for gaps, duplicates and retry. Omit sensitive fields.

## Connect an existing system

Use [per-resource connections](connections.md) when repeated instances of one provider need different credentials or service URLs. The operator maps the full component ID and package to the selected aliases and optional `destination`. Since 1.13, each entry can select its own URL. A shared grant-level URL remains available when no entry specifies one.

Native adapters receive the selected URL in `ORGKIT_DESTINATION` and alias values in `ORGKIT_SECRET_<alias>`. The JSON request format stays the same. Check the URL and required aliases before use. If the adapter expects a base URL, validate its path and trailing slash before resolving relative routes. Keep authenticated calls on the reviewed service and reject unexpected redirects. The URL can appear in reviews and pin exports, so supply credentials through separate aliases. The [Gitea and Matrix portfolio](project-destinations.md) demonstrates separate repositories and rooms behind the same provider IDs.

The following feed adapter uses its own `ENDPOINT` alias. Setting `destination` alone does not populate that alias.

[branch/directory](../examples/external/directory.json) implements the existing contact interface. Its [adapter](../examples/external/feed.mjs) reads a bearer-authenticated HTTPS endpoint returning a JSON array conforming to [atlas/contacts](../examples/packages/atlas/contacts-1.0.0.json). It stores a local snapshot, searches that snapshot, checks for drift and removes only its cache on teardown.

Publish the component with a branch key, trust its source and add the following grant under `providers` on the execution host. Review the adapter first. Replace the digest with the output of `node bin/orgkit.js hash examples/external/feed.mjs`. Paths here assume a copy next to the policy.

```json
{
  "branch/feed": {
    "runner": "node",
    "file": "feed.mjs",
    "sha256": "<reviewed entry digest>",
    "secrets": {"ENDPOINT":"DIRECTORY_URL","TOKEN":"DIRECTORY_READ_TOKEN"},
    "packages": ["branch/directory"],
    "actions": ["atlas/contacts#search"]
  }
}
```

Set those variables in the execution environment. The adapter receives `ORGKIT_SECRET_ENDPOINT` and `ORGKIT_SECRET_TOKEN`. In a disposable copy of [onboarding](../examples/onboarding.json) replace `nodes.sales` with `{"use":"branch/directory@^1.0.0"}`. Use fresh state. The downstream segment, CSV and drafts work unchanged. The [integration test](../tests/developer.test.js) provisions its own endpoint, changes a customer upstream and verifies GET-only behavior.

## Delayed workflow actions

Starting in 1.5, an `invoke` with a Hub-issued `delivery` ID (64 lowercase hexadecimal characters) can return exactly the following response to request a subsequent invocation.

```json
{"ok":true,"pending":{"retryAfterSeconds":30}}
```

Use an integer delay from 1 to 3600 seconds. The top-level `pending` field is reserved. Include no output, events or other fields with it. A business value inside `output` can still have a property named `pending`. Direct invocations and lifecycle operations require their ordinary final response.

An action handler can import `pending` from [the JavaScript SDK](../sdk/provider.mjs) or [the Python SDK](../sdk/orgkit_provider.py) and use `return pending(30)`. Return a normal result once the work finishes. A later invocation uses the same delivery ID and input. Persist a receipt and polling deadline **before** sending a wait response. Deduplicate the original request at the destination as well. A process, connection or write can fail between any two steps.

The [task adapter](task-receiver.md) implements a restricted HTTP example. See [queue limits and recovery](deliveries.md). Install matching Hub, worker and SDK versions before deploying a provider that uses this extension.

## Durable apply

To opt into replay, add `"durableApply":["relay/export"]` to both the local worker and remote Hub grants for `relay/workflows`. Use your own package name for another adapter. The runtime persists an `operationId` before calling `apply`. A retry of that interrupted operation uses the same ID. Complete it using the original resource revision and workflow rules before changing them.

The producer must save the result and events for this operation before exposing a side effect. On retry it must finish any incomplete writes and return the saved response, even if a dependency now returns different data. The [CSV example](../examples/providers/workflows.mjs) journals the intended bytes and response. Its journal can contain customer data. Protect it like the CSV. Hub commits a receipt, the event batch and the matching delivery jobs together. Replaying a committed event batch is harmless. A different batch under that ID is an error.

A delivery to an action uses a separate `delivery` ID. Receivers must deduplicate it where they persist the effect. The [calendar example](one.md#connect-a-task-calendar) uses a conditional write and reads back the task. This protocol cannot make arbitrary third-party writes atomic with local storage.

### Checkpoint a source

A source can advance while its consumer is being replaced. The [source checkpoint profile](spec.md#source-checkpoints) lets operators keep one observed input across deployment reviews and interrupted work. With `checkpointSources` and `durableApply` on the same package, preserve the latest operation and its prior ID, request identity, outputs and events at the source. Normal Hub reconciliation advances to the next observation. A held request repeats the prior operation. See the [standalone reader](../examples/git-cursor/provider.mjs) and [operating guide](git-cursor.md).

## Other execution modes

* **Wasm** uses a `.wasm` file with exactly one import, `orgkit.memory`, provided with 64 initial and 256 maximum 64 KiB pages. No WASI, filesystem, network or secret imports are available. Export `alloc(i32 length) -> i32 offset` and `handle(i32 offset, i32 length) -> i64`. The host writes UTF-8 JSON with an extra `state` field, initially null. Return the result buffer offset in the high 32 bits and byte count in the low 32 bits. The host saves optional result `state` on successful apply or invoke, strips it from the response and clears it on destroy. See the [compiled fixture](../tests/execution.test.js). Limit OS resources separately.
* **Remote** grants replace `file` with `endpoint` and `tokenEnv`. The optional [workload identity profile](workload-identity.md) uses `tokenFile` and `workerClient` in place of `tokenEnv`. The worker receives a POST to `/v1/execute` containing `request`, `provider`, `instance`, `sha256`, `packageDigest`, `contracts` and `bindings`. The worker endpoint is shared. The outer message carries the selected service URL in `destination` when configured. Grants with [resource connections](connections.md#connect-a-remote-worker) require `workerPin` and send a `connection` digest. For entry-specific URLs, include the URL in the [connection digest](spec.md#resource-connections) before computing the wire `workerPin`. The worker independently selects its local entry and verifies the URL and both digests before execution. Apply and invoke additionally verify relevant signed manifests and inputs. Status and destroy can proceed offline with the authorized worker. State is scoped by client, deployment instance and resource identity. The Hub trusts the worker with data and execution. Preserve worker credentials' client mapping and storage during rotation. Follow the [service guide](hub.md) for deployment.

## Remote teardown checks

Starting with 1.12, the worker also checks the [stored connection digest](spec.md#resource-connections) before using a bound resource, including during teardown.

Starting with 1.7, a worker journals the signed component's `version` and `packageDigest` under its own storage root before invoking apply. It checks follow-up requests against that pair, including status and teardown. It retains the record across retries, failure, restarts and destroy. A new approved apply can change the version. The binding records the target of an attempt. A failed operation may have changed data only partially. Protect the entire worker store and trust only dedicated clients to select resource identities and submit deployments.

The client preflights remote removals for resources with connections and for all remote resources when using [external denials](revocation.md#recover-with-an-independent-denial-list). Pruning a retained resource only archives the record. The preflight uses the normal authenticated execute endpoint and destroy fields with `request.op` set to `check-destroy`. The worker must check the same permissions, selected destination, digests and resource identity as destroy, without invoking provider code. Respond with `{"ok":true,"checked":"destroy"}` on success. A rejected or unsupported check stops the operation. Do not send this operation to an adapter. Without either condition the client uses the original v1 sequence.

The worker repeats its checks on the actual request. A later policy change, disconnection or provider failure can still interrupt an operation partway through. Review the saved state and external effects before retrying. Restore the entire workload store, including its hidden control files. [Upgrade instructions](revocation.md#upgrading-to-17) cover older records.

## SDKs and automation

The [Node SDK](../sdk/provider.mjs) exports `runProvider` and the [Python module](../sdk/orgkit_provider.py) exports `run_provider`. Both dispatch lifecycle handlers and nested action handlers. See [working examples in both languages](../tests/developer.test.js). Bundle dependencies or install them separately under operator control. The signed entry alone does not pin imports.

Run `node bin/orgkit.js verify examples/team.json --state .orgkit/verification` after a fresh `demo`. Supply a **new directory** each time. This checks repeated application, stable outputs, additional events, health and repeated teardown. Optional `--cases actions.json` takes an array such as `[{"id":"export","port":"file","action":"summary","input":{},"expected":{"file":"contacts.csv","rows":3},"repeat":true}]`. Every case needs an expected result. The verifier also runs signed action examples for granted read operations. Use disposable infrastructure and test credentials. Real provider operations, including destroy, run during verification. See [behavioral checks](preview.md#check-behavior).
