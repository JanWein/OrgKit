# Operator guide

## Separate publisher, operator and workload

For authenticated deployments see [the Hub guide](hub.md). Standalone development mode binds Studio to IPv4 loopback, verifies Host and browser Origin on mutations, requires JSON requests and checks a plan digest before applying. Local processes on the same host can make authorized-looking requests. Do not expose this port to the network. The standalone browser has no permission to edit policy, install executables, publish releases, open arbitrary server paths or directly invoke provider actions.

1. Establish publisher identity independently. Verify each public key out of band. Pin one key and source per namespace in your own [policy](../spec/policy.schema.json). A trusted publisher may issue new manifests for every package in its namespace. Review the keys and content before trusting it. Registry signatures establish origin and integrity, with no assurance of benign semantics.
2. Keep the operator policy, executable files, their parent directories, Python/Node installations and imported dependencies under separate administrative control. Use `node bin/orgkit.js hash <file>` to check an independently reviewed entry file. Grant only the exact packages that should use it. A package manifest cannot choose a local path or shell command. A grant covers all releases of that package. Lock reviewed releases for unattended runs.
3. Treat provider execution as code execution with the operator's rights. The entry digest covers one file. [Reviewed bundles](preview.md#review-a-bundle) also check every packaged file. Dependencies outside that directory, runtimes on PATH, OS settings and changes after verification remain outside the check. For stronger boundaries, run inside a dedicated account, container or virtual machine with restricted mounts and egress. Never execute an unknown operator policy from a package repository.
4. Separate signing keys from web roots and workloads. The bundled demo co-locates keys, registries and state for convenience and uses fictitious data. Use a protected, unsynced directory for real projects. Supply a separate `--policy` and `--state`. Paths inside policy resolve relative to the policy file. CLI path arguments resolve relative to the current directory.
5. Avoid real secrets and sensitive records in project files, settings, exports, browser storage, reports, state and logs. Private registry credentials belong in `tokenEnv`. An adapter connecting to a live system should resolve its own least-privilege credential using an operator-managed mechanism. Native provider grants can explicitly map environment variables to secret aliases. The core supplies no secrets vault.

## Review and deploy

```sh
node bin/orgkit.js demo
node bin/orgkit.js plan examples/onboarding.json --state .orgkit/trial
node bin/orgkit.js lock examples/onboarding.json trial.lock.json --state .orgkit/trial
node bin/orgkit.js apply examples/onboarding.json --state .orgkit/trial --locked trial.lock.json
node bin/orgkit.js status --state .orgkit/trial
```

Review the expanded order, actual selected releases, bindings, inputs and changes. The lock includes hashes of all referenced releases, including nested blueprints, capability definitions and provider entry points. The lock also binds root settings and JSON property order. Pass identical root inputs using `--input` when planning, locking and applying. Keep accepted locks under version control. The repository ignores local `*.lock.json` files by default, so deliberately include deployment locks in the consumer repository. Standalone browser deployments re-resolve and require the current review digest. Use the CLI or a saved Hub revision for persistent lock enforcement.

