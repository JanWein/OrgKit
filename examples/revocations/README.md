# Deliver revocations with The Update Framework

An operator can distribute release denials through its own [TUF repository](https://theupdateframework.github.io/specification/latest/). This optional Python client downloads one notice into a new file. The operator separately reviews the proposed change to an OrgKit policy. No Python dependencies are required by the OrgKit runtime.

## Rehearse locally

From the repository root, activate a fresh CPython 3.12 virtual environment. The requirements file pins public wheel hashes, including dependencies. Run these commands on a trusted checkout after `npm ci`.

```sh
python -m pip install --only-binary=:all: --require-hashes -r examples/revocations/requirements.txt
python -B examples/revocations/test_delivery.py --orgkit . -v
```

The exercise creates a temporary loopback TUF server, separate signing keys for the four top-level roles, two client caches and disposable OrgKit publishers. It tests altered target bytes, a replayed signed timestamp, expiry, a mismatched bootstrap pin, a root replacement with one missing signature and a successful rotation. Omit `--orgkit .` to run only the Python cases. With a checkout that includes `record-revocations` and `check-revocations` the suite also tests two operator workflows.

- **Candidate policy** · After a `revoke` preview, confirmation writes a new policy. With the registry offline, the original policy can still read its cached lock. The candidate rejects the same lock.
- **Separate denial files** · Before receiving any notices, two operators back up their policies, public keys, locks and verified release caches. Each then downloads and approves a first notice for a release outside the lock. The second notice adds the locked component. While East rejects the component, West still allows it until West approves the second notice. East rejects a replayed TUF timestamp. After restoring the pre-notice backup into a new directory, both operators reject the component on their first guarded offline read. A control read on each disposable copy shows what the stale policy alone would have allowed. Configuring a missing denial file also blocks the read.

The third notice uses a new OrgKit publisher key. The client rejects this notice with the old pin. After confirming the replacement through a separate channel, East reviews the change using the outgoing fingerprint with `--previous-key`. The old policy and public key from the backup now fail the identity check at East. West retains its own approved denials and key.

The JSON result reports milliseconds per operator for the second notice. `fetchMs` covers TUF refresh and verified download, `previewMs` covers local inspection, `recordMs` covers confirmation and writing, and `probeMs` covers the first denied locked read. `totalMs` runs from starting that operator's download through that denial. `restoredProbeMs` measures the first guarded read after restoration. These measurements include CLI startup costs. The two operators run sequentially under one test process with simulated reviews. Human decision time, polling delays, production networks and independent adoption remain unmeasured.

## Set up a feed

Use established TUF publishing tools and protect the root signing keys separately. The [in-memory publisher](test_delivery.py) illustrates the [python-tuf metadata API](https://github.com/theupdateframework/python-tuf/tree/develop/examples/manual_repo) with temporary keys. Its keys, server and one-hour expiry are only for tests.

1. Choose a repository base with `metadata/` and `targets/` below it. Use a simple HTTPS URL without embedded credentials or query parameters. The client also accepts HTTP on `127.0.0.1`. It makes direct requests, rejects redirects and requires uncompressed responses. It reads top-level targets only. Each response is limited to 1 MiB.
2. Publish `acme.json` as a TUF target with a SHA-256 hash. Its logical target path is the OrgKit namespace followed by `.json`. Use UTF-8 JSON under 64 KiB with three fields. This example uses illustrative digests.

```json
{
  "namespace": "acme",
  "fingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "revoked": ["bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]
}
```

The fingerprint is the current OrgKit publisher's SHA-256 over SPKI DER. Obtain it from an independently checked public key with `node bin/orgkit.js fingerprint publisher.pub`. Include one to 512 unique lowercase SHA-256 digests of the **release manifests**. Distribute a cumulative list so an operator who missed a previous update also sees earlier denials. Through 1.3.0, OrgKit policies accepted at most 256 revoked releases per namespace. The `revoke` command requires a checkout that provides it.

3. Provision each operator with a verified local copy of the initial TUF `root.json`, its independently confirmed SHA-256 over the **file bytes**, the fixed repository URL and the intended publisher fingerprint. TUF root keys and OrgKit publisher keys are separate. A TUF root rotation leaves the publisher fingerprint unchanged.

## Download and review

Replace the capitalized arguments with values you verified. Keep the bootstrap and output outside the cache. Use a new output filename on each run.

```sh
python -B examples/revocations/fetch.py https://updates.example.org/orgkit root.json ROOT_SHA256 operator-cache acme PUBLISHER_FINGERPRINT notice-2.json
node bin/orgkit.js revoke notice-2.json candidate.json --policy operator.json
```

Continue only after a successful download. The [TUF Updater](https://theupdateframework.readthedocs.io/en/stable/api/tuf.ngclient.updater.html) refreshes metadata and verifies target bytes. Compare the returned `sha256` with the preview's `input`. Review the affected references, grants and additions. After approval, repeat the second command with `--review REVIEW_DIGEST` to create a **new** candidate beside the original policy. Keep deployment and recovery under each operator's control. The downloader never activates a policy or executes package code.

## Keep approved denials through recovery

To keep withdrawal decisions separate from a restorable policy, choose a protected absolute path outside every storage and backup tree. The following example uses `/srv/operator/denials.json`. Replace it with your operator's path. Run the first command in a dedicated administrative session using the reviewed local policy. Verify `input` against the TUF receipt and review the proposed denials before running the second command.

```sh
node bin/orgkit.js record-revocations notice-2.json /srv/operator/denials.json --policy operator.json
node bin/orgkit.js record-revocations notice-2.json /srv/operator/denials.json --policy operator.json --review REVIEW_DIGEST
```

Confirmation creates or extends the file. Processes configured to consume this file can immediately enforce the approved additions. Restrict write access to the reviewer. Configure `ORGKIT_REVOCATIONS` separately for every participating service and CLI invocation. For example, in a POSIX recovery shell run the following before resuming work.

```sh
export ORGKIT_REVOCATIONS=/srv/operator/denials.json
node bin/orgkit.js check-revocations --policy recovered/operator.json
node bin/orgkit.js catalog --policy recovered/operator.json --locked recovered/lock.json
```

In PowerShell set `$env:ORGKIT_REVOCATIONS` to the absolute Windows path. Confirm the publisher identity and the denial-file digest against the current operator record. `missingFromPolicy` lists denials absent from the policy itself. A guarded reader enforces those denials even when the policy predates their approval. A lock containing a denied release should fail. Keep the guard configured while reviewing a replacement and verifying recovery. The optional guard cannot protect a process started without its setting or detect a coordinated rollback of all independently held records.

## Operational boundaries

- Preserve a separate private, writable cache on local storage per operator and repository. Use the same initial root and URL on subsequent runs. The client binds the cache to both. Protect it against replacement and deletion. A reset loses knowledge of previously observed versions. After an interrupted process, confirm no instance is active before removing only the empty `.busy` directory.
- TUF checks previously seen versions and metadata expiry using the local clock. A client that has never seen a newer version can still receive an older, unexpired version. The two-cache test demonstrates this distinction. Monitor freshness and failures. A network failure leaves current OrgKit permissions unchanged.
- Choose a trusted operator for the feed. A validly signed denial can still interrupt service. Use independent review, a recovery plan, adequate signing thresholds and protected publishing infrastructure. A notice covers specified release digests only. An incident involving signing keys also requires separate key retirement and review of locally assigned permissions.
