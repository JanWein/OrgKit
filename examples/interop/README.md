# Read a signed OrgKit snapshot in Python

Use `verify.py` to compare a local registry with its signed `orgkit/listing-v1` document and an independently confirmed Ed25519 publisher fingerprint. It reads files offline, runs no adapter and changes no policy. The [wire format](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/market.md#wire-contract-and-limits) and [registry format](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/spec.md) are public. The reader uses [cryptography](https://cryptography.io/en/latest/hazmat/primitives/asymmetric/ed25519/) and the Python standard library. The code and examples use the MIT license.

## Quick start

In this directory or the extracted kit, use Python 3.11 or newer in a fresh virtual environment. For offline installation, supply a preapproved local wheel directory using `--no-index --find-links DIR`. The OpenSSL 3 command is needed only for the round trip. Set `OPENSSL_BIN` to a trusted executable path if needed.

```sh
python -m pip install --only-binary=:all: -r requirements.txt
python -B test_verify.py
python -B roundtrip.py
```

The round trip generates temporary keys, runs the Python publisher from the exchange example and verifies two Git contracts. The reader also rejects a freshly signed listing with an expired date. Both sides are controlled fixtures. No OrgKit installation is required.

## Verify a reviewer's endorsement

Use `evidence.py` with a signed [OrgKit 1.17.0 release statement](https://github.com/JanWein/OrgKit/blob/v1.17.0/docs/behavior.md#releases-v1). Obtain the reviewed statement and the reviewer's Ed25519 public key in SPKI PEM format. Confirm both lowercase SHA-256 values through trusted channels before accepting the proof.

- Replace `REVIEW_SHA256` with the `review` returned by `review-statement`. It covers compact UTF-8 JSON with the original property order and no trailing newline. A pretty-printed statement file can have a different file hash.
- Replace `REVIEWER_SHA256` with the reviewer's public key fingerprint over SPKI DER. This key must differ from every publisher key listed in the statement.

```sh
python -B test_evidence.py
python -B evidence.py proof.json statement.json REVIEW_SHA256 reviewer.pub REVIEWER_SHA256
```

Success prints the scope `releases-v1`, both digests and counts of subjects, publisher entries, adapters and test cases. One publisher can sign several releases. A rejected proof exits with status 1. The reader accepts a flattened Ed25519 JWS with a payload up to 384 KiB and a completion time up to 30 days old or 60 seconds ahead.

The check runs offline. It verifies the signature and agreement with the reviewed statement. It cannot verify the underlying publisher signatures, inspect an installation or establish that a reviewer observed a test run. To compare the same proofs with a catalog and an installation, try the [controlled exchange](https://github.com/JanWein/OrgKit/blob/v1.17.0/docs/exchange.md#optional-python-check).

## Compare a pinned blueprint with a plan

With the same Python environment, use `handoff.py` to compare a pinned blueprint with a plan or one proposal from [OrgKit 1.15](https://github.com/JanWein/OrgKit/blob/v1.15.0/docs/updates.md#pin-resolution). Get the expected SHA-256 from the reviewer through a separate trusted channel. Save the original draft bytes, a trusted plan response and any explicit operator inputs privately. Replace `EXPECTED_SHA256` with the lowercase digest. With empty inputs omit `--inputs inputs.json`.

```sh
python -B handoff.py handoff.json EXPECTED_SHA256 plan.json --inputs inputs.json
python -B test_handoff.py
```

Success prints the counts of direct nodes, dependency requests and ranges, plus `matched: true` and `executed: false`. A mismatch exits with status 1. Compare the originally reviewed file, including its UTF-8 encoding, property order, two-space indentation and final LF. Each document is limited to 1 MiB. The reader accepts safe integers and JavaScript property order. It rejects floating-point values, duplicate keys and unsupported encodings. It checks `blueprintSha256`, the selected versions and package digests, and the binding of the lock to the root and inputs. It also checks the proposal's root and inputs when supplied.

This is an offline consistency check. It cannot authenticate the documents, recheck publisher signatures or prove that a deployment took place. Operators still need to verify the source, service connections, adapter grants and actual changes. With Node.js 24, Git, Python 3.12 as `python` and the dependencies installed, run `node qualification/portable/design.mjs . --separate --compare-python` from the matching OrgKit runtime. The exercise runs disposable Git, ticket and team adapters natively. The Python process checks both real Hub responses and refuses a modified lock before the operator phase proceeds.

## Verify your own copy

Use a protected, stable directory containing `index.json` and each referenced `<sha256>.json` file. Supply one signed listing. Ask the publisher for its namespace and confirm its public key fingerprint over a separate channel you trust. Use lowercase SHA-256 of SPKI DER. An optional reviewed listing ID from `orgkit search` fixes the exact listing, including metadata and expiration.

```sh
python verify.py ./registry ./listing.json NAMESPACE FINGERPRINT --listing-digest LISTING_ID
```

Replace the three uppercase arguments with the actual values. Omit the final option and its argument for a first inspection. Success prints the publisher fingerprint, listing ID, expiration and exact release hashes. A failed verification exits with status 1 and prints no partial report. Retain the approved values separately and recheck the files before use.

## Compare with the OrgKit CLI

Install dependencies with `npm ci` in a trusted full checkout or unpacked [OrgKit 1.2.0 source archive](https://github.com/JanWein/OrgKit/releases/tag/v1.2.0). Run `python -B trial.py /path/to/OrgKit` here. The trial uses only the public CLI to generate three disposable registries. It compares all advertised release hashes and listing IDs with CLI search, then checks eight negative cases and the restored original. On a checkout supporting `orgkit mirror`, add `--mirror` to exercise reviewed exports.

From the root of a source checkout, `python -B examples/interop/pack.py orgkit-interop.zip` builds a standalone archive in a new file. It includes the reader, both trials, unit tests, the example publisher with its two contract definitions and the license. Install the dependency separately.

## Scope

This example accepts one nonempty listing, one key, stable three-part versions with at most nine digits per part, canonical SPKI PEM with LF and padded base64 signatures. It requires a timestamp with UTC offset or `Z` and an ASCII registry address. It checks up to 512 releases, 1 MiB per file and 32 MiB of manifest bytes. Listing field order is reconstructed according to the schema. Manifest hashes cover the exact bytes. Directory contents unrelated to the index are ignored.

A verified snapshot establishes signature and digest agreement plus selected manifest metadata, including port summaries. Full manifest validation, executable safety, publisher identity checks, rotation, revocation and behavioral conformance require separate review. An unexpired signed listing can be replayed. A listing ID fixes what you reviewed without proving it is the latest version. Protect local files against concurrent changes and untrusted parent paths. The controlled trials provide no evidence of adoption by separate organizations.

## Check a team blueprint with parent inputs

Use the [part transfer profile](https://github.com/JanWein/OrgKit/blob/v1.35.0/docs/part-transfer.md#part-transfer-v1) for a team that needs a Git revision or another parent input. Confirm the whole-file digest independently. Use the key map described below.

```sh
python -B transfer.py --part team.orgkit.json SHA256 trust.json
```

Check each required input under `parentPorts`, including the signed request, selected capability, digest and fingerprint. The part cannot carry adapters. The reader verifies signatures, inventory and version choices. Use the recipient runtime to check the actual graph, workflows, expiry, revocations and local policy. This offline reader grants no execution rights.

## Check a blueprint transfer offline

Obtain the reviewed whole-file SHA-256 digest and each publisher's Ed25519 public key over trusted channels. Create your own `trust.json` mapping each namespace to a relative SPKI PEM path, for example `{"org":"keys/org.pub","tools":"keys/tools.pub"}`. Keep this directory under your control. Never let the sender choose your trusted keys.

```sh
python -B test_transfer.py
python -B transfer.py transfer.json SHA256 trust.json
```

Replace `SHA256` with the lowercase digest. The file from `pack-blueprint` must retain its compact UTF-8 encoding and final LF. The checker verifies release signatures, manifest bytes, signed dependency pins, node and capability references, and the exact inventory including explicitly selected adapters. It reports publisher fingerprints and release hashes without extracting or executing code.

This example accepts one key per publisher, PEM with LF or CRLF and manifests without a byte order mark. It checks up to 512 records, 32 explicit adapters, 1 MiB per manifest and 32 MiB for the transfer. The whole-file digest binds the adapter list. The checker leaves revocation, key expiry, full schemas, bindings, workflow semantics and execution approval to the receiving operator.

## Check worker connection pins

Run `python -B test_connections.py` in this directory. The test uses only the standard library and the [five offline vectors](connection-vectors.json). It reads no credentials and makes no network requests.

To compare your own worker, use the resolved path strings exactly as supplied, even on a different OS. For each array below, `H` means lowercase SHA-256 of compact UTF-8 JSON with no trailing newline. The test assumes validated policy entries and URLs.

1. Compute the [reference digest](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/spec.md#resource-connections) from the provider, package, full resource ID and three sorted alias maps. The worker's `connection-pins` entry contains `package`, this digest as `pin` and the optional `destination`. Keep the provider's `workerPin` equal to the execution pin of the unbound grant.
2. With no per-connection URL, use the reference digest directly as `connection`. The original three vectors use this form. With a URL, both local and remote execution use `connection = H(["orgkit/connection-destination-v1", pin, destination])`. Preserve the exact URL text, including the trailing slash.
3. Compute `workerBinding = H(["orgkit/worker-connection-v1", workerPin, connection])`. The outer worker request carries this value in its `workerPin` field alongside `connection` and the selected destination, if present.

Compare `environment`, `destination-alpha` and `destination-beta`. All three share the same reference digest and provider execution pin. Changing only the URL changes both `connection` and `workerBinding`.
