# Publisher and operator walkthrough

Use synthetic records and separate operator and publisher directories. These workflows were introduced in 0.3. For the current setup, migration and compatibility details read [OrgKit 1.0](one.md). Start with the [local team deployment](hub.md) for a working system. All shell examples run from the source checkout after `npm ci`.

## Approve one delivery

1. Run `npm run team` on a fresh checkout. For an existing installation, use `npm run build` and `node bin/orgkit.js team .orgkit/trial-03 --port 4330` with a new directory and free ports 4330–4332.
2. Open the printed address. Sign in as planner and select **sales**. Use the title menu's **Open JSON file** to load [examples/follow-up.json](../examples/follow-up.json). Alternatively add **Task inbox** to the starting graph. Under **Event workflows** choose the export event and the inbox action, keep approval enabled and select **Add workflow**.
3. Propose the change. In a separate tab sign in as operator, inspect **Workspace operations → Proposals** and approve. A new export emits a CloudEvent with the CSV name and row count. The adapter suppresses unchanged exports. If a previous deployment already exported the same rows, change **Lifecycle stage** and propose the change again.
4. Open **Deliveries**. Expect one waiting job, with three rows on a fresh Customer export. Inspect the input, then approve or reject it. Refresh after five seconds or choose **Process due deliveries**. A completed request has status `done` and one record in the worker's `tasks.sqlite`. Check the job ID in **Audit**. No email or external request is sent by the default demo.

![Editor showing the export event connected to a task action](workflow.png)

![Delivery review showing the event input before approval](delivery.png)

The declarative rule lives inside a blueprint. A filter and a field mapping are optional.

```json
{
  "workflows": {
    "followup": {
      "on": "export.file.exported",
      "invoke": "inbox.queue.open",
      "when": {"rows": 3},
      "map": {"file": "file", "rows": "rows"},
      "approval": true,
      "attempts": 3
    }
  }
}
```

Each condition compares one field for equality. Mapping keys are destination fields and values are source field names. Omitting `map` sends the whole event data value. The planner checks declared operations and basic field types. The runtime validates the actual input against the action schema. No user expression or script runs inside a rule.

Only Hub deploys workflows. Grant `"routes":{"export.file.exported->inbox.queue.open":"review"}` on the project and `"actions":["north/queue#open"]` to the provider on both Hub and worker. Give the approver `deliveries` and the target action `inbox.queue.open`. A rule inside node `unit` uses route `unit/export.file.exported->unit/inbox.queue.open` and a separate action grant for `unit/inbox.queue.open`. A parent can route a child's exported port. The public CloudEvent subject uses the outermost alias. The scheduler uses project grants independently of any operator session. Set `deliverySeconds` to enable it. A route configured as `automatic` allows the publisher to omit approval. Use `review` for writes during a pilot.

### Recover a failed write

Hub stores the event and matching jobs in one SQLite transaction. A delivery ID is the digest of the stream, event ID and scoped rule name. A retry or interrupted dispatch reuses this ID. The [reference receiver adapter](../examples/providers/tasks.mjs) deduplicates locally. For a test HTTP receiver, configure a pinned `destination` and protected token file using the [HTTP receiver profile](task-receiver.md). The receiver must authenticate the POST and record the `Idempotency-Key` atomically with the effect. Keep this history across restores. HTTP 202 requires a separate status confirmation. See [delivery operations](deliveries.md) before upgrading an active deployment.

