# Revoke specific releases offline

An operator can deny package versions by their **manifest SHA-256** while a registry is unavailable. The `revoke` command reads a local request, a policy and its current publisher public key. It never contacts a registry, reads an adapter, runs provider code or activates a policy.

A request identifies a publisher and proposes an **additive** list of denied digests. Anyone can write this JSON. Confirm the report, publisher identity and digests through channels you trust. To obtain a request from a separately operated service, see the [optional delivery example](../examples/revocations/fetch.py). The operator still decides whether to accept it.

## Rehearse a denial

Start in a trusted checkout after `npm ci`. Use the [sample inventory mirror](mirrors.md) under a fresh directory. This exercise pretends that the sample version contract has been withdrawn. Its signed listing expires on 13 December 2027 at 00:00 UTC.

```sh
mkdir withdrawal
node bin/orgkit.js trust examples/public-catalog/sample/inventory/listing.json 2b00a9683e1421cfe8957d639f68d89f6e012e0b1e1ee9f1f1f62c8fd94b3cb1 withdrawal/operator.json --mirror
node bin/orgkit.js catalog --policy withdrawal/operator.json
```

Save the following UTF-8 JSON as `withdrawal/request.json`.

```json
{
  "namespace": "inventory",
  "fingerprint": "2b00a9683e1421cfe8957d639f68d89f6e012e0b1e1ee9f1f1f62c8fd94b3cb1",
  "revoked": ["6da595b3352a37fbe70d17984adb9a018e907486190425ca452226ff03ec0037"]
}
```

```sh
node bin/orgkit.js revoke withdrawal/request.json withdrawal/candidate.json --policy withdrawal/operator.json
```

Check the namespace and current key fingerprint, output path, additions and affected references. You should see `inventory/version@1.0.0` and no provider grants. This preview writes nothing. Repeat the command with the returned `review` digest in place of `REVIEW_DIGEST`.

```sh
node bin/orgkit.js revoke withdrawal/request.json withdrawal/candidate.json --policy withdrawal/operator.json --review REVIEW_DIGEST
node bin/orgkit.js catalog --policy withdrawal/candidate.json
node bin/orgkit.js catalog --policy withdrawal/operator.json
```

The new policy hides the sample release. The original policy still lists it. The operator must explicitly select the new policy in each environment.

## Review and activation

- Use local files in an operator-controlled directory. Keep inputs stable throughout both passes. Choose a new output file beside the old policy. An existing file is never overwritten.
- The namespace must already exist. Obtain the current fingerprint with `node bin/orgkit.js fingerprint publisher.pub` using a public key you have verified independently. During a key transition, identify the **current** key even for denials of older releases. A previous key file can be missing during this operation.
- Supply exactly the three fields above and 1–512 distinct lowercase hexadecimal SHA-256 release digests. Use the hash of each signed manifest as recorded in a trusted snapshot or index. An adapter entry file hash, provider execution pin or listing hash identifies a different object. The request size limit is 1 MiB.
- `input` is the SHA-256 of the exact request bytes. Compare it with the independently verified notice digest. `previousPolicy` and `nextPolicy` cover the parsed policies in compact JSON. The review binds these values, the actual current key fingerprint, the resolved destination and the proposed changes. Repeat review if any change. Treat the review output as private operational data.
- `additions` includes digests absent from the source's denial list, even if they are absent from its current snapshot. `alreadyRevoked` lists overlaps. A request with no additions fails. The combined list cannot exceed 512 digests per namespace. OrgKit 1.3.0 and earlier readers accept at most 256. Check all readers before activation. Never truncate existing denials to fit an older reader.
- `affectedReferences` reports matching snapshot entries. `affectedGrants` lists matching adapter origins and potential component matches using each grant's package names and release digests, falling back to snapshot references when release pins are absent. These are local hints. Examine manual grants, dependent blueprints, locks and installed data separately. All provider permissions remain unchanged in the candidate.

For a real incident, stop affected work and preserve evidence. Review the candidate before switching policies on the Hub and each worker. Apply the same restrictions to standby and recovery copies. A reader using the candidate rechecks cached signatures and rejects a lock selecting a revoked digest. Existing processes holding a prior catalog and operations already running may continue. Refresh or restart them before resuming work.

Installed adapters with a matching `origin` are denied even for status and teardown. Since 1.7, OrgKit also checks the deployed component's own digest before those calls. Retain the data and review a replacement independently before recovery. Review grants without recorded origins separately. A release denial cannot retire a compromised key. See [operator procedures](preview.md#rotate-or-revoke-access) and [executable tests](../tests/revocation.test.js).

## Recover with an independent denial list

The optional `ORGKIT_REVOCATIONS` setting tells each CLI, Hub or worker to combine the operator's current list with the selected policy in memory. An older copy of that policy can then enforce later withdrawals, including offline. This also applies to [project transfers](transfer.md) in both directions. Each organization approves its own list. Use [the TUF example](../examples/revocations/README.md) to verify notices from an independently hosted feed before review.

### Try the Git project

Use a **fresh disposable shell** in an extracted runtime, or a checkout after `npm ci`. Use the supplied test keys only for this exercise. Pick a new sibling directory for the operator. In PowerShell run

