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

Installed adapters with a matching `origin` are denied even for status and teardown. Retain the data and review a replacement independently before recovery. Component denials block signed release selection. Offline status and teardown can still use an otherwise authorized provider without resolving the component. Review grants without recorded origins separately. A list of denied releases cannot retire a compromised key, deliver a notice to another organization or protect against restoring a stale policy. See [operator procedures](preview.md#rotate-or-revoke-access) and [executable tests](../tests/revocation.test.js).