The dispatcher retries with exponential delay up to the configured attempt count. After failure, inspect the receiver, repair access and select `retry`. A changed rule or endpoint signature requires rejecting the stale job. Inspect already approved work before changing a secret or destination. The deployment review covers configuration. Delivery approval covers the stored input. Neither freezes live data or external infrastructure. Provider writes and Hub’s event append are separate transactions. Use [durable apply](providers.md#durable-apply) for producers that can replay the original output and events. Other producers can lose events on interruption. New producer events get fresh IDs. There is no general exactly-once guarantee. Delivery-generated events are recorded without triggering another workflow.

## Preserve records

Back up first. Keep external writers paused until migration and verification finish. Make one lifecycle change at a time.

* **Rename** a concrete node from `crm` to `directory` by adding `"moves":{"directory":"crm"}` to its containing blueprint. Update bindings and the export to `"contacts":"directory.contacts"`. Both paths are relative to that blueprint. A move requires the same component package and provider. The review should show `move` and no removal for the old database. Reverse the map to move back. Ambiguous sources, competing destinations and storage collisions fail planning.
* **Replace component** in Studio opens a list of verified releases that match all the exact required and provided ports. Select an existing deployed component, choose the new release and explicitly select the data port. Check the schema, stage the draft and inspect the transfer in the plan. The receiving operator can inspect the same details in the proposal. Once a plan shows the deployed target as `check`, remove the one-time transfer marker before publishing a clean draft. [Try the two-role ticket exercise](ticket-history.md).
* **Replace** a provider at the same path by selecting a different package with `"transfer":"contacts"` on that node. Both providers must grant `"migrate":["atlas/contacts@1.0.0"]` and support the [snapshot protocol](providers.md). The runtime validates the snapshot, applies it, then compares a second snapshot from the target with the original. The digest includes JSON ordering. Only the data represented by the agreed contract transfers. Preserve side tables, external references and larger data separately.
* **Remove** a component with explicit prune approval. `"retainOnPrune":["atlas/sqlite-crm"]` protects that package from automatic destruction during removal. Retired resources appear in `retained.json` alongside state. Reusing the same address allocates fresh storage. Successful transfers also retain the previous instance. Retention can leave external services running and incurring charges. Review and retire those services separately. Explicit project destruction can still delete active records.

CLI users run `node bin/orgkit.js plan company.json`, inspect the changes and pass the returned digest with `node bin/orgkit.js apply company.json --review REVIEW_DIGEST`. Use the same policy, state, inputs and lock for both commands. Hub users review a short-lived proposal. Applying the previous blueprint alone does not reverse data changes.

Grant callers `sales.contacts.search` instead of depending on the internal path. Existing leaf addresses remain available under their own permissions. The [migration test](../tests/evolution.test.js) edits a live record, reverses a nested rename, transfers it to an independent file implementation and transfers it back. It checks the public action and the changed segment result throughout.

## Check behavior

Declare action `effect` as `read` or `write`. Add `examples` containing `input`, `expected` and optional `repeat: true`. The publisher signs the examples with the contract. Grant the action explicitly under both `actions` and `readOnly` for trusted reads. The [SDK test](../tests/developer.test.js) runs the same positive search in Node and Python, plus a no-match case. The [negative test](../tests/evolution.test.js) rejects an adapter that always returns an empty list.

Use `verify` in [disposable storage](providers.md) with consumer-supplied cases as well. A repeat asserts equal results. Repeated deployment also checks outputs and the event cursor. Independently count external side effects at the receiver. The verifier cannot infer an external business invariant from a schema.

## Compare publishers

Anyone can mirror a signed profile without access to the publisher's private key. Use [the starter project](../CONTRIBUTING.md) to create `../my-publisher` under `acme/notice`. Create `../my-publisher/details.json` with your own values. The location must serve the namespace directory containing `index.json`. The example address is a placeholder.

```json
{
  "namespace":"acme",
  "owner":"Sample publisher",
  "source":"https://example.org/source",
  "license":"MIT",
  "location":"https://example.org/registry/acme",
  "compatibility":"Tested with the notice-value 1.0.0 consumer fixture",
  "expires":"2028-01-01T00:00:00Z"
}
```

```sh
node bin/orgkit.js profile ../my-publisher/details.json --policy ../my-publisher/policy.json --key ../my-publisher/keys/acme.key > acme.json
node bin/orgkit.js discover acme.json notice-value
```

Save the output as UTF-8. A directory can also be a JSON array containing multiple envelopes. In Studio open **verified sources → Compare independent publishers** and load the directory. Review each offer's owner, requirements, license, source, compatibility claim and signing fingerprint. Bad signatures and expired profiles appear separately. No registration or execution permission follows from discovery.

Verify the SHA-256 fingerprint of the public key's SPKI DER through an independent channel. Compare the registry address too. Only then run `node bin/orgkit.js trust acme.json FINGERPRINT consumer.json`. To add another namespace, supply `--policy consumer.json` and a fresh output filename beside it. Use `--token-env VARIABLE_NAME` for a private source. The policy records the public key, source and expiry. Credentials stay with the operator.

## Review a bundle

For several components using a common provider, use [blueprint installation](install-blueprint.md) with a fresh policy. The single-component procedure below refuses a second binding for the same provider.

Build into a dedicated directory containing only the reviewed runtime files. Include all local imports. For the starter, copy `adapter.mjs` alone to `../my-publisher/build/`. Store build details outside that directory, for example in `../my-publisher/build.json`.

```json
{"entry":"adapter.mjs","source":"https://example.org/source","revision":"example-revision","builder":"example-builder","license":"MIT"}
```

```sh
node bin/orgkit.js bundle acme/adapter 1.0.0 ../my-publisher/build ../my-publisher/registries/acme --key ../my-publisher/keys/acme.key --provenance ../my-publisher/build.json
node bin/orgkit.js install acme/notice@1.0.0 acme/adapter@1.0.0 ../review --policy consumer.json
```

Publish the updated namespace directory at the profile location before running the consumer command. A bundle carries a sorted relative-path and SHA-256 inventory, its digest, the entry bytes and remaining base64 files. The signed release is limited to 128 files and 1 MiB including metadata. Never include private keys, development directories or credentials. Signed build details are publisher assertions. Independently rebuild and compare files or obtain separate build evidence for sensitive uses.

Inspect every staged file and the required inputs, outputs, builder, exact releases and proposed permissions. Repeat the install command with `--review REVIEW_DIGEST` to create a new policy. The grant pins the component release, adapter origin and inventory, allows declared input flows and starts with no action or secret grants. Amend only the operator-controlled policy after review. Use the returned policy path in `--policy` for subsequent calls. Keep the code directory immutable. Check dependencies outside it separately. The [federation test](../tests/federation.test.js) exercises two servers, two implementations and a third installation.

### Rotate or revoke access

After 1.3.0, use [rotate-publisher](rotation.md) for a reviewed change with a deadline and [revoke](revocation.md) for additive denials, including when the registry is offline. For installations using the earlier manual policy settings, observe the following limits.

1. Verify the replacement key independently. Update `publicKey` in the registry and each consumer. Keep a former key in `previousKeys` only during a trusted transition. The authenticated registry requires the current key for new uploads. Readers accept any configured key, including older ones. A compromised key must leave every list immediately.
2. Add compromised manifest digests to the affected source's `revoked` list, including adapter releases. Remove unsafe manual provider grants too. Set `expires` as a UTC timestamp. A cache entry cannot override current policy. Registry index omission and replay remain possible. Keep reviewed locks independently.
3. Rotate a mounted `secretFiles` value by replacing the file. The adapter reads it on its next invocation. Restart services after changing static credentials or service configuration. Reconcile only after reviewing outstanding work and testing the new identity.

For a reviewed native bundle without secrets, set `container` on its local worker grant to an already available Docker image identified by `repository@sha256:DIGEST`. The Linux runner disables networking, uses a non-root identity, limits resources and mounts a read-only bundle and writable state. Run the daemon separately from untrusted users. For a remote bundle, [pin the worker inventory and image](one.md#upgrade-from-03) along with the endpoint and entry digest. Native adapters running without a container have the execution account's OS rights. Restrict network destinations outside OrgKit.

## Recover a deployment

Stop Hub, standby and workers. Stop other writers and preserve external stores at the same recovery point. For the generated stack, put `{"control":"control","workloads":"workloads"}` in `stores.json` beside `hub.json`. Protect the backup as sensitive plaintext.

```sh
node bin/orgkit.js backup .orgkit/team/stores.json ../snapshot
node bin/orgkit.js restore ../snapshot ../restored --review BACKUP_DIGEST
```

Keep the digest from the first command in independent protected storage. Restore into a new directory. Preserve configuration, keys, signed packages, adapters, client identity and service endpoints separately. Point the worker and Hub storage settings at the two restored directories. Check history, status, events, pending jobs and a public read action in isolation. Compare downstream effects before allowing retries. The [three-process test](../tests/stack.test.js) checks a restore, corrupt backup rejection and refusal to overwrite existing stores.

On the same machine, a second `node bin/orgkit.js hub hub.json --standby` waits for the exclusive local SQLite writer lock. It takes over when the first writer releases the lock. Never use a shared network filesystem. Review orphaned operation locks after a crash. This arrangement cannot survive loss of the machine or disk. Run an independent restore drill and agree on recovery time and tolerated data loss with the operator.

## Upgrade from 0.2

* Preserve existing policies, keys and data. A fresh demo supplies new fixtures. Older demos keep their existing files. Use a separate directory for the walkthrough.
* Review each read operation before adding it to `readOnly`. Hub treats other actions as writes. Existing MCP tools may disappear until the operator explicitly grants read access. Direct CLI execution remains privileged. Add `expected` to consumer verification cases.
* Studio and Hub preserve prior pins for unchanged requests. Inspect the active, draft and available releases. Select **Upgrade compatible releases** to request a new resolution or include `"upgrade":true` in a Hub plan. A changed request string resolves independently. CLI users should run `lock` and `apply --locked` with the same state directory.
* A lock checks the exact graph and signed selections. Hub stores proofs when applying. CLI `lock` caches them under `verified/` in deployment state. Missing required proofs need access to the source. Full browsing still queries all configured sources. Worker policies independently verify selected releases.
* Review a new plan after upgrading platform files. Back up before changing state. Rehearse a reverse transfer or data restore before accepting the change.

## Independent trial

The following results come from controlled fixtures. No independent organization has certified these combinations.

| Exercise | Local evidence | Further field check |
| --- | --- | --- |
| Capability behavior | Node and Python accept the same signed search examples | An unaided outside author implements the contract |
| Independent distribution | Two loopback HTTP registries and one consuming policy | Two operators host distinct HTTPS sources and compare keys independently |
| State continuity | Edited SQLite record survives rename and round trip through another adapter | Record count, IDs, retained data and reversal checked on a separate host |
| External write | Three HTTP attempts with one delivery ID produce one task after a lost response and replay | Verify the receiver's actual idempotency window on a disposable external tenant |
| Recovery | Stopped Hub and worker restored, local standby promoted | Measure host-loss recovery, tolerated loss and service objective |

Run `npm run benchmark` to repeat a four-project synthetic check. One local Windows run with Node 25.2.1 measured 40 catalog requests at 264 ms median and 307 ms p95, 40 plans at 302 and 414 ms, four deployments including planning at 1,258 and 1,282 ms, 12 health checks at 634 and 706 ms, and eight locked reconciliations at 931 and 975 ms. The catalog is small and the workload uses local processes. These numbers establish a fixture baseline only.

For a field trial, have publisher A provide the contract and vectors, publisher B implement it independently and operator C consume both using this guide. Record release digests, runner versions, interventions, denied operations, receiver counts, restore duration, missing records and the rollback result. Share only redacted findings with participant consent. Assess workload isolation, build evidence and sustained load independently before expanding deployment.