```powershell
New-Item -ItemType Directory ../withdrawal-lab -ErrorAction Stop
$env:ORGKIT_REVOCATIONS = Join-Path (Resolve-Path ../withdrawal-lab) 'denials.json'
```

In a POSIX shell use

```sh
mkdir -m 700 ../withdrawal-lab && export ORGKIT_REVOCATIONS="$(cd ../withdrawal-lab && pwd -P)/denials.json"
```

In either shell, replace `ABSOLUTE_FILE` with that full path in quotes. The following preview reads only local files.

```sh
node bin/orgkit.js record-revocations examples/revocations/withdraw-git.json ABSOLUTE_FILE --policy examples/project-transfer/sample/trust.json
```

Check that `initializing` is true, the namespace is `forge`, and the sole addition matches the [sample notice](../examples/revocations/withdraw-git.json). Its manifest hash starts with `b4a597d3`. The test policy has no snapshot or grants, so both impact lists are empty. Confirm only after checking the publisher fingerprint and exact notice bytes. Replace `REVIEW_DIGEST` with the preview's `review`.

```sh
node bin/orgkit.js record-revocations examples/revocations/withdraw-git.json ABSOLUTE_FILE --policy examples/project-transfer/sample/trust.json --review REVIEW_DIGEST
node bin/orgkit.js check-revocations --policy examples/project-transfer/sample/trust.json
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json ../withdrawal-lab/refused --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8
```

The check reports one entry in `missingFromPolicy`. The third command must fail with `Revoked release forge/git@1.0.0` and leave `refused` absent. Close the disposable shell. For a live project with an approved ticket and queued notification, run `node qualification/withdrawal.mjs` from a normal shell with Git available.

### Operate and recover

1. Keep the file and its parent directories under separate administrative control on local storage. Grant services read access only. Keep the file outside all project, worker, Hub, backup and recovery trees. Preserve an independently authenticated copy and the latest `sha256` receipt. Provision the environment through the service manager separately from restored data. Use absolute paths including a drive letter on Windows.
2. Before approval, compare `input` to the verified notice digest and `previousBaseline` to the last receipt. **Stop if `initializing` is unexpectedly true.** Recover your current list before accepting updates. Review `affectedReferences` and `affectedGrants` across all policies. The command merges the previous list, any denials in this policy for this namespace and the notice. Repeat separately for other policies with additional denials. A new review is required if the notice bytes, parsed policy, destination or prior list change.
3. Approval replaces that file atomically. Every process configured for the file can pick up the change at its next policy load. Pause affected work first. Stop long-running commands holding old catalogs. Check the digest, publisher fingerprints, `unusedNamespaces` and `missingFromPolicy` with `check-revocations` for **every** policy, including standbys. A missing, malformed or unreadable configured file blocks policy use. A matching namespace with a different key also fails. Unrelated namespaces can share one list. Run separate processes for different owners of the same namespace.
4. On restore, verify the current receipt before starting services. Recheck locked catalogs, status, delivery approvals and prior effects at receivers before resuming automation. A missing hash in the old policy is expected when the external list supplies it. Do not copy a stale list back from the deployment checkpoint. Use the [recovery test](../qualification/withdrawal.mjs) to rehearse.
5. To rotate the current publisher, verify the [replacement policy](rotation.md) separately, obtain a notice naming the new current fingerprint and include `--previous-key OLD_FINGERPRINT` in both passes of `record-revocations`. Review the old and new fingerprints. The entry retains prior denials, including identical manifests re-signed by the new key. Stage changes during a maintenance window. A key mismatch blocks use until the policy and list agree.

### Upgrading to 1.7

Upgrade workers before guarded clients. Back up state and reapply reviewed versions while their registries are available. Workers record the verified target before each apply. Keep the `.orgkit-component-*.json` control files with their workloads, including after interrupted operations. Missing historical component digests prevent calls where a snapshot, release allowlist or denial requires one. For legacy worker storage with no record and a nonempty denial list, offline checks require a matching operator snapshot or access to the signed release. This verifies a permitted version only. The original deployed version cannot be reconstructed from a client's claim alone.

Retire any unrestricted `previousKeys` when `requiresKeyRetirement` is true. A list can be prepared during this repair, but enforcement rejects those keys. Explicit time-limited transitions remain subject to the source policy. Reinstall legacy adapter grants with no recorded signer when their source becomes fingerprint-bound. Re-review pending changes under the effective policy. The [worker contract](providers.md#remote-teardown-checks) describes preflight and failure handling.

### Limits

This is a local cumulative decision record. It has no signature, expiry, automatic feed polling or global sequence. Only a trusted operator may create or replace it. A process started without the setting, older readers, an old copy of **both** files or an administrator who can replace them can defeat this protection. Compare with an independent receipt. Protect the host, service manager and clock. A trusted native adapter can act with its account's privileges. Isolate that account from operator files.

The setting applies to policy consumption. Publisher setup, review of candidate policies, key repair, raw registry hosting and file recovery have separate administrative paths. The list cannot cancel in-flight calls, undo completed work, discover every dependent deployment or guarantee a distributed transaction. Enforce it on both sides. If a reader has already loaded a catalog, reload before relying on a new withdrawal.
