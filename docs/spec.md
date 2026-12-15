# OrgKit v1 specification

Status is **stable v1** under the [1.x compatibility policy](../GOVERNANCE.md#compatibility-and-retirement). This document and the [manifest](../spec/manifest.schema.json) and [policy](../spec/policy.schema.json) schemas define the current profile. If they disagree, report a conformance bug. Package data is UTF-8 JSON. Producers must emit unique object keys. The JavaScript reader uses the last occurrence for duplicates, so review parsed data. Avoid numbers outside the interoperable IEEE 754 range. The reader rejects non-finite numbers, nesting over 40 levels and keys named `constructor`, `prototype` or `__proto__`.

## Envelope and identity

All packages have `apiVersion: "orgkit/v1"`, `kind`, `name`, `version` and a human-readable `title`. Optional `description`, `icon` and `metadata` carry documentation, a presentation hint and vendor extensions. Use namespaced metadata keys. Unknown icons get a generic tile. Extensions cannot grant permissions or change provider execution. Consumers that implement the optional [dependencies profile](sharing.md#dependency-resolution) enforce its additional resolution constraints before execution.

A package is named `publisher/slug`. Each part and each node, port and action identifier starts with a lowercase ASCII letter and contains up to 48 lowercase letters, digits or hyphens. Names are scoped by the consumer's publisher-key mapping. Avoid reserved identifiers. Packages share one namespace across kinds.

Use stable [Semantic Versioning](https://semver.org/) triples, up to nine digits per part. Pins are exact. Requests support exact versions, `^` and `~` followed by a full triple using [node-semver ranges](https://github.com/npm/node-semver#ranges). Prereleases, tags and implicit latest are excluded. Never reuse a release ID. A change to a contract's meaning or a narrowing that invalidates consumers requires a major version. A component release and its contract release are separate.

## Capability

A capability defines a port value with `schema`. It can declare named `actions` with `description`, `input` and `output` schemas and `events` with payload schemas. A capability is data and cannot appear as a node. Actions are invokable by permission. The runtime validates event batches against the exact port release and stores [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) envelopes in a deployment log. Consumers pull pages by cursor. See the [provider protocol](providers.md).

The value schema vocabulary is a structural subset of [JSON Schema 2020-12](https://json-schema.org/draft/2020-12). Every schema has one explicit `type`. Allowed keywords are `type`, `title`, `description`, `default`, scalar `enum`, `properties`, `required`, boolean `additionalProperties`, `items`, `minimum`, `maximum`, `minLength`, `maxLength`, `minItems` and `maxItems`. The schema reader limits depth to 10, with at most 100 fields, required names or enumeration choices per schema. It validates keyword applicability with Ajv strict mode. References, regular expressions, combinators and executable extensions are excluded. A settings schema must have type `object` and `additionalProperties: false`. Defaults are applied only for absent top-level settings. No string-to-number coercion occurs in the engine.

Model business objects and relationships inside the relevant capability. For example [atlas/contacts](../examples/packages/atlas/contacts-1.0.0.json) defines a typed list with stable IDs, stage and region. Other industries can publish unrelated vocabularies. Nominal matching prevents two similarly shaped objects from being silently treated as equivalent. Converters are ordinary components.

### Resource snapshot profile

Starting in 1.9, a Capability may define `metadata["orgkit.snapshot"]`. The object has exactly two required members, `apiVersion` equal to `orgkit/snapshot-v1` and `schema` using the value schema vocabulary and bounds above. The capability signature covers this declaration. The following fragment defines a live count and a transfer representation containing record IDs.

```json
{
  "schema": { "type": "integer", "minimum": 0 },
  "metadata": {
    "orgkit.snapshot": {
      "apiVersion": "orgkit/snapshot-v1",
      "schema": {
        "type": "array",
        "items": { "type": "string", "minLength": 1 },
        "maxItems": 100
      }
    }
  }
}
```

For a reviewed node `transfer`, validate the source's `snapshot`, the target's `migration.snapshot` and the target's readback against the profile schema. If the key is absent, use the capability's ordinary `schema` for all three. An invalid profile fails manifest validation. Ordinary outputs and bound dependencies always use the ordinary schema. Action and event schemas remain independent.

Both components must provide the same port name, exact capability release and manifest digest. Compare the parsed source and readback values using [H](#execution-pins). The input is UTF-8 compact ECMAScript `JSON.stringify(value)` without a trailing newline. Preserve array order and ECMAScript object key order, including nested records. Reordering keys can change the digest even when both objects satisfy the schema. Whitespace in the provider's JSON response does not affect the comparison.

The [provider protocol](providers.md#resource-transfer) defines permissions and recovery. This profile concerns live resource data. The [offline blueprint format](transfer.md#wire-profile) carries signed packages, and a publisher policy's `snapshot` pins allowed releases.

### Source checkpoints

The optional source checkpoint profile extends [durable apply](providers.md#durable-apply). A reader may depend on its own store and operator-supplied configuration. An independent implementation can use any storage engine that preserves the following behavior. The [ordered Git reader](git-cursor.md) is one implementation.

**Selection.** The optional provider grant `checkpointSources` is a set of exact component package names. Each member MUST belong to both `packages` and `durableApply` on that grant. Require an opted-in reader with no incoming bindings, no move or transfer of the reader, and no granted action with an effective write classification. Aliases of the reader's outputs are allowed. A component, blueprint or model cannot supply this operator grant. Omitted or empty sets preserve the existing provider behavior and execution pin. For a nonempty set, replace the previous provider execution pin with the SHA-256 of the UTF-8 compact JSON array `[oldPin,"checkpointSources",sortedNames]`, ordering the restricted ASCII names lexicographically. Each remote worker enforces its own grant and execution pin.

**Apply.** For these sources only, require the normal `operationId` and an explicit `priorOperationId` on `orgkit/provider-v1` apply. Use distinct lowercase UUIDv4 identifiers. The first predecessor is JSON null. A new read names the last completed operation as its predecessor. A repeated ID carries the original predecessor, previous version, inputs and empty dependencies, including the original field ordering. Atomically save the request identity and return value with the reader's new position before reporting success. On duplicate requests, reproduce the original outputs and events, even if newer input is available. Refuse a stale predecessor, missing prior storage or a changed duplicate request. A read action must not emit events. A worker binds the approved grant, package, request digest and last operation to the existing instance and refuses to skip an unfinished apply.

**Planning.** Include `checkpoint` on a source change, even for an otherwise unchanged resource. Use `start` for an initial read, `hold` to reuse the confirmed observation in a deployment and `retry` for an unfinished read. Changing an active source's provider, release, input configuration or connection requires a new resource and separate review. Preserve the existing read across a reviewed tracker migration, its recovery and other deployment reviews. A held return must match the confirmed outputs and events. Do not emit its events again under new workflow rules.

**Reconciliation.** A new read is allowed on an ordinary Hub reconciliation of an active plan. Hold each source with an unfinished job on a current route originating at that source, including exported aliases. Only done and rejected are terminal here. Also hold confirmed inputs of a pending downstream operation, even if its previous job was resolved after the interruption. Retry an unfinished observation with its existing operation, original plan, release and workflow bindings. Do not initialize a missing reader by automatic reconciliation.

**Commit.** Journal the operation before applying. Validate source outputs and its event batch before sending downstream inputs. Retain the operation and digest of the observation until the downstream steps and pruning succeed. Then emit each source batch with its operation ID and record its stream's last receipt in the same event transaction, even for an empty batch. Confirm all source checkpoints with one atomic journal replacement. An interruption between these commits can replay the operation but cannot append the same batch twice. Check the last receipt on the next deployment or reconciliation and reject mismatched stores. The reference controller stores digests and operation metadata in its resource journal. Ordinary event data and queued requests remain in the event store. [Restore all participating stores together](operations.md#consistent-backups).

This profile provides replay and a compatibility check for paired state. Events from other components may have independent effects. Earlier jobs and external writes cannot be undone by restoring an old checkpoint. A jointly rolled-back system needs an independent recovery record or receiver-side deduplication. No global transaction across services is implied.

### Scoped migration routes

From 1.28 a provider grant in the [operator policy](../spec/policy.schema.json) MAY have `migrationRoutes`, an array of up to 256 distinct objects. Each object contains exactly the fields below. The controller builds the wire object in this order before computing [H](#execution-pins). Compare grant objects by field value regardless of property order.

| Field | Required value |
| --- | --- |
| `resource` | Full expanded resource ID, up to 24 segments. No glob or prefix matching. |
| `port` | Physical export and import port name. |
| `contract`, `contractSha256` | Exact capability release and digest of its signed manifest bytes. |
| `from`, `fromSha256` | Exact source component release and manifest digest recorded for the source. |
| `to`, `toSha256` | Exact destination component release and manifest digest selected in the target plan. |

1. Each row requires distinct component references, its exact contract in `migrate` and at least one endpoint package in both `packages` and `durableApply` on that grant. Require the exact signed capability on both ports. An in-place update with the same package and provider has no transfer.
2. With both lists absent, retain the v1 contract-wide rule. If either endpoint specifies a list, require the same directed row on both grants, each actual endpoint enabled for durable apply and a durable target step. An empty list denies transfers. Reject a source using a different historical `storageId`. Never infer the reverse direction. Include the derived `migrationRoute` in the reviewed change. The CLI [proposal](migration-routes.md) is advisory.
3. For each scoped remote endpoint send `check-migration` with `port` and `contract` before any provider call on apply. Require `{ok:true,checked:"migration",route:H(migrationRoute)}`. This check creates no instance binding and runs no adapter. Require the saved source version, component digest and connection to agree. Check an existing destination binding the same way. An initial destination may have no binding until import. Repeat checks under the operation lock on use. Planning itself does not contact the worker for migration consent.
4. For this check, source and verification `snapshot`, and target `apply` with `migration`, send top-level `migrationRoute` and `request.migrationPin` equal to H of the wire object. Older workers reject the new operation or request field. Each worker checks its own grant, client, execution pin, signed component and port, contract, route, digest and role on each request. Require a target operation ID for import. Remove the pin before calling the adapter. The provider protocol stays at v1.
5. The source worker returns the validated snapshot. The scoped target worker validates the readback and returns only `{ok:true,snapshotDigest:H(snapshot)}`. Require equality with the digest of the exported value before publishing events. See [retry digests](providers.md#recover-a-transfer).

The controller handles plaintext and selects both endpoints. A grant authorizes a client within its worker scope. The row alone cannot authenticate a peer, bind an instance UUID or confine native code. Review [the trust boundary](decisions/0032-scoped-migrations.md) before granting either side.

## Component and blueprint

Both can declare `inputs`, a map of `requires` containing contract requests, and a map of `provides` containing exact contract pins. A component names one `provider` such as `atlas/directory`. Only operator policy resolves that ID to executable code.

A blueprint contains one or more `nodes`, keyed by stable local IDs. Each node has a package request `use` and may specify `inputs`, `bindings` and an editor `position` with numeric `x` and `y`. A direct input value of the form `{"$input":"region"}` copies an already configured parent input. Other values are literal. A binding maps a required port to `sibling.output` or `$parent.required-port`. A blueprint's `exports` maps each provided port to one such link and must match its exact declared contract. One output can feed many consumers. Each required input has exactly one source.

```json
{
  "apiVersion": "orgkit/v1",
  "kind": "Blueprint",
  "name": "example/directory",
  "title": "Regional directory",
  "version": "1.0.0",
  "inputs": {
    "type": "object",
    "additionalProperties": false,
    "properties": {"region": {"type": "string", "default": "Europe"}}
  },
  "nodes": {
    "source": {"use": "north/sales-hub@^1.0.0", "inputs": {"region": {"$input": "region"}}},
    "filter": {"use": "relay/segment@^1.0.0", "bindings": {"source": "source.contacts"}}
  },
  "provides": {"customers": "atlas/contacts@1.0.0"},
  "exports": {"customers": "filter.contacts"}
}
```

The root is a locally selected blueprint, with optional `--input file.json`. It has no parent and must satisfy all requirements internally. To execute a published blueprint, use a local wrapper containing a node that requests its signed release. A wrapper is also the v1 extension and inheritance mechanism. There is no implicit field merge.

## Resolution and locking

1. A full catalog verifies all configured sources. Only fetch selected releases for a locked operation. Recheck cached bytes and signature proofs against the current policy.
2. Select the greatest compatible release for each distinct request unless locked, constrained by a supported dependency pin or preserving a prior Hub or Studio selection for the same request. A [portable pin](../spec/dependencies.schema.json) constrains resolution within the owning blueprint and its descendants. Check it against every applicable consumer lock and previous selection. Reject any disagreement. Consumers before 1.2 may ignore this optional metadata. Identical request strings resolve identically. Different ranges can run side by side. There is no global singleton constraint or backtracking. Pin a working release if the newest compatible package declares incompatible transitive ports.
3. Starting with sorted node IDs, recursively visit explicit dependencies first. Validate input defaults, bindings, provider permissions, provider hashes and exact capability definitions. Check each concrete offer against its consumer's namespace, name and range. Export references are forwarded to their underlying leaf. Reject active dependency cycles or repeated package versions on the current ancestry chain. Limit to 256 expansions including the root and a maximum of 24 ancestors.
4. Emit ordered leaf steps, output references and a lock. A leaf retains a slash-delimited path such as `outreach/welcome`. Moving a card changes its presentation only. An explicit `moves` map can preserve storage identity through renames for leaves without [resource connections](#resource-connections). See [evolution and routing](preview.md).
5. The `orgkit/lock-v1` document includes a SHA-256 over compact ECMAScript JSON of `{root,inputs}` in that property order, a `selections` map keyed by the original requests with `version` and `sha256`, and a `providers` map of adapter ID to execution pin. Root key order, positions and inputs affect the lock. Preserve accepted locks in a trusted history. Keep signed registry content or verified cache entries available. Updating requires generating and reviewing a fresh lock.

### Execution pins

Let `H(x)` mean lowercase hex SHA-256 of UTF-8 compact ECMAScript `JSON.stringify(x)`. Preserve array and object property order. Start with the grant's entry-file digest `sha256`. For a local inventory use `H([sha256, inventory, container ?? null])` as the base instead. A legacy remote grant uses `H([endpoint, sha256])`. With [workload identity](workload-identity.md), the remote base becomes `H([endpoint, sha256, workerClient])`. The client ID here is the stable local worker client name. Token contents and file paths are excluded.

Compute the provider execution pin from the shared grant before selecting a resource connection. If neither grant-level `destination` nor `workerPin` is set, the base is the execution pin. Otherwise compute `H([base, destination ?? null, workerPin ?? null])`. For nonempty `checkpointSources`, wrap this result once as specified in [source checkpoints](#source-checkpoints). The remote grant's `workerPin` is the execution pin of the worker's local grant. The worker requires a pin for a bundle inventory, checkpoint source or resource connection. The [connection rules](#resource-connections) below bind any entry-specific URL separately. Never include a credential in these URLs. See [policy setup](one.md#upgrade-from-03) and the [reference implementation](../core/registry.js).

### Resource connections

Starting in 1.12, a [provider grant](../spec/policy.schema.json) may declare `connections` with 1–1024 entries. Each key is the full expanded leaf ID, with 1–24 slash-separated node identifiers. Match the ID exactly, including all enclosing nodes. Reject missing entries, wildcards, or a `package` unequal to the selected component name. Every entry's unversioned package must occur in the grant's `packages`. Ordinary release and execution checks still apply.

- A native `node` or `python` entry requires `package` and at least one alias across `secrets`, `secretFiles` and `paths`, a `destination`, or both. The three maps can coexist. Reject duplicate aliases across maps and any other entry fields. Forbid these maps at grant level when using `connections`. Containers and Wasm cannot use this feature.
- A `remote` entry requires `package` and `pin`. Its only optional field is `destination`. The grant must also carry `workerPin`. Run `orgkit connection-pins --policy <worker-policy>` on the worker host. For each native grant with connections, `providers[provider]` in the output contains `workerPin` and the corresponding remote entries. The command computes digests without testing credentials or contacting the destination.

Starting in 1.13, an entry may specify a public service URL in `destination`. If any entry does so, omit the grant-level `destination` for the whole provider. An entry without a URL then selects no destination. Earlier policies with a shared destination retain their existing behavior.

Require an entry URL of 1–512 characters equal to its WHATWG `new URL(value).href` serialization. Use HTTPS, or HTTP only for `127.0.0.1`, `[::1]` or `localhost`. Reject user information, query strings and fragments, including empty user information and bare `?` or `#` delimiters. Reject literal whitespace and control characters. The URL can appear in the operator's plan, workflow endpoints, delivery reviews and pin export. Keep credentials and private data out of every part of it.

For each native entry form three arrays of pairs. Sort each independently by ascending ASCII alias. Always include all three arrays, using `[]` for an absent map. The native adapter receives the selected value as `ORGKIT_SECRET_<alias>`.

- `E` from `secrets` contains `[alias, environmentVariableName]`. Require a nonempty environment value.
- `F` from `secretFiles` contains `[alias, absoluteFilePath]`. Pass the UTF-8 file contents after `trimEnd()`. Require 1–8192 UTF-16 code units and reject NUL.
- `D` from `paths` contains `[alias, absolutePath]`. Pass the resolved path itself.

Resolve both kinds of paths with the execution host's `path.resolve(policyDirectory, path)` semantics, preserving native separators and case. Do not follow symlinks for this calculation. Exclude environment values and file contents.

Use [H](#execution-pins) with no trailing newline. Compute the [connection digests](../core/connections.js) in order.

1. The reference pin is `R = H(["orgkit/connection-v1", provider, package, id, E, F, D])`. The exported remote entry's `pin` always contains `R`.
2. With an entry-specific URL `U`, compute `C = H(["orgkit/connection-destination-v1", R, U])`. Without one, use `C = R`, preserving the 1.12 calculation even when the grant has a shared URL.
3. Store `C` as `connection` in the leaf step and resource record, and in `lock.connections[id]`. Include it in [workflow route bindings](../core/delivery.js) for both endpoints and their transitive dependencies.

For remote execution copy the worker's exported entry, including `destination` when present. Set the remote grant's `workerPin` to the worker's shared execution pin `P`. Send `connection: C`, `workerPin: H(["orgkit/worker-connection-v1", P, C])` and the selected `destination`, if any, on the outer [worker message](providers.md#other-execution-modes). The worker resolves its own client policy and rejects any mismatch, including an unexpected or missing URL. Store `C` with the component binding before the first apply effect, scoped to the authenticated client, instance, provider, package and resource ID. Reject a changed binding even on apply. Only apply can establish a missing binding.

For example, hash the following single line without its line ending.

```text
["orgkit/connection-v1","forge/reader","forge/git","web/repo",[["ACCOUNT","TEAM_ACCOUNT"],["REGION","TEAM_REGION"]],[["TOKEN","/srv/orgkit/web.token"]],[["REPOSITORY","/srv/orgkit/web"]]]
```

The result is `fc7223021b056e339dfdcc26337af2acdd477bcad20117d39018df211b89cd65`. With `P` equal to 64 lowercase `a` characters, the wire `workerPin` is `85f4b1549d261e1a4e90239f74a6eecd2172f9b941e3c683f884622f6eb29606`.

The [interoperability vectors](../examples/interop/connection-vectors.json) include two destinations with the same references. For `destination-alpha`, the exported `pin` is `88a07469e08d18bc75b2ffae104ae1c402b80e6eafcb0b01754df9cbfd4512c3`. With `U` equal to `https://tickets.example.org/api/v1/projects/alpha/`, the lock stores `926ae52fa2ab68f069610c8adf268bd3dcef36457c535d04662d53d49b14a0d1`. The vector's `workerPin` is `P` and its `workerBinding` is the wire value. See the [Gitea and Matrix portfolio](project-destinations.md) for a deployment example.

Without a connection, omit the extra fields and route digest element, and send the ordinary worker pin if configured. Omit `lock.connections` when no leaf uses one. Reject adding, removing or changing a connection on an existing resource, including a storage-preserving move. Recheck stored bindings for status, invocation, migration, pruning and destruction. On mismatch, status reports the affected resource as unhealthy. Restore the original references before retrying. See the [operator guide](connections.md) and [Decision 0013](decisions/0013-resource-connections.md) for compatibility and isolation limits.

## Static distribution protocol

Each source serves one namespace. Retrieve `index.json` via a directory read or HTTP GET against a configured base directory. The index is an object containing `"apiVersion":"orgkit/v1"` and an array `packages`. Each entry has string fields `name`, `version`, `sha256` and `signature`. Reject duplicates, scope violations, missing pins, bad signatures or label mismatches.

The blob path is the lowercase 64-digit SHA-256 of the exact manifest bytes followed by `.json`. The reference publisher uses two-space indentation and a trailing LF. Other producers can use different whitespace as long as they sign the hash of the bytes actually served. Preserve bytes during upload and avoid line-ending conversion. Signature input is UTF-8 with exactly four LF terminators.

```text
orgkit/v1
<publisher>/<slug>
<version>
<sha256>
```

Use plain [Ed25519](https://www.rfc-editor.org/rfc/rfc8032) and standard padded base64. Operator keys are SPKI public PEM. The CLI generates PKCS#8 private PEM files. The index as a set has no freshness signature. An attacker controlling storage can omit or replay valid releases. See the [trust limits](operations.md).

A registry supports up to 512 entries. Index and blob reads are limited to 1 MiB per file. Remote requests have an eight-second timeout, reject redirects and require HTTPS except loopback. `tokenEnv` supplies the name of a bearer-token environment variable. Avoid credentials in URLs. Publication writes the blob before replacing the index under an exclusive local lock. External static hosts need their own write authorization and atomic publishing procedure.

## Adapter distribution and registry writes

An `Adapter` release has the common envelope plus `runner` (`node`, `python` or `wasm`), `content` (base64 entry-file bytes) and `sha256` of those decoded bytes. The entire signed manifest must fit the file limit. Use a distinct package name for this artifact. Operator policy maps a component's symbolic provider ID to the reviewed code. Staging a verified artifact grants no execution rights. See [installation and review](preview.md#review-a-bundle) for the signed `metadata.bundle` format and the explicit grant step.

The optional [registry server](../spec/registry.schema.json) exposes GET `/{namespace}/index.json` and `/{namespace}/{digest}.json`. Choose `public: true` or `readTokenEnv` per namespace. Without `writeTokenEnv` writes are disabled. Use separate read and write credentials. POST `/{namespace}/releases` with a writer bearer token and a JSON object containing `entry` and `manifest`. Here the digest covers UTF-8 `JSON.stringify(manifest, null, 2)` followed by LF. The server verifies namespace, Ed25519 signature, digest, manifest labels, profile and uniqueness before accepting a release. It returns HTTP 201 and the signed index entry. A private key stays with the publisher.

## Optional v1 features

The [offline transfer profile](transfer.md#wire-profile) preserves the registry's original proof and manifest bytes across multiple publishers. The [wrapper schema](../spec/transfer.schema.json) is optional. No new signature scheme or execution authority is introduced.

### Publisher policy extensions

The [policy schema](../spec/policy.schema.json) supports optional operator-side controls after 1.3.0. The v1 publisher index and signed bytes are unchanged. Readers that do not support these policy fields must reject the policy.

- A source with `fingerprint` must verify that the current Ed25519 public key's SHA-256 over SPKI DER matches this lowercase hex digest. It cannot also carry unrestricted `previousKeys`.
- A `transition` requires `fingerprint` and `snapshot` on the source. It contains a separate public key path, the outgoing key fingerprint, a UTC `until` timestamp and an exact `releases` map. Each entry must already occur with the same digest in the snapshot. Check the key fingerprint, allow the outgoing signature only before the deadline and only for that exact release. Newly approved versions cannot extend this set.
- The same restrictions apply to cached proofs. A grant with a recorded adapter origin in a fingerprint-bound source must name an approved signer. For the outgoing signer its manifest digest must occur in the transition map and the transition must still be active. Deny a revoked or expired origin even for status and teardown. Manual provider bindings without an origin remain operator responsibilities.
- The optional `revoked` list holds up to 512 unique manifest SHA-256 values per source. Readers through 1.3.0 support at most 256. A local [revocation request](revocation.md) is a UTF-8 JSON object containing exactly `namespace`, `fingerprint` and `revoked`. The digest list must be nonempty. The operator verifies the source identity and merges additional denials after review. The request cannot remove earlier denials.

See the [rotation procedure](rotation.md) and [controlled tests](../tests/rotation.test.js).

### Optional revocation baseline

The [notice](../spec/revocation.schema.json) identifies one publisher by namespace and current Ed25519 SPKI fingerprint. Each `revoked` entry is the lowercase hexadecimal SHA-256 of the original signed manifest bytes. Reject duplicate members and repeated digests. A notice alone grants no authority.

The [operator file](../spec/revocations.schema.json) is a strict object with `apiVersion` equal to `orgkit/revocations-v1` and `publishers` containing 1–100 notices, one per namespace. Field order is `apiVersion` then `publishers`. Within each notice use `namespace`, `fingerprint`, `revoked` in that order. Encode UTF-8 without BOM, in the exact representation of `JSON.stringify(value, null, 2)` followed by one LF. Retain the given array order. The file digest covers these exact bytes. Reject other encodings, duplicate namespaces and files larger than 5 MiB. The [command](revocation.md#operate-and-recover) preserves prior denials through additions and reviewed key changes.

Only the process operator selects this file. For each matching source verify the actual current public key, require any existing fingerprint to agree, bind the key, reject unrestricted previous keys and union the two denial lists. Reject more than 512 distinct values in a namespace. A guarded namespace referenced by an adapter origin or provider package must have a source. Other unrelated namespaces may be absent. Reject missing or invalid configured files. Never silently fall back to the raw policy.

For status and removal, check each recorded component digest against source denials, exact snapshot reference and provider release restrictions where present. Missing or conflicting required digests fail. Verify the adapter independently. A guarded client also requires the [remote teardown check](providers.md#remote-teardown-checks). Readers predating 1.7 ignore the environment setting.

### Hub deployment recovery

Starting in 1.10, the [Hub project API](hub.md#http-and-cli) can retain one interrupted deployment per paused project. The package, lock and provider formats remain unchanged.

- `history` may include a `recovery` summary with `id` (UUID v4), `at` (UTC timestamp), `revision` (last committed revision number, initially zero), `operation` (`apply` or `destroy`) and `transfers` (original transfer count). A pause inherited from an older Hub can lack this summary.
- For an interrupted apply, `plan` accepts `{"recovery":"<id>","propose":true}`. Only `recovery` is required. The optional boolean `propose` shares the review. Apart from the optional preview check below, reject additional fields, stale identifiers and interrupted destroys. This request requires both `history` and `plan` permissions. Destroy requires a fresh explicit teardown review.
- Reconstruct the stored root, inputs, lock and workflow definitions under current policy. Return the root and inputs with the new preview. A completed copy may now appear as a check.
- During recovery, plans and proposals expose `recovery.operation` and `resuming` (whether the reviewed design matches the interrupted apply). Only history readers receive the full summary and `originalTransfers`. A shared proposal still exposes the proposed configuration and inputs to reviewers.
- Apply requires a fresh review token, current deployment permissions and the usual approval controls. Bind reviews to the committed revision and current recovery ID. A new attempt that reaches the pause transaction replaces that ID even if the revision stays unchanged. Committing a revision clears the pause and recovery record.

For a previous successful deployment use `plan` with `{"revision":2}`, replacing 2 with the saved revision number. Require `history` and `plan`. Return the saved `root` and `inputs` and identify the selected source as `restoreRevision`. The top-level `revision` is the current committed revision. When the saved design matches an interrupted attempt, the proposal still identifies the requested historical source. A successful application creates a new revision.

**Optional preview check, available since 1.35.0.** Return an opaque `historyReview` (64 lowercase hexadecimal characters) with a revision or recovery plan. The same planner can submit exactly three fields, one of `revision` or `recovery`, `propose: true` and `expectedHistoryReview` copied from the preview. Require the current digest to match before creating any shared ticket. Reject malformed or misplaced values and require a fresh preview on mismatch. The digest covers project, actor and grants, approval and delivery protection settings, current revision and fingerprint, source, desired configuration, runtime review, project policy, interruption context and affected deliveries. It excludes ticket identity and expiry.

Set `historyBound` to true only for a checked submission. Legacy clients may still submit without the check. Show these history fields in shared proposals only to history readers. A digest neither authenticates a caller nor proves a human viewed a preview. The normal five-minute ticket and all server-side apply checks remain required.

The read-only MCP tool `orgkit_recovery` requires `history` and takes no arguments. It returns a boolean `paused`, `latestRevision` and the summary or `null`. See [recovery procedures](recovery.md) for paused projects, including upgrades.

### Catalog-only design

Starting in 1.11, the [design command](design.md) checks a reusable local root against the full verified catalog. Use `orgkit design <blueprint> [--policy <file>] [--save <new-file>]` or select **Design only** in Studio. Local Studio accepts `POST /api/design` and the Hub accepts `POST /v1/projects/{project}/design`. Both require a JSON object with `root` containing the Blueprint. From 1.21, callers may supply the boolean [`includeChecks`](#behavior-checklist). From 1.22, callers requesting checks can also provide [`harnessOffset`](#signed-test-blueprints). From 1.25, the optional boolean `part` requests a [blueprint part](#blueprint-parts). Reject any other fields. The Hub requires `catalog` and `plan` and audits the request digest.

The workspace response uses `canDesign` for availability and `authoring` to suggest the initial Studio view. Both must be true for Studio to skip automatic planning and show **Prepare design**. Both servers require an empty provider map for `authoring`. Local Studio also requires no saved Studio lock and no `state.json`. The Hub requires both permissions, no committed revision and no pause. A false or absent `authoring` flag leaves explicit design review available when `canDesign` is true.

Require a new name/version pair in this catalog, at least one exported port and no moves or transfers anywhere in the graph. Apply the [resolution limits](#resolution-and-locking) and [dependency scopes](sharing.md#dependency-resolution). Select the greatest compatible verified release for each request unless constrained by applicable pins. Ignore deployment preferences. Check bindings, exports, workflow operations and mappings.

Validate known literals and nested defaults through every forwarding step. Reject missing forwarded values and undeclared required root inputs. For each required or forwarded root input, combine its schema with all receiving schemas across branches.

- Require matching types, allowing `integer` and `number` together. Intersect numeric bounds, string lengths or array lengths. If any schema requires an integer, the intersection must contain one.
- If any schema declares an enumeration, at least one listed value must satisfy every schema. A root default must itself satisfy every schema.

These authoring checks leave the v1 transfer verifier unchanged. They cannot establish that every nested object or array constraint has a solution. A plan must validate the supplied values.

The CLI and HTTP result has `scope: "design"`, `published: false` and the following fields.

| Field                     | Meaning                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifest`                | Unsigned Blueprint with `orgkit.dependencies`. The optional CLI save creates a new file containing this manifest alone.                                                                                                        |
| `review`                  | Lowercase hex SHA-256 over UTF-8 `JSON.stringify(manifest, null, 2) + "\n"`. This digest confirms the bytes for [publication](sharing.md). It cannot authorize a deployment.                                                   |
| `dependencies`, `inspect` | Count of distinct pinned requests and a list of paths to inspect for sensitive content. Review the entire manifest, including embedded literals and defaults.                                                                  |
| `parameters`              | Sorted array of unique root input names. Include required or forwarded inputs without a default.                                                                                                                               |
| `resources`               | Array of leaves with `id`, `package`, `version`, symbolic `provider`, `bindings` and `provides`. Each binding maps a slot to the source leaf's `{id,port,contract}`. Each provided port maps to an exact capability reference. |
| `workflows`               | Array of rules with path-qualified `name`, `on`, `invoke` and boolean `approval`. Omitted approval becomes `false`.                                                                                                            |

Limit the prepared manifest to 1 MiB. Serialize each resource and workflow with compact `JSON.stringify`. Reject a combined size above 2 MiB in UTF-8.

The read-only MCP tool `orgkit_design` takes the same request and omits `manifest`, `review` and `inspect`. It requires the Hub's `canDesign` flag and both project permissions. Treat a missing flag as unsupported. Design takes no runtime inputs or lock, reads no installed provider files and requires no execution grant. It creates no proposal or lock. Recipients still need a separate plan under their own execution and routing policies.

### Blueprint parts

Runtime 1.32 adds a separately selected [part transfer profile](part-transfer.md#part-transfer-v1) with a [JSON schema](../spec/part-transfer.schema.json). A [consumer can bind a part](part-transfer.md#connect-a-local-project) without changing the original release. The complete blueprint format keeps its original meaning.

For a design that needs an enclosing blueprint, use `orgkit design <file> --part --policy <file> [--save <new-file>]` or send `part: true` with `root` to the design endpoint. Require at least one entry in `root.requires`. Reject behavior checklists and harness selection in this mode. Omission or `false` retains ordinary root validation.

For every required slot, resolve its request against the verified catalog independently of the part's internal pins. Require a signed Capability. Return `parentPorts[slot]` with the declared `request`, exact `ref` and the selected release's `sha256` and `signer`. Start normal graph validation with the corresponding external bindings `{id:"$parent",port:slot,contract:ref}`. Validate the entire graph against these previews. If the selected version conflicts with a nested constraint, reject that design. A more restrictive catalog can produce a different preview.

Only actual dependencies in the graph contribute pins. The returned manifest retains the original `requires`, including version ranges. Neither preview fields nor synthetic resources enter the manifest. The ordinary publication digest therefore covers the reusable design and can stay the same across different parent previews. The enclosing project must supply real ports, and its own graph validation checks every binding and pin again. A part alone cannot become a deployment root.

Hub and local workspaces advertise `canDesignPart`. The MCP bridge offers the option only with explicit support and the existing design permissions. Its projection of each parent port includes only `request` and `ref`. A regular design cannot supply a parent binding through the bridge.

### Delivery impact

From 1.16, `GET /v1/projects` advertises `canReviewDeliveries: true`. The [Hub configuration](../spec/hub.schema.json) accepts an optional boolean `projects.<id>.protectDeliveries`, default false. This setting belongs to the operator. A blueprint or request body cannot override it.

`plan` and each item in `proposals` include `protectDeliveries: true` only when enabled. They MAY include a nonempty `deliveryImpact` array. The following example describes a workflow about to lose its current route.

```json
{
  "name": "source/web/notify",
  "target": "source/web/desk.channel.post",
  "change": "removed",
  "counts": { "waiting": 2, "checking": 1 },
  "attempted": 1
}
```

- Group by qualified workflow `name` and original action `target`. Include the original `destination` string when the matched endpoint declares it. Use `removed` for names absent from the candidate and `changed` for a replacement under the same name. Destruction has no candidate workflows.
- Report positive integer counts by `waiting`, `pending`, `running`, `checking` and `failed`. Omit zeros. The nonnegative integer `attempted` counts jobs with one or more started attempts across these states. It overlaps the other counts.
- Require the reader's `deliveries` permission and matching action for each group. Omit the array when none is visible. Absence cannot distinguish an empty set from limited access. Proposal data describes the queue at submission, filtered for the current reader. Never include a job ID, input, approver, approval proof or queue fingerprint in this summary. MCP omits both new plan fields.

Use the stored binding and current route epoch of each retiring rule, considering both committed and interrupted designs. Ignore unaffected routes, obsolete epochs and terminal decisions. For older databases use the pre-epoch rule digest if bindings are absent. An older pause without a recorded design conservatively matches by retiring name or, without any bindings, all unfinished jobs.

At `apply`, under the project writer lock, compare the affected outstanding requests with the review, including identities, payloads, decisions, attempts and deferred confirmation state. Reject a changed set even if counts match. With `protectDeliveries` enabled, reject any remaining affected job, including jobs outside the caller's grants. These checks occur before pausing or changing the deployment. They also cover ordinary updates, revision restoration, pruning and destruction. Existing transfer and interrupted apply checks still refuse unsafe plans earlier. See [operator procedure](deliveries.md#review-a-workflow-change).

### Update review

Starting in 1.14, the [update review contract](updates.md#client-contract) covers `review-update`, Studio, Hub and MCP. A client submits an unpublished blueprint and an explicit set of exact upgrades. The server resolves both graphs under current trust, including release pins. Only the local CLI supports separate before and after catalogs. The result is a structural comparison. Changing a draft does not affect a lock or deployment. No v1 manifest changes are required.

From 1.15, [pinned update review](updates.md#pin-resolution) is opt-in. Check `canPinUpdate` and request `pin: true`. The server verifies any existing local dependency pins, preserves unselected branches and includes the new `orgkit/dependencies-v1` document and draft digest in `pinned`. CLI `review-update --pin` uses the same mode. No provider, deployment input or lock enters the dependency document.

For a pinned root, successful deployment plans and Hub proposals include `blueprintSha256`, the lowercase SHA-256 of UTF-8 `JSON.stringify(root, null, 2) + "\n"`. This value is separate from `lock.root`, the digest of compact `JSON.stringify({root, inputs})`. The deployed lock still uses `orgkit/lock-v1`. Pinned requests supply their own verified signer checks at composition, including the locked composition before apply. `plan`, `lock` and `apply` accept `--expect-blueprint <digest>` for a local pinned file, rejecting duplicate JSON keys or a digest mismatch. A deployment review from an earlier runtime should be repeated after upgrade.

### Blueprint intake

From 1.18 a consumer can resolve one exact Blueprint reference across [indexes](../spec/indexes.schema.json) using a local [intake configuration](../spec/intake.schema.json) or an existing operator policy. The [procedure](intake.md) uses existing signed listing, package, dependency and lock formats. No publisher endpoint or additional signature type is needed.

1. Load all configured indexes without sending search terms. Verify the signed profiles, including expiration. Deduplicate identical normalized envelopes by the [listing digest](market.md#wire-contract-and-limits). Only detailed listings participate in selection. Report unreadable indexes and invalid entries. A surviving eligible listing can still supply an approved release.
2. Resolve each namespace with the recipient's active key fingerprint and registry location. Match a remote URL exactly. For a local mirror contact only the configured directory. Filter by the optional listing digest and require exactly one eligible listing. Report other keys and competing digests even when a pin selects one result. Never contact an address merely because it appears in a signed listing.
3. Check all enclosing dependency pins for every use. For an unpinned range select the highest stable matching version within the operator's allowed snapshot. Reject the selected release if withdrawn or unavailable. Verify registry signature, original bytes, digest, manifest and detailed listing fields for each selected package. Visit provided capability references and child node uses. Required slots constrain the ports bound by the graph. They do not automatically select new providers.
4. Validate the composition, then read one explicitly selected Adapter per provider. Require exact references and check each bundle inventory. Shared adapters have one package record. An approved mapping expresses the operator's intent. Compatibility requires separate evaluation. For an optional new parent, validate the expanded graph and pin its dependency selections. The draft digest is SHA-256 over the exact prepared manifest bytes.
5. In a complete preview, `review` is SHA-256 over the compact ECMAScript JSON encoding of the returned summary before adding `review` or `output`. Keep field order. The digest includes the absolute destination, effective operator configuration digest, listing decisions, diagnostic information, selected releases, links, resources, adapter mappings and optional draft digest. It is local to this operation. An incomplete preview returns `ready: false` without a review token.
6. On approval repeat verification, compare the review digest and check current operator restrictions again before writing. Use only a new directory. Write verified original manifest bytes, minimal signed registry entries, public keys, the flat binding map and any draft. Write the operator policy last. It limits each namespace to exact selected hashes, the active fingerprint, known withdrawals and the earlier expiry. Load with the usual v1 catalog reader.

The reference implementation accepts up to eight indexes, 128 profiles per index, 100 approved publishers, 512 selected releases, 256 provider mappings and 32 MiB of selected manifests in total. Individual index, manifest and intake input files are limited to 1 MiB. The existing graph and dependency limits apply. The reader stops starting new release reads after two minutes. The summary is limited to 2 MiB. The offline result represents a reviewed snapshot. Refresh and revocation distribution remain operator responsibilities.

### Authoring intake

From 1.25, `orgkit intake <exact-ref>... <new-directory> --catalog-only --indexes <file> (--anchors <file> | --policy <file>) [--review <sha256>]` accepts 1 to 32 distinct Capability, Component or Blueprint roots. The reference CLI requires local paths. Reject `--as`, `--releases` and nonempty adapter mappings. Apply the same trust, withdrawal, limit and approval rules as [blueprint intake](#blueprint-intake). Never select Adapter packages. Registry indexes may describe executables.

Resolve the provided contracts and nested nodes of each root under its own signed pins. Additionally collect each root's required contracts for inspection. Select these like [parent previews](#blueprint-parts). A Component does not require an implementation to enter this catalog. Recheck all Blueprint graphs and compare their exact choices against the collected choices in the combined catalog. Reject incompatible or missing selections. Preserve independent root choices even when two roots pin different releases for the same descendant's request. Reject more than 4096 links across the roots.

Use `scope: "authoring"` and the ordered `roots` array. Include `interfaces` with one `{ref,kind,requires,provides}` per root in a successful preview. Both port maps use the same four fields as `parentPorts`. Each link has `root`, `parent`, `request` and `selected`. Omit deployment resources, provider mappings and local drafts. The digest covers this summary including the port choices. A recipient must require `ready: true` and compare the digest on a fresh verification before writing. Save only the verified catalog, proof material and restricted policy. [Authoring examples](authoring.md) show how to use it offline.

### Supplemental behavior suites

From 1.26 a publisher can add [optional test data](../spec/suites.schema.json) to a signed Blueprint under `metadata["orgkit.suites"]`. Use `apiVersion: "orgkit/suites-v1"` and `ports` mapping 1 to 256 export names to existing `orgkit/behavior-v1` suites. Limit the compact UTF-8 profile to 256 KiB. Apply the 64 KiB limit and ordinary vector rules separately to each suite. Require signed dependency selections, no parent ports and no workflows. Each selected export must name an exact Capability whose version, signer fingerprint and manifest digest match the pin. Reject a supplemental suite if that Capability has an `orgkit.behavior` entry, including an invalid one.

1. For either intake mode optionally accept `--suites REF[,REF...]` with 1 to 8 distinct exact Blueprint releases separate from the requested roots. Resolve the original selection first. Apply the same trust and withdrawal checks to every test release. Recheck the original graphs and any draft identity after adding test dependencies. Cap combined links at 4096. Require every test component release and provider to be present in the original selection. Follow each test export to a physical port providing the same contract. Reject any invalid suite or conflicting selection, including two assignments for the same contract in the default mode.
2. On success include `suiteLinks` in authoring link format and `behaviorSuites` in the reviewed summary. Save the latter on the approved local policy. Its keys are exact contract references. Each value carries the exact test Blueprint reference `harness`, its export `port`, its original manifest `sha256` and its publisher fingerprint `signer`. Limit the map to 256 assignments. The assignments confer no execution rights. Unselected metadata alone has no effect.
3. For each selected contract recheck the exact source before use. Return its assignment as `suiteSource` on usable checklist rows, catalog reviews, evidence verification and installation check results. For a single assignment the MCP design projection includes only `harness` and `port` of the validated source. For each physical output require a candidate with that export, signed identity and pinned dependencies. A valid suite does not guarantee a matching implementation. Never silently substitute another suite after a failed check.
4. Require releases-v1 with explicit adapter bindings for supplemental suites. Verify that the selected port and the entire local parent manifest agree with the [intake draft](#blueprint-intake) generated for the test release and local identity. Compare parsed manifest values. This includes all wiring and dependency pins. Check the original test release as a subject and publisher in the existing statement. The suite digest covers the selected behavior document. Require a separate reviewer as for any other installation check. A resulting installed policy retains assignments only for selected contracts and test Blueprints in the installation itself.

See [the worked example](signed-suites.md) and [decision 0030](decisions/0030-signed-suites.md).

### Comparing implementations of the same contract

From 1.27 accept the optional boolean CLI switch `--by-output` only with `--suites`. For every contract selected in this mode the local [policy](../spec/policy.schema.json) value is `{ suite, outputs }`, even for one assignment. `suite` is the lowercase hexadecimal SHA-256 of the UTF-8 bytes of ECMAScript `JSON.stringify` of the parsed behavior document. Preserve property enumeration order. The digest excludes the harness and the export name. `outputs` maps each exact `namespace/component@version#port` to an ordinary assignment as above. Count all assignments against the 256 limit both at intake and when reading a local policy, including any ordinary assignments in that policy.

Trace the export through the signed dependency graph. Use the actual component port even when the parent renames it. Require one assignment at most for that physical output and the same suite digest across all assignments of the contract. Reject nested workflows. Include the group in the review digest. Bind `suiteSource.target` to the exact output key, including in the MCP projection. Recheck the selected source, graph, digest and target when consuming it. An unassigned sibling is missing a suite. Never fall back to another output. The default intake mode retains one assignment per contract.

For grouped checks submitted together, require identical signed fixture digests within each exact contract. Require distinct evidence for each physical output. Instances of the same component release and port share a coverage row. Keep only the selected test Blueprint and component releases in installed policy assignments. See [two ticket implementations](shared-tests.md) and [decision 0031](decisions/0031-shared-vectors.md).

### Behavior checklist

In 1.21 the optional [checklist](plan-checks.md) describes the output coverage required by [checked installation](#blueprint-installation). There are two ways to obtain it.

- The local CLI `plan-checks ROOT --policy FILE --releases MAP [--checks FILE] [--require-complete]` resolves the installation graph with a grant-free policy. Use local registry directories only. Validate the entire provider mapping and each submitted check as for installation, including the independent signer requirement across the whole selection. Permit a subset of the expected outputs. Recheck source and proof expiration together before returning. Reject duplicate, unrelated, invalid or expired claims without returning a partial report. Do not stage files or invoke adapters.
- An HTTP design client can add `includeChecks: true` to `{root}` if the workspace or Hub projects response advertises `canPlanChecks: true`. The response adds `checklist`. Omission or `false` preserves the original response. Design accepts no file references, adapter mappings or proof inputs at the request level. The Hub requires both design permissions.

Return `scope: "evidence-checklist"`, `executed: false`, `blueprint` (SHA-256 of the pretty root JSON with final LF, the prepared manifest in design mode), `resources` (instance count), `expected` (number of rows), `matched` (verified row count), `untestable` (distinct exact component references without outputs), `complete` and `outputs`. Require at least one row, all rows verified and no untestable components for `complete: true`. Completeness establishes coverage of submitted catalog evidence only.

Each row represents one exact `component` reference and physical `port`. Order by their concatenation with `#`, in ascending ASCII order. Include `contract`, `provider`, sorted `instances` (resource paths) and sorted `exports` (root aliases resolving to that port on any of those instances). Include unexported ports. The CLI adds the mapped `adapter` reference. Return sorted unique fixture names as `fixtures`, suite reads as `readActions`, and all actions whose effect is other than `read` as `writeActions`. Sort `untestable` the same way.

| `status` | Interpretation |
| --- | --- |
| `missing-suite` | No embedded or explicitly approved suite exists. |
| `invalid-suite` | The approved source is unavailable or changed, or the suite fails size, structure, unique case, placeholder, action, event or literal checks. |
| `pending` | Static inspection accepted the suite. Values requiring fixtures and concrete harness inputs still need checking. |
| `verified` | A submitted proof matched. Add `reviewer` and `review` from the approved claim. |

For a usable suite, `suite` is its compact JSON SHA-256 and `caseCount` is the number of cases. Otherwise return `null` and zero with empty fixture and read arrays. No test values are included. A design always returns zero matches. When supported, `orgkit_design` accepts optional `includeChecks: true` and projects this static list without `blueprint`, `suite` or `fixtures`. Its original argument form remains valid.

Limit the checklist to 256 rows and 2 MiB of compact UTF-8 JSON. For an oversized design projection return only `{"unavailable":true}` under `checklist`. The CLI fails on overflow. CLI success returns JSON with exit 0. With `--require-complete` return the same report and exit 2 on gaps. Invalid input exits 1. Alternatively use `--template` without either optional flag. Require a usable suite on every output and reject zero rows or untestable components. Emit an unfinished `orgkit/install-checks-v1` document in row order. Suggest the approved suite export when present. Otherwise use the sole root export when unique, falling back to the physical port. Leave the harness, proof, key, fingerprint and statement digest empty. Include a blank `fixtures` field for rows requiring test values. The operator must supply actual files, review the harness export name and independently approve the pins.

### Signed test blueprints

Runtime 1.22 adds [discovery and local preparation](harnesses.md). Use the existing Blueprint, dependency, behavior and installation check formats. Discovery never runs adapters or accepts evidence.

1. For the CLI, use `find-harnesses ROOT --policy FILE --releases MAP [--offset N]`. Validate the same local, grant-free catalog, root and exact adapter selection as `plan-checks`. Return `scope: "test-harnesses"` with the checklist's `blueprint` and `expected`, `executed: false`, `verified: false` and the page fields below.
2. HTTP design callers can request a page by sending `harnessOffset` with `includeChecks: true` when the workspace or Hub projects response advertises `canFindHarnesses: true`. Reject an unavailable checklist. Return the normal design including its checklist plus `harnesses` containing just the page fields. The Hub requires both design permissions. Omit the projection by default. Local paths, test mappings and save decisions are outside the HTTP interface. The optional MCP projection omits fixture names, package digests and fingerprints from the page.
3. Pages carry `offset`, `nextOffset` and `candidates`. Offsets are integers from 0 to 1,000,000. Start at zero. Sort signed Blueprint records by ASCII exact reference. Inspect up to eight records from the offset, including nonmatches. Skip ineligible or unresolved records. Stop before a candidate that would exceed the 2 MiB compact UTF-8 limit, allowing space for the page header. Never split one candidate. Fail if the first record cannot fit. Return the first unconsumed index or `null` at the end. Clients must follow the returned cursor even for an empty page. Repeated pages assume a fixed catalog.
4. A candidate has `ref`, original package `sha256`, `signer` fingerprint, `pinned` indicating signed dependency metadata on that release, sorted unique `providers` including helpers, `resources` count and nonempty `tests`. Resolve it as a pinned child with no workflows, moves or transfers anywhere. Follow each public export to its component. Require the exact same component release, physical port, contract and provider as a pending checklist row with a usable suite. In checklist order return `component`, physical `port`, `contract`, `fixtures`, `caseCount`, `readActions` and `export`, using the [approved supplemental export](#supplemental-behavior-suites) where specified, otherwise the first matching export name in ASCII order for each row. This does not validate concrete case inputs.
5. For an exact CLI selection, insert `BLUEPRINT@VERSION` after `ROOT`, omit `--offset` and optionally supply `--test-releases FILE`. Require one exact adapter per test provider and no other entries. Default to the subset of the deployment mapping required by the test. Require identical releases for every common provider. Return `scope: "test-harness"`, the same base fields, `candidate`, `bindings`, `harness` (SHA-256 of the generated manifest) and an opaque lowercase SHA-256 `review`. Bind approval to the preview, policy, both sets of selected release digests, signers and adapters, and all three generated files.
6. Only `--save NEW_DIRECTORY --review DIGEST` together may write. Recompute and compare the preview. Require a fresh operator-owned destination and return its absolute path as `output`. Use the intake parent construction with identity `harness/test-` followed by the first 32 lowercase hex digits of the candidate digest and `@1.0.0`. Preserve the signed child's input schema and exports. Save `harness.json`, `bindings.json` and `checks-template.json`. Use the candidate's export name as each template port. Fill only those two fixed relative file references and the port. Leave local fixture paths where applicable, proof paths, public keys, reviewer pins and statement digests blank. A prepared template can cover only a subset. Its save approval grants no installation or execution rights.

### Combining behavior checks

Runtime 1.23 adds two local operations to the [operator workflow](combine-checks.md). Use the same grant-free, offline installation catalog and deployment release checks as `plan-checks`. Reuse the existing installation checks document and evidence formats.

**Preparation** · `prepare-checks ROOT REF... --policy FILE --releases MAP [--test-releases TEST_MAP]`

1. Require one to sixteen distinct exact signed Blueprint references in operator preference order. Resolve every candidate as for [signed test blueprints](#signed-test-blueprints). Reject any selection that does not match at least one pending row. Compute coverage in checklist row order. For each physical output use the first matching blueprint. Report all further options in preference order. Emit `assignments` with `component`, `port`, `ref` and `export`. Each `overlaps` entry includes `component`, `port`, `chosen` and `alternatives`. List wholly shadowed references in `unused`.
2. Emit `scope: "prepare-checks"`, `blueprint`, `expected`, `covered` (assigned count), `untestable`, `gaps`, `complete`, `verified: false` and `executed: false`. Gaps identify `component`, `port` and a `reason` of `no-match`, `missing-suite` or `invalid-suite`. Structural completeness requires at least one assigned row, all rows assigned and no components without outputs.
3. Consider only blueprints with assignments when computing the test mapping. Use the deployment subset by default. An explicit test map must cover exactly the union of active test providers. For every common provider require the deployment's exact signed adapter. Validate each test inventory using only its own subset. Emit `plans` in active selection order with `ref`, `signer`, package `sha256`, `pinned`, `resources`, `providers`, assigned `tests`, `folder`, generated `harness` digest and `bindings`.
4. Save to a fresh directory. Name active folders `test-01` through `test-16` without gaps. Each contains the standard pinned harness, mapping and unfinished template for its assignments. Include a top-level `checks-template.json` in checklist order with the matching folder prefix on both file references. Never fill reviewer fields. Studio supports the same ordered assignment on explicitly selected search results. The CLI must repeat all resolution and approval checks locally.

**Verification** · `combine-checks ROOT CHECKS... --policy FILE --releases MAP`

1. Read one to thirty-two operator-supplied `orgkit/install-checks-v1` lists with at most 256 entries in total. Preserve list and entry order. Resolve `harness`, `publicKey`, `evidence` and any `fixtures` and `releases` to absolute paths using the parent of each original file. Keep omitted fields absent. Validate the resulting document again, including path length and the 1 MiB pretty JSON limit. The resulting file contains local paths and is host-specific.
2. Verify the combined document as a single submission. Reject duplicates, even across files, unrelated proofs, changed fixtures, invalid signatures and approval mismatches. Compare **every reviewer** with the union of all deployment and test publisher fingerprints. This includes other tests' blueprints, helpers, contracts and adapters. Apply this across a single submitted list in planning and installation as well. A conflict can invalidate a combination of otherwise valid lists.
3. Return the checked checklist fields with `scope: "combine-checks"`, `sources` (input list count) and `review`. Completeness here measures verified coverage. Save only the validated installation checks document to a fresh file. The report never substitutes for the document. Repeat verification before installation.

**Review and return codes** · Both commands accept `[--save DEST --review DIGEST] [--require-complete]`. Preview without writes. Treat `review` as an opaque SHA-256 approval binding the summary, effective policy, deployment bindings and generated files. For preparation include every selected wrapper digest in preference order and the active tests' exact release bindings. For verification also include the absolute paths of the deployment root, mapping, policy and submitted lists, the parsed list digests in order and the serialized combined document. Omit local paths from the preview. Require an exact recomputed approval and recheck policy and expirations before saving, then include `output` in the result. Require operator-controlled directories. Valid partial or complete results exit 0. With `--require-complete` an incomplete result returns its report and exits 2 without saving. Invalid submissions exit 1.

### Blueprint installation

From 1.19 an operator can stage the providers for a deployment graph in one [review](install-blueprint.md). Inputs are a local Blueprint, an operator policy with empty `providers`, a complete mapping from provider names to exact Adapter releases and an explicit choice of evidence mode. All are local operator inputs. The command accepts no trust configuration or path from a signed manifest. Existing install, transfer and deployment lock formats remain unchanged.

1. Verify the catalog using the effective policy including any configured revocation baseline. Resolve the graph with the design input and pin checks. Reject moves and transfers. Bind each resource to its exact signed Component, each provider to one signed Adapter and each referenced Capability and nested Blueprint to its selected digest and signer. Reject missing or additional mappings.
2. In checked mode parse the [install-checks-v1 document](../spec/install-checks.schema.json). The operator chooses each reviewer's public key, its expected SPKI fingerprint and the approved statement digest. Paths resolve beside the check file. A missing `fixtures` means an empty object. A missing `releases` means the deployment's mapping. Each entry must pass [releases-v1 catalog verification](behavior.md#releases-v1) using the same catalog. The statement digest must equal `review`. Reject a reviewer key used to sign any selected deployment or test release.
3. Trace the harness export through nested blueprints to its concrete component release and port. Its exact provided contract must equal the one in the statement. Every provider common to the test and deployment must use the same exact signed adapter. Match exactly one check to each distinct pair of selected component release and provided port. Do not count unobserved subjects, unrelated targets, duplicate checks or components with no testable output. Repeated instances of the same version share these checks. The explicit `--without-evidence` mode omits only steps 2 and 3. It cannot be combined with a check file or selected as an automatic fallback.
4. Group by provider. Sort names and distinct exact component references in ASCII order. Include their exact package names and release digests, the adapter origin, runner, inventory and entry digest and the union of actual input contract references. Each provider has a separate code directory. Actions start empty. No workload credentials, connections or destinations are included. Pin the active signing key and the selected package digests per namespace. Omit unselected sources, historical keys and releases outside the deployment. Validate the entire proposed v1 policy before staging.
5. The reference preview returns an installation summary with `scope: "install-blueprint"`. It includes the root digest over pretty-printed JSON, effective policy digest, destination and real parent, exact releases, components, bindings, inventories, workflows, checked claims and proposed policy file digest. `review` is SHA-256 over compact ECMAScript JSON of that summary before adding `review` or `output`. Treat the digest as opaque across implementations. Installation review is distinct from a statement review or a plan review.
6. On approval repeat resolution and verification. Require the exact review and staged tree with no extra entries. Recheck active keys, expiry and effective policy before creating a new file beside the input policy with exclusive creation. No existing policy is updated. The installed bytes must hash to `installedDigest`. Neither pass runs providers. Both report `executionPinsChecked: false` because observed case locks require separate installed verification.

The reference reader bounds individual JSON inputs at 1 MiB, checks and provider mappings at 256 each, the total decoded adapter payload at 32 MiB and the review summary at 2 MiB. A failed write can leave a partial directory. Protect the catalog, staging area and parent directories against concurrent writers. The authorization boundary remains one provider. Components needing independent action or credential grants must use different provider names.

### Activation review

Runtime 1.20 adds an optional operator-controlled [review](activation.md) for a completed blueprint installation. The local CLI accepts the original installation arguments and review digest, an existing candidate policy beside the installed policy and an optional approval digest. It rejects registry URLs, recomputes the original review with its evidence mode and trust checks, verifies the staged inventory and requires the original installed policy bytes. A candidate is a regular single-link file of at most 1 MiB with strict UTF-8 JSON and unique keys. The command does not resolve provider secret values, contact proposed destinations, execute adapters or modify a policy. Operators control filesystem locations including any mounts.

1. The source definitions, provider set, release and package restrictions, runner, entry, inventory, origin and input flows must be unchanged. Only actions, read rules, permitted lifecycle operations, migrations, destinations, credential references, resource connections and the optional container setting can vary within the installed policy schema. A resource-specific connection map must cover exactly that provider's instances. Isolated adapters cannot gain destinations or credentials.
2. The report lists each resource, its credential aliases and source kinds. A destination exposes the parsed origin and a digest over the full URL string. Each permitted rule expands to all matching concrete endpoints, contract versions, workflow names and exposed aliases. An action is a read only when the contract does not declare a write and the operator explicitly allows a read. Duplicate action grants are invalid. Missing workflow actions, unmatched actions or migrations, ineffective read rules and out-of-scope lifecycle permissions prevent approval. For a provider with `migrationRoutes`, return the rows matching a durable installed endpoint, resource, port and pins plus the count `unusedMigrationRoutes` of all others. A nonzero count prevents approval. The peer must authorize the route separately. The operator must still review every matching grant. The compact report is limited to 2 MiB.
3. For the reference implementation let `D(x)` mean the lowercase hexadecimal SHA-256 of UTF-8 `JSON.stringify(x)` in ECMAScript enumeration order. The returned `activation` object has exactly four lowercase SHA-256 fields. `installation` is the reviewed installation hash. `blueprint` is SHA-256 over UTF-8 `JSON.stringify(root, null, 2) + "\n"`. `selections` is `D(rows)` with one `[request, version, sha256]` row per deployment lock selection, sorted by request using ECMAScript default string order. Adapter bindings are covered by `installation`. `review` is `D(["orgkit/activation-v1", installation, blueprint, selections, path, parent, D(policy)])` where `path` is the resolved absolute candidate filename and `parent` is the real path of its containing directory. `policy` is the validated candidate object. Property order and platform paths matter. Treat these local values as opaque. The command returns the object only after repeating the checks with a matching `--approve` and `ready: true`.
4. A [Hub](../spec/hub.schema.json) project with `activation` must check its policy against the approved digest before following references and again with current operator withdrawals. Composition for deployment requires the approved root and selections. Requests cannot supply a replacement activation. Persist the review digest with the desired revision and interrupted apply. Check that binding for active operations including reconciliation, approval, dispatch, invocation and recovery. Rejecting queued work remains possible. Changing the binding requires a new deployment before the new permissions can be used on an existing project. Plan inputs, routes, user permissions and delivery approvals remain separate decisions.
5. For an activated deployment plan or proposal, `activationReview` contains `actions` and boolean `truncated`. Intersect the planned action keys and aliases with the reader's action scope, deduplicate and sort keys, and return up to 100 rows of `{ key, effect, direct }`. Set `truncated` only when more visible rows exist. `direct` reflects read access or direct write permission. Direct writes still require confirmation. This is a projection at planning time. The server repeats validation at apply. Destroy previews, projects without activation and the MCP plan omit this field.

The optional setting does not change published contracts, locks, standalone deployments or existing unconfigured projects. Protect the Hub configuration, credential sources and local state independently. Activation cannot attest the content of a credential reference or the identity of a running service.

### Other extensions

Capabilities can carry [behavior vectors](behavior.md) in `metadata["orgkit.behavior"]`. They are data for an explicit test invocation. A separate publisher can also supply [supplemental suites](#supplemental-behavior-suites). Installation can verify evidence. Only a test invocation runs the behavior cases.

From 1.17 the optional [Releases v1 profile](behavior.md#releases-v1) adds a separate [statement schema](../spec/release-statement.schema.json). It binds selected manifests to publisher fingerprints and maps each provider to one signed Adapter release. Require this predicate explicitly for catalog checks. The original [behavior v1 profile](behavior.md#v1) keeps its existing lock and installed verification rules.

The [independent indexes profile](market.md#wire-contract-and-limits) adds signed discovery summaries and optional local snapshot policies. The [requirements profile](requirements.md#requirements-profile) accepts capability requests and returns ordinary v1 blueprints and locks. Neither feature changes how a standalone manifest is interpreted. Earlier readers may reject new operator policy fields. Keep the matching client and policy together during rollback.

Action declarations can carry `effect` and `examples`. The [manifest schema](../spec/manifest.schema.json) defines the shapes of moves, transfers and workflow rules. Validate those features before accepting a graph. Earlier readers may reject them. The [operator walkthrough](preview.md) defines approval, scope, routing, behavior checks and storage semantics.

The [publisher profile](../spec/publisher.schema.json) describes the signed data. Form the Ed25519 input from UTF-8 `orgkit/publisher-v1`, LF and the lowercase SHA-256 of the compact ECMAScript JSON representation of the validated profile, with fields ordered as in the schema. There is no final LF. Transport `{data,publicKey,signature}` with SPKI public PEM and padded base64 signature. Key fingerprints use SHA-256 of SPKI DER. An index is a single envelope or an array of up to 128 envelopes. The verifier checks each independently.

### Staged portfolio handoff

The [optional reference profile](portfolio-handoff.md) uses two ordinary `orgkit/transfer-v1` files. Each carries one signed `forge/live-portfolio` root and ten dependencies. The initial file selects 0.9.0, the full file 1.0.0. Both use the same Ed25519 publisher for every record. Neither includes executable Adapter releases. Require the exact SHA-256 of each whole transfer and the SHA-256 of the publisher's DER SPKI, all lowercase hex, from the operator. File order matters. An accompanying checksum file is informational. Use the root manifest digests inside the verified transfers for deployment review.

The author document contains only `teams`, a list of 2–12 objects with the unique fields `id` and `project` following the [portfolio configuration](project-destinations.md#prepare-the-operator-files). Initial IDs must form a nonempty proper subset without duplicates. Verify both inventories, component identities, pins and the exact reference designs reconstructed from the IDs and project codes. Both roots map each team to its own `forge/checked-project@1.0.0` instance and export its result. Every shared reference has the same digest, signer and version. Reject swapped exports even when the record has a valid signature. Re-exporting the selected initial root must reproduce the pinned file.

Only after verifying the pair may the recipient configure the local providers. Pin the union of twelve releases at the registry, Hub and worker. Each deployment selects eleven of them. Order the operator's targets according to its own configuration. Treat the two transfers as a new installation. They carry neither a running installation's deployment history nor its approvals. The [checkpoint profile](#staged-portfolio-checkpoints) can then track the two deployments.

### Portfolio reader identities

[Portfolio Audit 1.3](../examples/portfolio-audit/READERS.md) adds an optional operator-controlled access document. `check-readers` checks the service accounts for every listed team. `verify-as` checks a single deployment and `verify-stage-as` checks a signed stage. The approved lowercase SHA-256 covers the exact UTF-8 bytes of the reader document, at most 1 MiB, without a BOM or duplicate names. A legacy access file cannot satisfy this profile. The legacy commands reject documents with a version field.

The only top-level members are `apiVersion` equal to `orgkit/portfolio-readers-v1` and `teams`. Each of the 1–12 expected teams appears once, including inactive teams. Each entry contains only `id`, `gitea` and `matrix`. Both service objects contain only `url`, `credentialFile` and `userId`, plus `login` for Gitea. Match exact destinations including path prefixes against the operator targets or the reviewed teams. Use distinct private token files in the same directory. The [operator guide](../examples/portfolio-audit/READERS.md) gives filename, token and account syntax. Treat the reviewed mapping and separately held digest as local inputs. A receipt must never select a credential or establish the identity of its own examiner.

Check the Gitea user ID as a positive safe integer and require the exact login. Reject the same ID or a case-insensitive login collision between readers on the same origin. Reject every such login collision with a ticket author or CI creator. A returned ticket author must have a positive safe integer ID distinct from all reader IDs on that origin. Require the exact Matrix user ID with false or absent guest status. Reject case-insensitive collisions between Matrix readers or with senders. Use the same credential snapshot throughout verification and reject a detected file replacement.

Verify all receipts, pins and applicable witness decisions before network access. Select accounts only for completed operations, irrespective of how many earlier requests were rejected. A completed ticket with a waiting or rejected notice requires Gitea only. Probe every selected identity before reading any record. Recheck all selected identities after reading records. Fail the complete verification on mismatch. The only extra success output is `readers` with numeric `gitea` and `matrix` counts. An empty selection makes no service requests. This profile preserves the original review and signed checkpoint formats. See [the rationale](decisions/0045-reader-accounts.md).

### Witness policy for staged commands

Portfolio Audit 1.2.0 recognizes `ORGKIT_WITNESS_POLICY` and `ORGKIT_WITNESS_POLICY_SHA256` for `plan-stage`, `capture-stage` and `verify-stage`. Both absent selects the original procedure. Otherwise require both a regular local UTF-8 JSON file up to 1 MiB and the independently approved lowercase SHA-256 of its exact bytes. Reject empty, partial or invalid settings. The object has only `version` (number 1), `allowed` and `revoked`. Each array contains up to 256 lowercase 64-digit hexadecimal SHA-256 fingerprints of Ed25519 SubjectPublicKeyInfo DER. Reject duplicate properties and any repeated fingerprint, including overlap between arrays.

The 1.2 commands read one snapshot per command. In 1.3, `verify-stage-as` also rechecks this policy around identity and service requests. Before opening evidence require every presented signer to be listed in `allowed` and absent from `revoked`. First-stage planning and capture have no signer yet. The second plan and capture require the original signer. Verification requires the current signer and any prior signer. Every ordinary signature, continuity and identity check remains mandatory. Withdrawal applies to existing evidence at the next invocation. There is no trusted signing time, policy distribution or rollback protection. Single-deployment commands do not use this policy.

### Staged portfolio checkpoints

The optional [Portfolio Audit 1.1 profile](../examples/portfolio-audit/STAGES.md) covers a single expansion of the signed `forge/live-portfolio` blueprint. Both versions use the same publisher, shared packages, provider pins and existing routes. A nonempty proper subset of 2–12 teams starts on 0.9.0. All teams join on 1.0.0. The original single-deployment profile is unchanged.

Use lowercase SHA-256 hex. Let `H(x)` hash UTF-8 `JSON.stringify(x)`, preserving ECMAScript property order. File digests instead cover the exact UTF-8 bytes of `JSON.stringify(x, null, 2)` followed by one LF. Require that encoding for pinned files. Reject duplicate members and files over 1 MiB. The witness signs the complete checkpoint file with Ed25519. Supply the detached 64-byte signature, public SPKI PEM and independently pinned SHA-256 of SPKI DER. A publisher cannot witness its own deployment. Each stage can have a different witness.

* A [review](../examples/portfolio-audit/stage-review.mjs) contains `{apiVersion,revision,targets,proposal,expires,desired,lock,base,previous}`. Use `orgkit/portfolio-stage-review-v1`, revision 1 or 2 and the same `{teams,initial,publisher,versions}` at both stages. Pin both version digests. Hash the review UUID with H for `proposal`. Copy the expiration time in milliseconds. Use H on `{root,inputs,lock,workflows}` and on its lock. For `base` hash an array of the non-root selections, providers, initial connections and original workflow pairs. Encode the first three maps as key-sorted arrays of key/value pairs. Take each original team's review and notify rules in that order, in target list order. Use `null` for the first predecessor and `{sha256,signer}` for the second, pinning the first checkpoint file and witness key.
* A [checkpoint](../examples/portfolio-audit/stages.mjs) contains `{apiVersion,reviewSha256,review,chain,events,connections,deliveries,retained}`. Use `orgkit/portfolio-checkpoint-v1`. Bind the complete review by file digest. The [Hub chain](../examples/portfolio-audit/stage-ledger.mjs) has `{rows,head}`. The second capture must reproduce the old head at that row and cover both exact approved revisions. No delivery decision may intervene between the checkpoint and the new deployment. Record the event count. For `connections` take H of all sorted connection pairs, including reserved teams. Each value is `H(["orgkit/connection-destination-v1",pin,destination])` using the [installed reference pin](../examples/portfolio-audit/installation.mjs). Compare the full second lock to this commitment before approval.
* In active target order write `{id,records}` per team. Each record has `{commit,review,reviewState}`. Only a completed review adds `{number,notify,notifyState}`. Only a completed notice adds `reference`. Review and notify identify jobs. A pristine request is `waiting`, an explicit refusal before any attempt is `rejected` and a verified completed request is `done`. Require matching [approval history, attempts and receipts](../examples/portfolio-audit/receipts.mjs). Reject ambiguous outcomes. Allow at most 1,000 records, 2,000 jobs, 20,000 events and 100,000 project audit rows.
* For `retained` take H of the [ordered projection](../examples/portfolio-audit/stage-capture.mjs) of revision rows, stream identity, event prefix, original routes by name, original resources by ID, original jobs by ID and worker evidence in team order. For each job waiting at that checkpoint retain only `{id,created,name,signature,event,target,input}`. For each worker include the team ID and ticket, notice and attempt rows for previously completed jobs, each list sorted by ID. At capture two recompute the first projection from current stores using the first checkpoint's membership, states and prefix lengths. Preserve every terminal decision.

After teardown a reader can compare signed decisions and check completed work at its own approved service endpoints. Reproducing the database commitments requires the stopped installation at capture time. The [trust limits](decisions/0026-portfolio-checkpoints.md) include key custody, credential contents and the truthfulness of the source stores.

## Detached edition review

The optional [review profile](edition-review.md) in runtime 1.37 consumes the
original canonical bytes of complete **transfer-v1** archives or **part-transfer-v1**
archives. A consumer supplies trusted SHA-256 values for the candidate and optional
previous file independently of their contents. Both archives must have the same kind.
The selected policy on each side must contain no provider grants. Local keys,
signatures, issuer restrictions, revocations and the exact signed closure are checked
on each request. Catalogs remain separate. A shared exact package identifier must
have identical bytes and signer. Each side additionally passes symbolic input and
workflow validation. No evidence of latest version, semantic equivalence or successful
execution is implied.

### Local transport

Only a Studio started in review mode accepts `POST /api/editions`. Use the
exact loopback Origin and Host from that Studio and `application/octet-stream`
without content encoding. Send the candidate bytes first, then the optional
previous bytes, without separators. Each file must be nonempty and at most
33,554,432 bytes. Supply the candidate byte length as a positive decimal integer
without leading zeros in `X-OrgKit-Bytes`. Put the candidate digest in
`X-OrgKit-SHA256` and, only for a pair, the previous digest in
`X-OrgKit-Previous-SHA256`. All digest fields use 64 lowercase hexadecimal
characters. Concurrent reviews on this listener return HTTP 429. The standard
Studio JSON routes and Hub expose no such endpoint.

### Result and export

The compact JSON report before its digest is limited to 8 MiB. Its `apiVersion`
is `orgkit/edition-review-v1`. The `candidate` and optional `previous` objects
describe the exact root, file hash and length, policy digest, releases and signer
fingerprints, adapters, required parameter names, parent contracts, provided and
exported ports, nested instances, component bindings and workflow endpoints.
The `aliases` map records qualified output names on nested blueprints and
the component or symbolic parent port each resolves to. `changes.aliases`
identifies changed ports with their previous and candidate destinations when
present. A retargeted or removed alias raises a route warning even if the
outermost outputs stay fixed. A changed root default affects the comparison
of each component that receives it through forwarded inputs.
For pairs, `changes` records differences from previous to candidate, retained
release identities and sorted warnings. Paths identify instances and workflows.
A move appears as a removal and addition. Interface changes identify the affected
section, key and operation. Neither default values nor mapping and filter literals
belong in this report.

Treat `digest` as an opaque review identifier returned by this implementation.
It is SHA-256 over UTF-8 ECMAScript `JSON.stringify` of the returned object in
emitted property order before appending `digest`. To obtain the parent draft,
repeat the request with `X-OrgKit-Draft` set to that exact identifier. The server
recomputes the report and rejects a mismatch. Success returns `manifest` and
`sha256` of its two-space-indented UTF-8 JSON with a final LF. The unpublished
parent uses `local/edition@1.0.0` or the first free patch version in the candidate
catalog. It pins the signed child as `imported`. A part retains the reviewed
exact required contract references and forwards `$parent` bindings. Parent-only
contracts are outside dependency pins and still need validation against a real
parent. Selected adapters are never installation grants. An edition digest
cannot authorize unpack, binding, publication or deployment.
