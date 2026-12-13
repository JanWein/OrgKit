# Deliver revocations with The Update Framework

An operator can distribute release denials through its own [TUF repository](https://theupdateframework.github.io/specification/latest/). This optional Python client downloads one notice into a new file. The operator separately reviews the proposed change to an OrgKit policy. No Python dependencies are required by the OrgKit runtime.

## Rehearse locally

From the repository root, activate a fresh CPython 3.12 virtual environment. The requirements file pins public wheel hashes, including dependencies. Run these commands on a trusted checkout after `npm ci`.

```sh
python -m pip install --only-binary=:all: --require-hashes -r examples/revocations/requirements.txt
python -B examples/revocations/test_delivery.py --orgkit . -v
```

The exercise creates a temporary loopback TUF server, separate signing keys for the four top-level roles, two client caches and a disposable OrgKit publisher. It tests a valid update, altered target bytes, a replayed signed timestamp, expiry, a mismatched bootstrap pin, a root replacement with one missing signature, a successful rotation and a real `revoke` preview. A separate confirmation writes a candidate policy. With its registry offline, the consumer can still read its cached lock using the original policy. The candidate rejects the same lock. Both the original policy and any earlier download stay unchanged. Omit `--orgkit .` to run the Python cases without Node. All roles are controlled by one test process.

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

## Operational boundaries

- Preserve a separate private, writable cache on local storage per operator and repository. Use the same initial root and URL on subsequent runs. The client binds the cache to both. Protect it against replacement and deletion. A reset loses knowledge of previously observed versions. After an interrupted process, confirm no instance is active before removing only the empty `.busy` directory.
- TUF checks previously seen versions and metadata expiry using the local clock. A client that has never seen a newer version can still receive an older, unexpired version. The two-cache test demonstrates this distinction. Monitor freshness and failures. A network failure leaves current OrgKit permissions unchanged.
- Choose a trusted operator for the feed. A validly signed denial can still interrupt service. Use independent review, a recovery plan, adequate signing thresholds and protected publishing infrastructure. A notice covers specified release digests only. An incident involving signing keys also requires separate key retirement and review of locally assigned permissions.