A deployment is one state directory. Its default is `deployment/` alongside the policy. A resource key is a digest of the expanded path, package name and provider ID. Compatible version upgrades retain the same resource directory. Without an explicit [move or transfer](preview.md#preserve-records), renames and replacements produce a create and a removal. Diagram coordinates have no effect on provider settings.

* **create** initializes a new identity.
* **update** signals a changed component, input, binding, executable, pending step or changed upstream step.
* **check** re-applies unchanged desired configuration. Data can still change in an existing database or service.
* **remove** retires a previous identity after the desired steps succeed. The adapter receives destroy unless its grant includes the package in `retainOnPrune`. Review this carefully. CLI application refuses removals unless `--prune` is present. Studio labels this action **Deploy and remove**.

To update, publish a new version, run an unlocked plan, compare a new lock to the accepted one and test in a separate deployment. For an incompatible contract, version both the consumer and provider or supply a converter. Rollback requires the older signed artifacts, matching operator pins and a compatible data migration or restored backup. A lock cannot reverse data changes.

## Health, actions and recovery

For a paused Hub project, use [interrupted deployment recovery](recovery.md) in Studio or through the Hub API. The standalone commands below operate directly on local state. Keep them away from Hub storage.

`status` probes each resource using installed providers. Both CLI health and CLI destroy work with an offline registry. `actions` lists permitted operations on ready resource ports with input and output schemas. `invoke <id> <port> <action> <input.json>` rechecks the grant and contract digest and validates both directions. Grants use `capability-name#action` strings such as `atlas/contacts#search`. They apply to all versions of that capability on packages authorized for that provider. The default is deny. Agents can use these JSON commands via a constrained wrapper. Do not give an untrusted agent general terminal or policy-write access. Use [Hub credentials and MCP](hub.md#agent-access) to give each agent scoped access without shell access.

The engine journals pending operations in `state.json` before calling providers. Values flow in memory during the run. The state contains identities, versions, digests and port metadata. Provider-owned files under `resources/` can contain full records. Back up the entire deployment and any external infrastructure separately.

| Symptom | Recovery |
| --- | --- |
| Signature or hash error | Stop. Check the trusted key, source provenance and exact bytes. Restore from trusted storage or issue a valid new release. |
| Source unavailable or damaged | Full discovery needs all configured sources. Run a locked plan with its verified cache. Restore required signed blobs and keys if missing. |
| Pending or unhealthy step | Inspect its working directory and provider health. Repair the underlying condition, then apply again. Completed resources remain live. There is no automatic rollback. |
| Orphaned operation or publication lock | Read the PID in the lock file and verify that no writer is active. Back up state and remove only that stale file. Retry the interrupted command. |
| Deployment review changed | Reopen the plan and inspect changes to state or resolved packages. |
| Adapter digest mismatch | Compare the installed file to the reviewed release. Restore the original or review and explicitly pin the replacement. |

`destroy --yes` calls providers in reverse recorded order, persisting progress after each success. Providers decide which files and services they own. Empty directories can remain. Retries after interrupted updates may encounter mixed resource versions. Do not put live deployment state on a share with concurrent writers.

## Consistent backups

For a [paused Hub and worker restore](recovery.md#restore-a-checkpoint), preserve the entire storage roots together. The recovery record, deployment journal, event queue and provider receipts can all describe different stages of the same operation.

From 1.7, `orgkit/backup-v1` also authenticates empty leaf directories required by applications such as the report archive. `emptyDirectories` maps each store to a sorted array of slash-separated relative paths. The original `stores` file inventories and package pins retain their meaning. New readers accept legacy backups. Earlier writers omitted empty directories and earlier readers can ignore the new field. After restoring with either, check application-specific directories and permissions before enabling writes.

Configure [external denials](revocation.md#operate-and-recover) independently of the checkpoint. With `ORGKIT_REVOCATIONS` set, backup and restore reject a list inside a participating tree. Hub and worker also check separation from their mutable storage and validate the file at startup. Verify every policy with `check-revocations` before resuming. Keep the current list and receipt in a separately protected recovery location.

Stop all writers, including standby services, CLI automation and operators. Use [backup and restore](preview.md#recover-a-deployment) on the actual storage roots. The backup command takes exclusive SQLite leases on existing `leader.sqlite` and `.orgkit-worker.sqlite` files for the copy. A busy service root causes the backup to fail. Do not remove the lease files. Older versions, direct file writes, stores below the specified roots and external services may lack these locks. Coordinate those copies separately.

Keep the digest separate from the backup. Retain all [upgrade and rollback materials](one.md#upgrade-from-03), including approved bundles and configuration. Before switching traffic, reconcile any effects recorded by receivers after the checkpoint. Run `npm run drill` to see the expected loss of one deliberately late edit in a disposable deployment.

## Remaining trust limits

Index entries are individually signed. The set has no expiry, monotonic generation, threshold signatures, automatic key rotation or transparency log. Deletion or replay of signed releases remains possible. An accepted lock detects missing or different selected content, while a first encounter with a stale registry can select an older version. The [TUF threat model](https://theupdateframework.io/docs/security/) describes the stronger guarantees a production registry would need. Follow the [key rotation and recovery procedures](preview.md#rotate-or-revoke-access) and preserve an independent backup of approved artifacts.
